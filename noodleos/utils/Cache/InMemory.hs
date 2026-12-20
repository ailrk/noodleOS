{-# LANGUAGE NamedFieldPuns #-}
-- |
-- Maintainer  :  jimmy@ailrk.com
-- Copyright   :  (c) 2025-present Jinyang Yao
--
-- An in memory LRU cache based on a priority search queue.
--
-- An entry may depend on other keys: deleting one of those deletes the entry
-- too. What depends on what is kept only for the entries there are: an entry
-- that goes (evicted, expired, deleted) takes its links with it, so the cache
-- never holds more than its `capacity` entries and their links.
module Cache.InMemory
  ( new
  , empty
  , lookup
  , insert
  , delete
  , sweep
  , size
  , keys
  , counted
  , Cache(..)
  , InMemoryCache(..)
  )
  where

import Cache.Key (CacheKey (..), SomeCacheKey(..))
import Data.Dynamic (Dynamic, fromDynamic, Typeable, toDyn)
import Data.HashPSQ (HashPSQ)
import Data.HashPSQ qualified as HashPSQ
import Data.IORef (IORef, newIORef)
import Data.Map.Strict (Map)
import Data.Map.Strict qualified as Map
import Data.Set (Set)
import Data.Set qualified as Set
import Data.Time (UTCTime, NominalDiffTime, addUTCTime)
import Prelude hiding (lookup)


-- | Priority is a monotonically increasing tick. Every insertion or lookup
-- bumps the tick: the smallest is the least recently used.
type Priority = Integer


newtype InMemoryCache = InMemoryCache (IORef Cache)


data Entry = Entry
  { val      :: Dynamic
  , expiryAt :: Maybe UTCTime
  , deps     :: [SomeCacheKey]   -- ^ what it depends on: deleting any of these deletes it
  }


data Cache = Cache
  { capacity   :: Int
    -- | How many entries the queue holds. Kept here: asking the queue is counting them all.
  , held       :: Int
  , tick       :: Priority
  , queue      :: HashPSQ SomeCacheKey Priority Entry
    -- | Each key some entry depends on, and the entries that do.
  , dependents :: Map SomeCacheKey (Set SomeCacheKey)
    -- | How often what was looked up was there, and wasn't (see `counted`).
  , hits       :: Int
  , misses     :: Int
  }


new :: Int -> IO InMemoryCache
new capacity = InMemoryCache <$> newIORef (empty capacity)


empty :: Int -> Cache
empty capacity
  | capacity < 1 = error "cache capacity < 1"
  | otherwise = Cache { capacity, held = 0, tick = 0, queue = HashPSQ.empty, dependents = Map.empty, hits = 0, misses = 0 }


-- | Insert a value, replacing what the key held. If the cache is then over
-- capacity, the least recently used entries go.
insert :: forall a . Typeable a => UTCTime -> CacheKey a -> [SomeCacheKey] -> Maybe NominalDiffTime -> a -> Cache -> Cache
insert now key deps mTTL value cache0 =
  trim cache
    { held       = cache.held + 1
    , tick       = cache.tick + 1
    , queue      = HashPSQ.insert k cache.tick Entry { val = toDyn value, expiryAt = (`addUTCTime` now) <$> mTTL, deps } cache.queue
    , dependents = foldr (Map.alter (Just . maybe (Set.singleton k) (Set.insert k))) cache.dependents deps
    }
  where
    k     = SomeCacheKey key
    cache = remove k cache0
    trim c
      | c.held > c.capacity, Just (old, _, _) <- HashPSQ.findMin c.queue = trim (remove old c)
      | otherwise = c


-- | A cached value, if it's there and not expired (an expired one goes). A
-- value found is the most recently used. Nothing as the value: the key holds
-- something of another type.
lookup :: forall a . Typeable a => UTCTime -> CacheKey a -> Cache -> Maybe (Maybe a, Cache)
lookup now key cache = case HashPSQ.lookup k cache.queue of
  Nothing -> Nothing
  Just (_, e)
    | expired now e -> Nothing
    | otherwise     -> Just (fromDynamic e.val, cache { tick = cache.tick + 1, queue = HashPSQ.insert k cache.tick e cache.queue })
  where k = SomeCacheKey key


-- | Delete a key, and every entry that depends on it (on and on).
delete :: SomeCacheKey -> Cache -> Cache
delete key cache = foldr remove cache { dependents = foldr Map.delete cache.dependents gone } gone
  where
    gone = reachable [key] Set.empty
    reachable [] seen = Set.toList seen
    reachable (x : xs) seen
      | Set.member x seen = reachable xs seen
      | otherwise = reachable (maybe [] Set.toList (Map.lookup x cache.dependents) <> xs) (Set.insert x seen)


-- | Let go of every expired entry: one nobody looks up again would otherwise
-- stay until it's evicted.
sweep :: UTCTime -> Cache -> Cache
sweep now cache = foldr remove cache [ k | (k, _, e) <- HashPSQ.toList cache.queue, expired now e ]


-- | Take one entry out, and its links to what it depends on.
remove :: SomeCacheKey -> Cache -> Cache
remove k cache = case HashPSQ.lookup k cache.queue of
  Nothing     -> cache
  Just (_, e) -> cache
    { held       = cache.held - 1
    , queue      = HashPSQ.delete k cache.queue
    , dependents = foldr (Map.update (\s -> let s' = Set.delete k s in if Set.null s' then Nothing else Just s')) cache.dependents e.deps
    }


-- | The keys of the entries it holds.
keys :: Cache -> [SomeCacheKey]
keys cache = [ k | (k, _, _) <- HashPSQ.toList cache.queue ]


-- | How often a lookup found what it looked for and how often not, since
-- this was last asked (which starts the count again); and how many entries are held.
counted :: Cache -> ((Int, Int, Int), Cache)
counted cache = ((cache.hits, cache.misses, cache.held), cache { hits = 0, misses = 0 })


-- | How many entries it holds.
size :: Cache -> Int
size cache = cache.held


expired :: UTCTime -> Entry -> Bool
expired now e = maybe False (now >=) e.expiryAt
