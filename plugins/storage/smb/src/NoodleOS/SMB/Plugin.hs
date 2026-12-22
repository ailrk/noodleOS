-- | SMB for noodleOS, as a backend plugin: a target is a share on a Windows
-- machine, a Samba server or a NAS (or a folder in one), spoken to in SMB2
-- here (NoodleOS.SMB.Client), with no other program's help.
--
-- The session is started when first needed, and again if it ends. What
-- others change in the share is told by the server as it happens: the top
-- folder is watched, with all under it, and noodleOS is nudged. A server
-- that won't watch is walked by noodleOS instead.
module NoodleOS.SMB.Plugin
  ( Env(..)
  , newEnv
  , plugin
  ) where

import Control.Concurrent (ThreadId, forkIO, killThread, threadDelay)
import Control.Concurrent.MVar (MVar, modifyMVar, newMVar, readMVar)
import Control.Concurrent.STM
import Control.Exception (fromException, handle, onException, throwIO)
import Control.Monad (forM_, unless, when)
import Data.Aeson (FromJSON, Value(..), object, withObject, (.:), (.:?), (.=))
import Data.Aeson qualified as Aeson
import Data.Aeson.Key qualified as Key
import Data.Aeson.Types (Parser, parseEither)
import Data.Map.Strict (Map)
import Data.Map.Strict qualified as Map
import Data.Maybe (fromMaybe)
import Data.Set (Set)
import Data.Set qualified as Set
import Data.Text (Text)
import Data.Text qualified as T
import Data.Text.Encoding qualified as TE
import Data.Word (Word32)
import Network.Mime (defaultMimeLookup)
import NoodleOS.SMB.Auth (Who(..))
import NoodleOS.SMB.Client
import NoodleOS.SMB.Wire (Info(..), Space(..))
import NoodleOS.Sidecar.Plugin (Call(..), Host(..), Plugin(..), PluginError(..), failWith, trySync)
import NoodleOS.Sidecar.Protocol (protocolVersion)
import Numeric (showHex)
import System.Environment (lookupEnv)
import System.IO (hPutStrLn, stderr)
import Text.Read (readMaybe)


newtype Env = Env
  { targets :: TVar (Map Text Target)
  }

data Target = Target
  { place    :: Where
  , folder   :: [Text]                  -- ^ the folder in the share served as "/"
  , session  :: MVar (Maybe Session)    -- ^ started when needed
    -- | What the server said changed, not yet handed on: folders, or (True) more than it could say.
  , told     :: TVar (Set Text, Bool)
  , watching :: TVar Bool               -- ^ the server tells of changes
  , watcher  :: ThreadId
  }


newEnv :: IO Env
newEnv = Env <$> newTVarIO Map.empty


manifest :: Value
manifest = object
  [ "protocol" .= protocolVersion
  , "label"    .= ("SMB share" :: Text)
  , "icon"     .= ("bxs-network-chart" :: Text)
  , "fields"   .=
      [ field "host"         "Server"            "nas.local, or an address" True
      , field "share"        "Share"             "the share's name" True
      , field "folder"       "Folder"            "a folder in the share (default: all of it)" False
      , field "username"     "Username"          "user, or DOMAIN\\user (default: a guest)" False
      , field "password_env" "Password variable" "the environment variable with the password (default: NOODLEOS_SMB_PASSWORD)" False
      , field "port"         "Port"              "445" False
      ]
  , "supports" .= object [ "folders" .= True, "symlinks" .= False, "usage" .= True, "zip" .= False, "concurrent" .= True, "changes" .= True ]
  ]
  where
    field :: Text -> Text -> Text -> Bool -> Value
    field key label placeholder required = object [ "key" .= key, "label" .= label, "placeholder" .= placeholder, "required" .= required ]


plugin :: Env -> Host -> Plugin
plugin env host = Plugin { manifest, concurrency = 16, handle = \c -> said (answerTo env host c) }


