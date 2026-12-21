{-# LANGUAGE NamedFieldPuns #-}
-- | Synced folders: a folder of a target kept the same on someone's own
-- machine, by the program that runs there (sync/, the client).
--
-- Whoever wants one makes a device: a name, the folder, and a token made
-- for it, shown once. The program has the token and nothing else; with it,
-- it may do in that folder what its user may do there (NoodleOS.Access),
-- and nothing anywhere else. Taking the device away ends that.
--
-- The devices are kept in the state file, by the hash of their token: a
-- copy of the state file doesn't let anyone in.
--
-- What the program asks is answered by NoodleOS.Server.Sync. That a folder
-- changed is learnt as everything else learns it (NoodleOS.Freshness), and
-- handed on to the devices listening: nothing is asked again and again.
module NoodleOS.Sync
  ( load
  , add
  , remove
  , ofUser
  , byToken
  , Opened(..)
  , open
  , watch
  ) where

import NoodleOS.Prelude
import Control.Monad (replicateM)
import Control.Monad.Reader (ask)
import Crypto.Hash.SHA256 qualified as SHA256
import Data.Aeson (Value, object, withObject, (.:), (.=))
import Data.Aeson.Types (parseMaybe)
import Data.ClientPath (AbsPath(..), ClientPath(..))
import Data.UUID qualified as UUID
import Text.Printf (printf)
import Data.UUID.V4 qualified as UUID
import NoodleOS.Auth.Types (AuthId, authIdFromKey, authIdKey)
import NoodleOS.Error (NoodleOSError(..), Error'(..))
import NoodleOS.Monad (NoodleOS)
import NoodleOS.Backend (targetRoot)
import NoodleOS.Room qualified as Room
import NoodleOS.Session (fromClientPathChecked, storageUnnoted, storageWith)
import NoodleOS.Storage (Storage(..))
import NoodleOS.Store (Collection(..), Store(..), CollectionName(SyncDevices))
import NoodleOS.Sync.Types (Device(..), Sync(..))
import NoodleOS.Target.Types (AnyTarget, TargetId, toText)
import NoodleOS.Types (Env(..))
import Web.HttpApiData (parseUrlPiece)


-- | The devices kept, each by the hash of its token.
load :: Collection -> IO (Map Text Device)
load c = do
  rows <- c.list
  pure (map_fromList [ (key, d) | (key, v) <- rows, Just d <- [parseMaybe parse v] ])
  where
    parse = withObject "device" \o -> do
      name   <- o .: "name"
      user   <- o .: "user" >>= maybe (fail "user") pure . authIdFromKey
      target <- o .: "target" >>= either (fail . txt_unpack) pure . parseUrlPiece
      folder <- ClientPath <$> o .: "folder"
      made   <- o .: "made"
      pure Device { name, user, target, folder, made }


stored :: Device -> Value
stored d = object
  [ "name" .= d.name, "user" .= authIdKey d.user, "target" .= toText d.target
  , "folder" .= d.folder.unClientPath, "made" .= d.made ]


-- | What a token is kept by.
keyOf :: Text -> Text
keyOf = txt_pack . concatMap (printf "%02x") . bs_unpack . SHA256.hash . txt_encode


-- | Make a device. Answers with what it's kept by, and its token: this once.
-- The folder is opened first: one that isn't there, or isn't its user's to
-- get at, is refused now and not found out by the program later.
add :: Text -> AuthId -> TargetId -> ClientPath -> NoodleOS (Text, Text)
add name user target folder = do
  env   <- ask
  token <- liftIO (txt_replace "-" "" . txt_concat . map UUID.toText <$> replicateM 2 UUID.nextRandom)
  made  <- liftIO time_now
  let key = keyOf token
      d   = Device { name, user, target, folder, made }
  o     <- open d
  isDir <- o.storage.isDirectory o.top
  unless isDir (throwIO (NoodleOSError InvalidDir "That isn't a folder you can get at"))
  atomically (modifyTVar' env.sync.devices (map_insert key d))
  liftIO ((env.store.collection SyncDevices).put key (stored d))
  pure (key, token)


-- | Take a device away: its token lets nobody in from now on.
remove :: Text -> NoodleOS ()
remove key = do
  env <- ask
  atomically (modifyTVar' env.sync.devices (map_delete key))
  liftIO ((env.store.collection SyncDevices).delete key)


-- | Someone's devices, each with what it's kept by.
ofUser :: AuthId -> NoodleOS [(Text, Device)]
ofUser user = do
  env <- ask
  filter ((== user) . (.user) . snd) . map_toList <$> readTVarIO env.sync.devices


byToken :: Text -> NoodleOS (Maybe Device)
byToken token = do
  env <- ask
  map_lookup (keyOf token) <$> readTVarIO env.sync.devices


-- | A device's folder, to be used: its storage (letting through what its
-- user may do), and where the folder is.
data Opened = Opened
  { target  :: AnyTarget
  , storage :: Storage NoodleOS
    -- | The same storage, for looking only: what's listed through it isn't
    -- noted (NoodleOS.Freshness), which a whole tree listed at every look
    -- would be, a folder at a time.
  , looking :: Storage NoodleOS
  , top     :: AbsPath
  }


open :: Device -> NoodleOS Opened
open d = do
  env     <- ask
  targets <- readTVarIO env.targets
  target  <- maybe (throwIO (NoodleOSError TargetError "This device's storage is no longer there")) pure (lookup d.target targets)
  let root = targetRoot target
  access  <- atomically (Room.accessOf env (Just d.user) d.target root)
  storage <- storageWith access target
  looking <- storageUnnoted access target
  top     <- fromClientPathChecked root d.folder
  pure Opened { target, storage, looking, top }


-- | These folders of a target are some device's: they're watched from now
-- on (NoodleOS.Freshness), as the folders someone has open are.
watch :: TargetId -> [AbsPath] -> NoodleOS ()
watch target dirs = do
  env <- ask
  atomically (modifyTVar' env.sync.watched (map_insertWith set_union target (set_fromList dirs)))
