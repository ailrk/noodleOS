{-# LANGUAGE RankNTypes #-}
module Control.Handle.Cache where

import Cache.InMemory (InMemoryCache(..))
import Cache.InMemory qualified as InMemory
import Cache.Key (CacheKey, SomeCacheKey)
import Data.Data (Typeable)
import Data.IORef (atomicModifyIORef')
import Data.Time.Clock (getCurrentTime, NominalDiffTime)
import UnliftIO (MonadIO, liftIO)


data Cache m = Cache
  { lookup :: forall a . (Typeable a) => CacheKey a -> m (Maybe a)
  , insert :: forall a . (Typeable a) => CacheKey a -> [SomeCacheKey] -> Maybe NominalDiffTime -> a -> m ()
  , delete :: SomeCacheKey -> m ()
  , flush  :: m ()
  , sweep  :: m ()     -- ^ let go of what's expired (run now and then)
  , counted :: m (Int, Int, Int)   -- ^ lookups that found, that didn't (since last asked), and entries held
  }


-- | Each change is made in one atomic step: two threads at once don't undo each other's.
makeInMemoryCache :: MonadIO m => InMemoryCache -> Cache m
makeInMemoryCache (InMemoryCache ref) =
  Cache
    { lookup = \key -> liftIO do
        now <- getCurrentTime
        atomicModifyIORef' ref \cache -> case InMemory.lookup now key cache of
          Just (value, cache') -> (cache' { InMemory.hits = cache'.hits + 1 }, value)
          Nothing              -> (cache { InMemory.misses = cache.misses + 1 }, Nothing)
    , insert = \key deps mTTL value -> liftIO do
        now <- getCurrentTime
        change (InMemory.insert now key deps mTTL value)
    , delete = liftIO . change . InMemory.delete
    , flush  = liftIO (change \cache -> InMemory.empty cache.capacity)
    , sweep  = liftIO (getCurrentTime >>= change . InMemory.sweep)
    , counted = liftIO (atomicModifyIORef' ref \cache -> let (n, cache') = InMemory.counted cache in (cache', n))
    }
  where
    change f = atomicModifyIORef' ref \cache -> (f cache, ())
{-# INLINABLE makeInMemoryCache #-}
