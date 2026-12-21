-- | What synced folders are made of (NoodleOS.Sync), apart from what's done
-- with them: the environment has it (NoodleOS.Env), and whatever notes that
-- a folder changed tells it (NoodleOS.Freshness).
module NoodleOS.Sync.Types (Device(..), Sync(..), newSync, changedAt) where

import NoodleOS.Prelude
import Data.ClientPath (AbsPath(..), ClientPath)
import NoodleOS.Auth.Types (AuthId)
import NoodleOS.Location (Location)
import NoodleOS.Location qualified as Location
import NoodleOS.Target.Types (TargetId)
import UnliftIO.STM (TChan, newBroadcastTChanIO, writeTChan)


-- | A folder of someone's, kept the same on a machine of theirs: what the
-- program there (sync/) may reach, as that user, and nothing else.
data Device = Device
  { name   :: Text        -- ^ what its user called it ("laptop")
  , user   :: AuthId      -- ^ whose it is: it does what they may do
  , target :: TargetId
  , folder :: ClientPath  -- ^ the folder kept the same, in the target
  , made   :: UTCTime
  }


data Sync = Sync
  { -- | The devices there are, each by the hash of its token (the token itself isn't kept).
    devices :: TVar (Map Text Device)
    -- | Every folder that was found changed, as it's found: read by the devices that are listening.
  , changes :: TChan Location
    -- | The folders the devices have listed, to be watched as those someone has open are.
  , watched :: TVar (Map TargetId (Set AbsPath))
    -- | What's under a device's folder, as last worked out (a line a file:
    -- NoodleOS.Server.Sync), by the folder; gone as soon as anything under
    -- it changes. A device asks at every look, and mostly it's what's on
    -- its own side that changed: then nothing here is read again.
  , trees   :: TVar (Map (TargetId, AbsPath) (UTCTime, Text))
    -- | How many changes there have been: a tree worked out while one was
    -- found isn't kept (it may have missed it).
  , changed :: TVar Int
  }


newSync :: Map Text Device -> IO Sync
newSync devices = Sync <$> newTVarIO devices <*> newBroadcastTChanIO <*> newTVarIO map_empty <*> newTVarIO map_empty <*> newTVarIO 0


-- | A folder was found changed: the trees it's in are forgotten, and the
-- devices listening are told.
changedAt :: Sync -> Location -> STM ()
changedAt sync at = do
  modifyTVar' sync.changed (+ 1)
  modifyTVar' sync.trees (map_filterWithKey \(target, top) _ -> not (target == Location.targetOf at && top `holds` Location.pathOf at))
  writeTChan sync.changes at
  where
    holds top path = let t = dropWhileEnd (== '/') top.unAbsPath in t == dropWhileEnd (== '/') path.unAbsPath || (t <> "/") `isPrefixOf` path.unAbsPath
    dropWhileEnd f = reverse . dropWhile f . reverse