answerTo :: Env -> Host -> Call -> IO Value
answerTo env host c = case c.method of
  "target/open"  -> openTarget env host c.params
  "target/close" -> do
    tid    <- param "target"
    closed <- atomically (stateTVar env.targets (\m -> (Map.lookup tid m, Map.delete tid m)))
    forM_ closed shut
    pure Null
  "stat" -> within \t s -> do
    path <- param "path"
    entry path <$> (at t path >>= stat s)
  "list" -> within \t s -> do
    path <- param "path"
    there <- at t path
    Aeson.toJSON . map (\(name, info) -> entry (child path name) info) <$> list s there
  "read" -> within \t s -> do
    path   <- param "path"
    offset <- fromMaybe 0 <$> optional "offset"
    len    <- optional "length"
    there  <- at t path
    readBytes s there offset len c.send
    pure Null
  "write" -> within \t s -> do
    there <- param "path" >>= inside t
    writeBytes s there c.receive
    pure Null
  "newFile"   -> within \t s -> do
    path <- param "path"
    entry path <$> (inside t path >>= \there -> make s there False)
  "newFolder" -> within \t s -> do
    path <- param "path"
    entry path <$> (inside t path >>= \there -> make s there True)
  "move" -> within \t s -> do
    moves <- param "moves" :: IO [(Text, Text)]
    forM_ moves \(from, to) -> do
      here  <- inside t from
      there <- inside t to
      unless (here == there) (rename s here there)
    pure Null
  "rename" -> within \t s -> do
    path <- param "path"
    name <- param "name"
    when (T.null name || T.any (== '/') name || name `elem` [".", ".."]) (failWith "invalid_path" "not a name")
    here  <- inside t path
    there <- inside t (T.dropWhileEnd (/= '/') (T.dropWhileEnd (== '/') path) <> name)
    unless (here == there) (rename s here there)
    pure Null
  "delete" -> within \t s -> do
    there <- param "path" >>= inside t
    removeAll s there
    pure Null
  "usage" -> within \_ s -> do
    Space { total, free } <- space s
    pure (object [ "used" .= (total - free), "total" .= total ])
  "changes/since" -> within \t _ -> optional "cursor" >>= changesSince t
  other -> failWith "unsupported" ("unknown method " <> other)
  where
    param :: FromJSON a => Text -> IO a
    param k = either (\e -> failWith "invalid_path" ("bad request: " <> T.pack e)) pure
      (parseEither (withObject "params" (.: Key.fromText k)) c.params)

    optional :: FromJSON a => Text -> IO (Maybe a)
    optional k = either (\e -> failWith "invalid_path" ("bad request: " <> T.pack e)) pure
      (parseEither (withObject "params" (.:? Key.fromText k)) c.params)

    -- With the target named, and its session (started if there's none).
    within :: (Target -> Session -> IO Value) -> IO Value
    within k = do
      tid <- param "target"
      t <- Map.lookup tid <$> readTVarIO env.targets >>= maybe (failWith "unavailable" "that target isn't open") pure
      sessionOf t >>= k t


-- | A folder, and everything in it first: a server deletes only empty ones.
-- A link goes itself, not what it leads to.
removeAll :: Session -> Text -> IO ()
removeAll s path = do
  info <- stat s path
  when (info.folder && not info.link) do
    list s path >>= mapM_ \(name, _) -> removeAll s (path <> "\\" <> name)
  remove s path


------------------------------------------------------------
-- Paths

-- | Where a target's path is in the share: "/a/b" is "a\b" under the
-- target's folder. A name can't climb out, or be more than one.
at :: Target -> Text -> IO Text
at t path = do
  let names = filter (\n -> not (T.null n) && n /= ".") (T.splitOn "/" path)
  when (any (\n -> n == ".." || T.any (== '\\') n) names) (failWith "invalid_path" "not a path in the share")
  pure (T.intercalate "\\" (t.folder <> names))

-- | `at`, for what's in the target: not the target itself.
inside :: Target -> Text -> IO Text
inside t path = do
  there <- at t path
  when (there == T.intercalate "\\" t.folder) (failWith "denied" "that's the whole share")
  pure there

child :: Text -> Text -> Text
child dir name = case T.dropWhileEnd (== '/') dir of
  ""   -> "/" <> name
  dir' -> dir' <> "/" <> name


entry :: Text -> Info -> Value
entry path info = object $
  [ "path" .= (if T.null path then "/" else path)
  , "type" .= (if info.folder then "dir" else "file" :: Text)
  , "mime" .= (if info.folder then "inode/directory" else TE.decodeUtf8Lenient (defaultMimeLookup path))
  , "link" .= ("none" :: Text)
  , "mtime" .= info.modified
  , "atime" .= info.accessed
  ]
  <> [ "size" .= info.size | not info.folder ]


------------------------------------------------------------
-- Changes

-- | The answer to `changes/since`: the folders the server told of since it
-- was last asked.
changesSince :: Target -> Maybe Text -> IO Value
changesSince t cursor = do
  watching <- readTVarIO t.watching
  unless watching (failWith "unsupported" "this server doesn't tell what changes in the share")
  case cursor of
    Nothing -> pure (answer 0 [])
    Just at' -> do
      (folders, everything) <- atomically (stateTVar t.told (, (Set.empty, False)))
      pure $ answer (maybe 0 (+ 1) (readMaybe (T.unpack at'))) $
        if everything then [ object [ "path" .= ("/" :: Text), "below" .= True ] ] else [ object [ "path" .= p ] | p <- Set.toList folders ]
  where
    answer :: Int -> [Value] -> Value
    answer n found = object [ "cursor" .= T.pack (show n), "changes" .= found ]


-- | Watch the target's folder for as long as the target is open. What
-- changed while there was no session isn't known: everything may have.
watchChanges :: Host -> Text -> Target -> IO ()
watchChanges host tid t = do
  let heard changed = do
        atomically $ modifyTVar' t.told \(folders, everything) -> case changed of
          Nothing    -> (folders, True)
          Just paths -> (Set.union folders (Set.fromList (map folderOf paths)), everything)
        host.changed tid
      -- "a\b\c.txt" changed: the folder "/a/b" isn't what it was.
      folderOf path = "/" <> T.intercalate "/" (drop 1 (reverse (T.splitOn "\\" path)) & reverse)
      (&) x f = f x
      unwatched status = do
        hPutStrLn stderr ("the share " <> T.unpack t.place.share <> " on " <> T.unpack t.place.host <> " isn't watched for changes (the server said " <> statusName status <> "): noodleOS walks it instead")
        atomically (writeTVar t.watching False)
      -- `lost`: the session ended since the last watch, so what changed meanwhile wasn't told.
      loop lost = trySync (sessionOf t >>= \s -> when lost (heard Nothing) >> watch s (T.intercalate "\\" t.folder) heard) >>= \case
        Right status -> unwatched status
        -- The server's own "no" isn't asked for again; a connection that went is waited for.
        Left e | Just (Refused status) <- fromException e -> unwatched status
               | otherwise -> threadDelay (30 * 1000000) >> loop True
  loop False


------------------------------------------------------------
-- Sessions

-- | The target's session: the one there is, or a new one if it ended.
sessionOf :: Target -> IO Session
sessionOf t = modifyMVar t.session \current -> do
  live <- maybe (pure False) alive current
  case current of
    Just s | live -> pure (current, s)
    _ -> do
      s <- connect t.place
      pure (Just s, s)


shut :: Target -> IO ()
shut t = do
  killThread t.watcher
  readMVar t.session >>= mapM_ disconnect


openTarget :: Env -> Host -> Value -> IO Value
openTarget env host params = do
  (tid, settings) <- either (\e -> failWith "invalid_path" ("bad request: " <> T.pack e)) pure
    (parseEither (withObject "params" \o -> (,) <$> o .: "target" <*> (o .: "config" >>= settingsOf)) params)
  who <- case settings.username of
    Nothing -> pure Nobody
    Just name -> do
      let variable = fromMaybe "NOODLEOS_SMB_PASSWORD" settings.passwordEnv
      password <- lookupEnv (T.unpack variable) >>= maybe (failWith "invalid_path" ("the password isn't set: " <> variable <> " (and is it among the plugin's `env`?)")) (pure . T.pack)
      -- "DOMAIN\user", or just "user".
      pure case T.breakOn "\\" name of
        (user, "")     -> Who { domain = "", user, password }
        (domain, rest) -> Who { domain, user = T.drop 1 rest, password }
  let place  = Where { host = settings.host, port = fromMaybe 445 settings.port, share = settings.share, who }
      folder = filter (not . T.null) (T.split (\ch -> ch == '/' || ch == '\\') (fromMaybe "" settings.folder))
  -- Connect now: a wrong name, share or password is said here, not on first use.
  s <- connect place
  top <- stat s (T.intercalate "\\" folder) `onException` disconnect s
  unless top.folder (disconnect s >> failWith "invalid_path" "that isn't a folder in the share")
  session  <- newMVar (Just s)
  told     <- newTVarIO (Set.empty, False)
  watching <- newTVarIO True
  -- (The watcher is the target's own, and the target has the watcher: tied here.)
  ready <- newEmptyTMVarIO
  watcher <- forkIO (atomically (readTMVar ready) >>= watchChanges host tid)
  let target = Target { place, folder, session, told, watching, watcher }
  atomically (putTMVar ready target)
  replaced <- atomically (stateTVar env.targets (\m -> (Map.lookup tid m, Map.insert tid target m)))
  forM_ replaced shut
  let location = "smb://" <> settings.host <> "/" <> T.intercalate "/" (settings.share : folder)
  pure (object [ "name" .= fromMaybe settings.share (lastOf folder), "location" .= location ])
  where lastOf xs = if null xs then Nothing else Just (last xs)


data Settings = Settings
  { host        :: Text
  , share       :: Text
  , folder      :: Maybe Text
  , username    :: Maybe Text
  , passwordEnv :: Maybe Text
  , port        :: Maybe Int
  }

settingsOf :: Value -> Parser Settings
settingsOf = withObject "config" \o -> do
  host        <- T.strip <$> o .: "host"
  share       <- T.dropAround (\ch -> ch == '/' || ch == '\\') . T.strip <$> o .: "share"
  folder      <- given o "folder"
  username    <- given o "username"
  passwordEnv <- given o "password_env"
  -- (Settings sends every field as text; a config file may have a number.)
  port        <- o .:? "port" >>= \case
    Nothing         -> pure Nothing
    Just (Number n) -> pure (Just (round n))
    Just (String p) | T.null (T.strip p) -> pure Nothing
                    | Just n <- readMaybe (T.unpack (T.strip p)) -> pure (Just n)
    Just _          -> fail "port: a number"
  when (T.null host || T.null share) (fail "host and share: both are needed")
  pure Settings { host, share, folder, username, passwordEnv, port }
  where given o k = (>>= \t -> if T.null (T.strip t) then Nothing else Just (T.strip t)) <$> o .:? k


------------------------------------------------------------
-- Errors

-- | What went wrong, as noodleOS shows it.
said :: IO a -> IO a
said = handle \case
  Gone why       -> throwIO PluginError { kind = "unavailable", message = why }
  Refused status -> throwIO case status of
    0xC000000F -> PluginError "not_found" "no such file"
    0xC0000034 -> PluginError "not_found" "no such file"
    0xC000003A -> PluginError "not_found" "no such folder"
    0xC0000103 -> PluginError "not_found" "not a folder"
    0xC0000035 -> PluginError "exists" "that name is already taken"
    0xC0000022 -> PluginError "denied" "the server won't allow that"
    0xC0000043 -> PluginError "denied" "the file is in use by someone else"
    0xC000006D -> PluginError "denied" "the server refused the username or password"
    0xC000006E -> PluginError "denied" "the server won't sign that account in"
    0xC0000072 -> PluginError "denied" "that account is disabled"
    0xC00000CC -> PluginError "invalid_path" "the server has no share by that name"
    0xC0000033 -> PluginError "invalid_path" "the server won't have that as a name"
    0xC00000BA -> PluginError "invalid_path" "that's a folder"
    0xC000007F -> PluginError "unavailable" "the disk is full"
    0xC0000101 -> PluginError "unavailable" "the folder isn't empty yet: someone put something in it"
    _          -> PluginError "internal" ("the server refused: " <> T.pack (statusName status))


statusName :: Word32 -> String
statusName status = case status of
  0xC00000BB -> "it's not supported"
  0xC0000002 -> "it's not implemented"
  _          -> "status 0x" <> showHex status ""
