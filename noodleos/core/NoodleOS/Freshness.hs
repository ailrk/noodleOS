{-# LANGUAGE NamedFieldPuns #-}
-- | Keeping what noodleOS knows of its targets fresh. Others write to a
-- bucket or a drive too, so every target is followed
-- (NoodleOS.Storage.Follow: however the target can tell of changes, or by
-- walking it), and whatever is learnt of a folder ends up here, in `noted`:
--
--   * from following a target,
--   * from anyone listing a folder (NoodleOS.Session.makeStorage), which is
--     also how a change made through noodleOS itself is learnt of.
--
-- A folder that isn't what it was is put right in the index of names
-- (NoodleOS.FileIndex), and everyone looking at it sees it change.
--
-- A target on this machine isn't watched whole (a watch a folder, for a
-- home of a hundred thousand of them): the folders someone has open are
-- watched, and the rest is looked over every minute by its folders' stamps
-- (NoodleOS.Storage.Changes), which lists only those that changed. A search
-- of every target has it looked over first (`lookOver`).
module NoodleOS.Freshness
  ( noted
  , followTargets
  , lookOver
  ) where

import NoodleOS.Prelude
import Control.Monad.Reader (ask)
import Data.ClientPath (AbsPath(..))
import Data.File (FileInfo)
import NoodleOS.Env (Env(..))
import NoodleOS.FileIndex (FileIndex(..), Status(..))
import NoodleOS.FileIndex qualified as FileIndex
import NoodleOS.Monad (NoodleOS, runNoodleOS)
import NoodleOS.Notification.Notifier qualified as Notifier
import NoodleOS.Notification.Types (Notification(..))
import NoodleOS.Session.Types (Pool(..), Session(..), TargetSessionData(..))
import NoodleOS.Storage.Changes (Stamp)
import NoodleOS.Storage.Follow (Follower(..))
import NoodleOS.Sync.Types (Sync(..))
import NoodleOS.Target.Types (TargetId)
import UnliftIO.STM (checkSTM, registerDelay, writeTChan)
import NoodleOS.Storage.Follow qualified as Follow
import NoodleOS.Target.Types (AnyTarget, getTargetId)
import NoodleOS.Location (Location)
import NoodleOS.Location qualified as Location


-- | What a folder holds now. If that's not what it held, every session
-- that's in the folder is told to show it again. (The page that was just
-- shown it, having listed it, takes no notice: see js/src/ui/liveFolder.ts.)
--
-- `stamp`: the folder's own from just before it was listed, where whoever
-- listed it took one (NoodleOS.Storage.Follow).
noted :: Env -> Location -> Maybe Stamp -> [FileInfo] -> IO ()
noted env at stamp files = do
  changed <- FileIndex.replaceFolder env.fileIndex at stamp files
  when changed do
    sessions <- readTVarIO env.sessionPool.pool
    for_ sessions \s -> for_ (map_lookup (Location.targetOf at) s.targets) \td -> atomically do
      there <- readTVar td.currentDir
      when (plain there == plain (Location.pathOf at)) $
        Notifier.notify s.notifications FolderChanged { at }
    -- The devices that keep a folder the same hear of every one (NoodleOS.Sync): each takes what's under its own.
    atomically (writeTChan env.sync.changes at)
  where
    plain (AbsPath p) = reverse (dropWhile (== '/') (reverse p))


-- | Follow every target there is, and stop following those that are gone
-- (forgetting what was known of them). Run now and then: a target added in
-- Settings is followed from the next time on.
followTargets :: NoodleOS ()
followTargets = do
  env     <- ask
  targets <- readTVarIO env.targets
  gone    <- atomically do
    followed <- readTVar env.followers
    let here tid _   = isJust (lookup tid targets)
        (kept, gone) = (map_filterWithKey here followed, map_filterWithKey (\tid a -> not (here tid a)) followed)
    gone <$ writeTVar env.followers kept
  traverse_ cancel gone
  liftIO (FileIndex.keepOnly env.fileIndex (map fst targets))
  for_ targets \(tid, target) -> do
    followed <- map_member tid <$> readTVarIO env.followers
    unless followed do
      following <- async (liftIO (Follow.follow (run env) (follower env target) target))
      -- (If two of these ran at once: the one that got there first follows.)
      mine <- atomically do
        taken <- map_member tid <$> readTVar env.followers
        unless taken (modifyTVar' env.followers (map_insert tid following))
        pure (not taken)
      unless mine (cancel following)
  where
    run env action = runNoodleOS env action >>= either throwIO pure


-- | What following a target does with what it finds: every folder is noted,
-- and the index keeps how far it got (whether the target has been walked
-- whole, where its change feed was read to).
follower :: Env -> AnyTarget -> Follower NoodleOS
follower env target = Follower
  { listed = \dir stamp files -> liftIO (for_ (Location.inside target dir) \at -> noted env at stamp files)
  , around = \walk -> do
      status (\s -> s { walking = True })
      (walk >> liftIO (FileIndex.walked env.fileIndex tid)) `onException` status (\s -> s { walking = False })
  , cursor = liftIO (FileIndex.cursorOf env.fileIndex tid)
  , keep   = liftIO . FileIndex.keepCursor env.fileIndex tid
  , stamps = \after -> liftIO (FileIndex.stampsAfter env.fileIndex tid after stampsAtOnce)
  , stamped = \dir -> liftIO (maybe (pure False) (FileIndex.isStamped env.fileIndex) (Location.inside target dir))
  -- Where each session is in this target, and the folders kept the same on someone's machine.
  , open = do
      sessions <- readTVar env.sessionPool.pool
      synced   <- map_findWithDefault set_empty tid <$> readTVar env.sync.watched
      set_union synced . set_fromList <$> traverse (readTVar . (.currentDir)) (mapMaybe (map_lookup tid . (.targets)) (map_elems sessions))
  , asked = atomically do
      isWanted <- maybe False (.wanted) . map_lookup tid <$> readTVar env.fileIndex.status
      checkSTM isWanted
      modifyTVar' env.fileIndex.status (map_adjust (\s -> s { wanted = False }) tid)
  , checked = liftIO time_now >>= \now -> status (\s -> s { lookedOver = Just now })
  }
  where
    tid = getTargetId target
    status :: (Status -> Status) -> NoodleOS ()
    status change = atomically (modifyTVar' env.fileIndex.status (map_alter (Just . change . fromMaybe FileIndex.unknown) tid))


-- | How many folders' stamps are read from the index at a time.
stampsAtOnce :: Int
stampsAtOnce = 1000


-- | Have these targets looked over now, those that can be (their folders
-- have stamps) and weren't in the last `fresh` seconds; and wait until they
-- have been, but not long: what's then known is what there is to go by. For
-- a search of every target, which reads what's known and asks no storage.
lookOver :: Env -> Double -> [TargetId] -> IO ()
lookOver env fresh tids = do
  now  <- time_now
  late <- registerDelay 3000000
  let old s = not s.walking && maybe False (\at -> realToFrac (now `time_diff` at) >= fresh) s.lookedOver
  asking <- atomically do
    known <- readTVar env.fileIndex.status
    let which = [ tid | tid <- tids, Just s <- [map_lookup tid known], old s ]
    which <$ for_ which \tid -> modifyTVar' env.fileIndex.status (map_adjust (\s -> s { wanted = True }) tid)
  atomically do
    known <- readTVar env.fileIndex.status
    done  <- pure (all (\tid -> maybe True (maybe False (>= now) . (.lookedOver)) (map_lookup tid known)) asking)
    waited <- readTVar late
    checkSTM (done || waited)
