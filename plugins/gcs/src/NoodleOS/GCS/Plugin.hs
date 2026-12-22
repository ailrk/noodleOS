-- | Google Cloud Storage for noodleOS, as a backend plugin: a target is a
-- bucket (NoodleOS.GCS.Bucket says how it's shown as files).
--
-- A folder's listing is kept for a few seconds, and forgotten when noodleOS
-- changes the folder.
--
-- What others do to the bucket is known where the bucket tells
-- (NoodleOS.GCS.Events): a target with a `subscription` has it read for as
-- long as the target is open; noodleOS is nudged when something arrives, and
-- `changes/since` hands on the folders it was about. A bucket that tells
-- nowhere can't be asked (`changes/since` is unsupported there), and
-- noodleOS walks it instead.
module NoodleOS.GCS.Plugin
  ( Env(..)
  , newEnv
  , plugin
  ) where

import Control.Concurrent (QSem, ThreadId, forkIO, killThread, newQSem, threadDelay)
import Control.Concurrent.STM
import Control.Exception (finally)
import Control.Monad (forM, forM_, forever, unless, when)
import Data.Aeson (FromJSON, Value(..), object, withObject, (.:), (.:?), (.=))
import Data.Aeson qualified as Aeson
import Data.Aeson.Key qualified as Key
import Data.Aeson.Types (Parser, parseEither)
import Data.Map.Strict (Map)
import Data.Map.Strict qualified as Map
import Data.Maybe (fromMaybe, isJust)
import Data.Set (Set)
import Data.Set qualified as Set
import Data.Text (Text)
import Data.Text qualified as T
import Data.Time.Clock (NominalDiffTime, UTCTime, addUTCTime, getCurrentTime)
import Network.HTTP.Client (Manager)
import NoodleOS.GCS.Bucket
import NoodleOS.GCS.Events qualified as Events
import NoodleOS.OAuth.Google (googleTokens, readCredentials)
import NoodleOS.OAuth.Http (Api(..), apiError)
import NoodleOS.OAuth.Resumable (defaultChunkSize)
import NoodleOS.OAuth.Tokens (accessToken, forgetToken)
import NoodleOS.Sidecar.Kept (Kept, keptOr, newKept)
import NoodleOS.Sidecar.Kept qualified as Kept
import NoodleOS.Sidecar.Plugin (Call(..), Host(..), Plugin(..), failWith, trySync)
import NoodleOS.Sidecar.Protocol (protocolVersion)
import System.Environment (lookupEnv)
import System.IO (hPutStrLn, stderr)
import Text.Read (readMaybe)


data Env = Env
  { manager   :: Manager
  , storage   :: String          -- ^ Cloud Storage's API (tests have their own)
  , pubsub    :: String          -- ^ Pub/Sub's
  , slots     :: QSem            -- ^ calls to Google at once, for every target
  , chunkSize :: Int
  , cacheFor  :: NominalDiffTime
  , targets   :: TVar (Map Text Target)
  }

data Target = Target
  { bucket   :: Bucket
  , listings :: Kept Text [Entry]                    -- ^ by folder, for `cacheFor`
  , size     :: TVar (Maybe (UTCTime, Integer))      -- ^ the bytes in the bucket, for a minute
  , told     :: TVar (Set Text)                      -- ^ the folders the bucket's events were about, not yet handed on
  , reader   :: Maybe ThreadId                       -- ^ who's taking its events, where they're told
  }


newEnv :: Manager -> IO Env
newEnv manager = do
  slots   <- newQSem 16
  targets <- newTVarIO Map.empty
  pure Env { manager, storage = "https://storage.googleapis.com", pubsub = "https://pubsub.googleapis.com", slots
           , chunkSize = defaultChunkSize, cacheFor = 10, targets }


manifest :: Value
manifest = object
  [ "protocol" .= protocolVersion
  , "label"    .= ("Google Cloud Storage" :: Text)
  , "icon"     .= ("bxl-google-cloud" :: Text)
  , "fields"   .=
      [ field "bucket"       "Bucket"            "bucket-name" True
      , field "credentials"  "Credentials file"  "a service account's key file (default: the one GOOGLE_APPLICATION_CREDENTIALS names)" False
      , field "subscription" "Events subscription" "a Pub/Sub subscription the bucket's notifications go to: projects/…/subscriptions/… (optional)" False
      ]
  , "supports" .= object [ "folders" .= True, "symlinks" .= False, "usage" .= True, "zip" .= False, "concurrent" .= True, "changes" .= True ]
  ]
  where
    field :: Text -> Text -> Text -> Bool -> Value
    field key label placeholder required = object [ "key" .= key, "label" .= label, "placeholder" .= placeholder, "required" .= required ]


plugin :: Env -> Host -> Plugin
plugin env host = Plugin { manifest, concurrency = 16, handle = handle env host }


handle :: Env -> Host -> Call -> IO Value
handle env host c = case c.method of
  "target/open"  -> openTarget env host c.params
  "target/close" -> do
    tid    <- param "target"
    closed <- atomically (stateTVar env.targets (\m -> (Map.lookup tid m, Map.delete tid m)))
    forM_ (closed >>= (.reader)) killThread
    pure Null
  "stat" -> within \t -> do
    path <- param "path"
    info <$> (stat t.bucket path >>= maybe (failWith "not_found" "no such file") pure)
  "list" -> within \t -> do
    path <- param "path"
    Aeson.toJSON . map info <$> keptOr t.listings (folderOf path) (list t.bucket path)
  "read" -> within \t -> do
    path   <- param "path"
    offset <- fromMaybe 0 <$> optional "offset"
    len    <- optional "length"
    readBytes t.bucket path offset len c.send
    pure Null
  "write" -> within \t -> do
    path <- param "path" >>= named
    write t.bucket path c.receive `finally` forget t path
    pure Null
  "newFile" -> within \t -> do
    path <- param "path" >>= named
    free t path
    write t.bucket path (pure Nothing) `finally` forget t path
    made t path
  "newFolder" -> within \t -> do
    path <- param "path" >>= named
    free t path
    makeFolder t.bucket path `finally` forget t path
    made t path
  "move" -> within \t -> do
    moves <- param "moves" :: IO [(Text, Text)]
    forM_ moves \(from, to) -> unless (folderOf from == folderOf to) do
      _ <- named from
      -- (noodleOS looks before it asks; if something got there since, it isn't written over.)
      free t to
      move t.bucket from to `finally` (forget t from >> forget t to)
    pure Null
  "rename" -> within \t -> do
    path <- param "path" >>= named
    name <- param "name"
    when (T.null name || T.any (== '/') name || name `elem` [".", ".."]) (failWith "invalid_path" "not a name")
    let to = T.dropWhileEnd (/= '/') (folderOf path) <> name
    unless (to == folderOf path) do
      free t to
      move t.bucket path to `finally` (forget t path >> forget t to)
    pure Null
  "delete" -> within \t -> do
    path <- param "path" >>= named
    remove t.bucket path `finally` forget t path
    pure Null
  -- A bucket has no size limit: only what's used, by listing it.
  "usage" -> within \t -> do
    now  <- getCurrentTime
    kept <- readTVarIO t.size
    n <- case kept of
      Just (at, n) | addUTCTime 60 at > now -> pure n
      _ -> do
        n <- used t.bucket
        n <$ atomically (writeTVar t.size (Just (now, n)))
    pure (object [ "used" .= n ])
  "changes/since" -> within \t -> optional "cursor" >>= changesSince t
  other -> failWith "unsupported" ("unknown method " <> other)
  where
    param :: FromJSON a => Text -> IO a
    param k = either (\e -> failWith "invalid_path" ("bad request: " <> T.pack e)) pure
      (parseEither (withObject "params" (.: Key.fromText k)) c.params)

    optional :: FromJSON a => Text -> IO (Maybe a)
    optional k = either (\e -> failWith "invalid_path" ("bad request: " <> T.pack e)) pure
      (parseEither (withObject "params" (.:? Key.fromText k)) c.params)

    within :: (Target -> IO Value) -> IO Value
    within k = do
      tid <- param "target"
      Map.lookup tid <$> readTVarIO env.targets >>= maybe (failWith "unavailable" "that target isn't open") k

    -- A path that names something in the bucket: not the bucket itself.
    named path
      | folderOf path == "/" = failWith "denied" "that's the whole bucket"
      | otherwise            = pure path

    free t path = do
      taken <- isJust <$> stat t.bucket path
      when taken (failWith "exists" "that name is already taken")

    made t path = info <$> (stat t.bucket path >>= maybe (failWith "internal" "Cloud Storage doesn't show what it took") pure)


-- | Forget what's kept of the folders a path is in (all of them: a name makes
-- the folders above it, and its going can unmake them), and of the bucket's size.
forget :: Target -> Text -> IO ()
forget t path = atomically do
  Kept.forget t.listings (foldersAbove (T.dropWhile (== '/') path))
  -- (If it was a folder, what's kept of it, and of every folder in it, went with it.)
  Kept.forgetWhere t.listings (\folder -> (folderOf path <> "/") `T.isPrefixOf` (folder <> "/"))
  writeTVar t.size Nothing


-- | "/a/b/" and "a/b" are "/a/b"; the top is "/".
folderOf :: Text -> Text
folderOf p = "/" <> T.intercalate "/" (filter (not . T.null) (T.splitOn "/" p))


info :: Entry -> Value
info e = object $
  [ "path" .= e.path
  , "type" .= (if e.folder then "dir" else "file" :: Text)
  , "mime" .= e.mime
  , "link" .= ("none" :: Text)
  ]
  <> [ "size"  .= s | Just s <- [e.size] ]
  <> [ "mtime" .= m | Just m <- [e.modified] ]


-- | The answer to `changes/since`: the folders the bucket's events told of
-- since it was last asked.
changesSince :: Target -> Maybe Text -> IO Value
changesSince t cursor
  | Nothing <- t.reader = failWith "unsupported" "this bucket tells nowhere what changes in it (no subscription)"
  | otherwise = case cursor of
      Nothing -> pure (answer 0 [])
      Just at -> do
        folders <- atomically (stateTVar t.told (, Set.empty))
        pure (answer (maybe 0 (+ 1) (readMaybe (T.unpack at))) (Set.toList folders))
  where
    answer :: Int -> [Text] -> Value
    answer n found = object [ "cursor" .= T.pack (show n), "changes" .= [ object [ "path" .= p ] | p <- found ] ]


openTarget :: Env -> Host -> Value -> IO Value
openTarget env host params = do
  (tid, settings) <- either (\e -> failWith "invalid_path" ("bad request: " <> T.pack e)) pure
    (parseEither (withObject "params" \o -> (,) <$> o .: "target" <*> (o .: "config" >>= settingsOf)) params)
  fromEnv <- lookupEnv "GOOGLE_APPLICATION_CREDENTIALS"
  file    <- maybe (failWith "invalid_path" "name a service account's key file (credentials), or set GOOGLE_APPLICATION_CREDENTIALS (and is it among the plugin's `env`?)") pure
               (fmap T.unpack settings.credentials <|> fromEnv)
  tokens  <- readCredentials file Nothing >>= googleTokens env.manager "https://www.googleapis.com/auth/cloud-platform"
  let api base patience service = Api { service, refusal = apiError service, manager = env.manager, base, token = accessToken tokens, forget = forgetToken tokens, slots = env.slots, patience }
      bucket = Bucket { api = api env.storage 30 "Cloud Storage", name = settings.bucket, chunkSize = env.chunkSize }
  -- Look now: a wrong name or a refused key is said here, not on first use.
  reach bucket
  listings <- newKept env.cacheFor
  size     <- newTVarIO Nothing
  told     <- newTVarIO Set.empty
  -- (Pub/Sub holds a pull open until there's something to give: it's waited for longer.)
  reader   <- forM settings.subscription \s -> forkIO (readEvents host tid (api env.pubsub 120 "Pub/Sub") s bucket.name listings told)
  -- Opened again (its settings changed): the subscription it had is no longer read.
  old <- atomically (stateTVar env.targets (\m -> (Map.lookup tid m, Map.insert tid Target { bucket, listings, size, told, reader } m)))
  forM_ (old >>= (.reader)) killThread
  pure (object [ "name" .= settings.bucket, "location" .= ("gs://" <> settings.bucket) ])
  where a <|> b = maybe b Just a


-- | Take the bucket's events for as long as the target is open: the folders
-- each was about are no longer what's kept of them, and noodleOS is nudged to
-- ask what changed. A subscription that can't be read is said so (in the
-- plugin's log), and tried again in a while.
readEvents :: Host -> Text -> Api -> Text -> Text -> Kept Text [Entry] -> TVar (Set Text) -> IO ()
readEvents host tid api subscription bucket listings told = forever do
  trySync (Events.receive api subscription bucket) >>= \case
    Left e -> do
      hPutStrLn stderr ("the events of the bucket " <> T.unpack bucket <> " can't be read (trying again in a minute): " <> take 300 (show e))
      threadDelay (60 * 1000000)
    Right batch -> do
      let folders = concatMap foldersAbove batch.names
      unless (null folders) do
        atomically (Kept.forget listings folders >> modifyTVar' told (Set.union (Set.fromList folders)))
        host.changed tid
      Events.done api subscription batch.receipts
      -- (Nothing to give, said at once rather than after a wait: not asked again in a hurry.)
      when (null batch.receipts) (threadDelay 2000000)


data Settings = Settings
  { bucket       :: Text
  , credentials  :: Maybe Text
  , subscription :: Maybe Text
  }

settingsOf :: Value -> Parser Settings
settingsOf = withObject "config" \o -> Settings <$> o .: "bucket" <*> given o "credentials" <*> given o "subscription"
  where given o k = (>>= \t -> if T.null (T.strip t) then Nothing else Just (T.strip t)) <$> o .:? k
