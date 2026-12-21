-- | What a plugin keeps a little while of what its service said (a folder's
-- listing), so the service is asked less often than noodleOS asks.
--
-- One of these for every plugin, in place of a map each looked after
-- itself: what's kept goes when its time is up whether or not anything else
-- is asked for, so a plugin nobody is using holds nothing (a listing of a
-- hundred thousand files isn't small).
module NoodleOS.Sidecar.Kept
  ( Kept
  , newKept
  , keptOr
  , forget
  , forgetWhere
  , held
  ) where

import Control.Concurrent (forkIO, threadDelay)
import Control.Concurrent.STM (STM, TVar, atomically, mkWeakTVar, modifyTVar', newTVarIO, readTVarIO)
import Control.Monad (void)
import Data.Map.Strict (Map)
import Data.Map.Strict qualified as Map
import Data.Time (NominalDiffTime, UTCTime, addUTCTime, getCurrentTime)
import System.Mem.Weak (deRefWeak)


data Kept k v = Kept
  { time    :: NominalDiffTime               -- ^ how long a thing is kept
  , entries :: TVar (Map k (UTCTime, v))     -- ^ each with when it goes
  }


-- | Nothing kept yet; whatever is, for `time`. What's past its time is let
-- go of every so often, for as long as this is in use (and no longer: the
-- thread that does it ends when this is no longer held by anyone).
newKept :: NominalDiffTime -> IO (Kept k v)
newKept time = do
  entries <- newTVarIO Map.empty
  weak    <- mkWeakTVar entries (pure ())
  let sweep = do
        threadDelay (max 1000000 (round (time * 1000000)))
        deRefWeak weak >>= \case
          Nothing  -> pure ()
          Just var -> do
            now <- getCurrentTime
            atomically (modifyTVar' var (Map.filter ((> now) . fst)))
            sweep
  void (forkIO sweep)
  pure Kept { time = time, entries = entries }


-- | What's kept under a key, if its time isn't up; else what `make` makes, kept from now.
keptOr :: Ord k => Kept k v -> k -> IO v -> IO v
keptOr k key make = do
  now  <- getCurrentTime
  have <- Map.lookup key <$> readTVarIO k.entries
  case have of
    Just (till, v) | till > now -> pure v
    _ -> do
      v <- make
      v <$ atomically (modifyTVar' k.entries (Map.insert key (addUTCTime k.time now, v)))


-- | Let go of what's kept under these keys: it's no longer so.
forget :: Ord k => Kept k v -> [k] -> STM ()
forget k keys = modifyTVar' k.entries (\m -> foldr Map.delete m keys)


-- | Let go of what's kept under every key that's one of these: a folder's,
-- say, and those of all the folders in it.
forgetWhere :: Kept k v -> (k -> Bool) -> STM ()
forgetWhere k gone = modifyTVar' k.entries (Map.filterWithKey (\key _ -> not (gone key)))


-- | How many things are kept now.
held :: Kept k v -> IO Int
held k = Map.size <$> readTVarIO k.entries
