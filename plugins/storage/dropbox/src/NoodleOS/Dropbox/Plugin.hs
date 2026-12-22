-- | Dropbox for noodleOS, as a backend plugin: a target is a person's
-- Dropbox, or a folder of it (NoodleOS.Dropbox.Api says how it's talked to).
--
-- Who that is comes from signing in to Dropbox from noodleOS, as an app
-- registered for it (`app_key`). What the sign-in made is a refresh token
-- noodleOS keeps.
--
-- What others change is told as it happens: Dropbox is asked to say when
-- something changes under the target's folder, for as long as the target is
-- open; noodleOS is nudged, and `changes/since` hands on the folders.
module NoodleOS.Dropbox.Plugin
  ( Env(..)
  , newEnv
  , plugin
  ) where

import Control.Concurrent (QSem, ThreadId, forkIO, killThread, newQSem, threadDelay)
import Control.Concurrent.STM
import Control.Exception (catch, finally, throwIO)
import Control.Monad (forM_, unless, when)
import Data.Aeson (FromJSON, Value(..), object, withObject, (.:), (.:?), (.=))
import Data.Aeson qualified as Aeson
import Data.Aeson.Key qualified as Key
import Data.Aeson.Types (Parser, parseEither)
import Data.ByteString (ByteString)
import Data.Map.Strict (Map)
import Data.Map.Strict qualified as Map
import Data.Maybe (fromMaybe)
import Data.Set (Set)
import Data.Set qualified as Set
import Data.Text (Text)
import Data.Text qualified as T
import Data.Text.Encoding qualified as TE
import Data.Time.Clock (NominalDiffTime)
import Network.HTTP.Client (Manager)
import Network.Mime (defaultMimeLookup)
import NoodleOS.Dropbox.Api
import NoodleOS.OAuth.Http (Api(..))
import NoodleOS.OAuth.SignIn (SignIn, authorizeUrl, exchange, newSignIn)
import NoodleOS.OAuth.Tokens (Granted(..), accessToken, forgetToken, grant, newTokens)
import NoodleOS.Sidecar.Kept (Kept, keptOr, newKept)
import NoodleOS.Sidecar.Kept qualified as Kept
import NoodleOS.Sidecar.Plugin (Call(..), Host(..), Plugin(..), PluginError(..), failWith, trySync)
import NoodleOS.Sidecar.Protocol (protocolVersion)
import System.Environment (lookupEnv)
import System.IO (hPutStrLn, stderr)
import Text.Read (readMaybe)


data Env = Env
  { manager   :: Manager
  , names     :: String          -- ^ Dropbox's API for names (tests have their own)
  , contents  :: String          -- ^ for contents
  , notify    :: String          -- ^ for waiting on changes
  , signInAt  :: (String, String)   -- ^ where Dropbox signs people in, and where a code is traded
  , slots     :: QSem            -- ^ calls to Dropbox at once, for every target
  , chunkSize :: Int
  , cacheFor  :: NominalDiffTime
  , targets   :: TVar (Map Text Target)
  , signIns   :: TVar (Map Text (SignIn, ByteString))    -- ^ sign-ins under way, by target, each with where Dropbox sends the browser back
  }

data Target = Target
  { dropbox  :: Dropbox
  , folder   :: Text                      -- ^ the folder served as "/": "" for all of it, or "/a/b"
  , listings :: Kept Text [Entry]         -- ^ by folder, in small letters, for `cacheFor`
  , told     :: TVar (Set Text)           -- ^ the folders Dropbox said changed, not yet handed on
  , watcher  :: ThreadId
  }


newEnv :: Manager -> IO Env
newEnv manager = do
  slots   <- newQSem 8
  targets <- newTVarIO Map.empty
  signIns <- newTVarIO Map.empty
  pure Env { manager, names = "https://api.dropboxapi.com", contents = "https://content.dropboxapi.com", notify = "https://notify.dropboxapi.com"
           , signInAt = ("https://www.dropbox.com/oauth2/authorize", "https://api.dropboxapi.com/oauth2/token")
           , slots, chunkSize = 8 * 1024 * 1024, cacheFor = 20, targets, signIns }


manifest :: Value
manifest = object
  [ "protocol" .= protocolVersion
  , "label"    .= ("Dropbox" :: Text)
  , "icon"     .= ("bxl-dropbox" :: Text)
  , "fields"   .=
      [ field "app_key"        "App key"             "of an app made in Dropbox's App Console" True
      , field "app_secret_env" "App secret variable" "the environment variable with the app's secret (optional)" False
      , field "folder"         "Folder"              "/Photos: a folder of the Dropbox (default: all of it)" False
      ]
  , "supports" .= object [ "folders" .= True, "symlinks" .= False, "usage" .= True, "zip" .= False, "concurrent" .= True, "signIn" .= True, "changes" .= True ]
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
    forM_ closed \t -> killThread t.watcher
    pure Null
  -- Signing in from noodleOS: where to send the browser, and then what
  -- Dropbox sent back, for the credential.
  "auth/begin" -> do
    tid      <- param "target"
    redirect <- TE.encodeUtf8 <$> param "redirect"
    app      <- param "config" >>= appOf
    signIn   <- newSignIn
    atomically (modifyTVar' env.signIns (Map.insert tid (signIn, redirect)))
    -- ("offline": a refresh token is wanted, not only an hour's access.)
    let url = authorizeUrl (fst env.signInAt) (TE.encodeUtf8 app.key) redirect signIn [ ("token_access_type", "offline") ]
    pure (object [ "url" .= TE.decodeUtf8 url ])
  "auth/finish" -> do
    tid   <- param "target"
    app   <- param "config" >>= appOf
    query <- param "query" :: IO (Map Text Text)
    (signIn, redirect) <- atomically (stateTVar env.signIns (\m -> (Map.lookup tid m, Map.delete tid m)))
      >>= maybe (failWith "denied" "no sign-in was under way for this target: start again") pure
    let sent = [ (TE.encodeUtf8 k, Just (TE.encodeUtf8 v)) | (k, v) <- Map.toList query ]
    granted <- exchange env.manager "Dropbox" (snd env.signInAt) [ (TE.encodeUtf8 k, TE.encodeUtf8 v) | (k, v) <- identity app ] redirect signIn sent
    case granted of
      Left why -> failWith "denied" (T.pack why)
      Right g  -> maybe (failWith "denied" "Dropbox gave no refresh token") (\r -> pure (object [ "credential" .= object [ "refresh_token" .= r ] ])) g.refresh
  "stat" -> within \t -> do
    path <- param "path"
    info path <$> (at t path >>= stat t.dropbox)
  "list" -> within \t -> do
    path <- param "path"
    there <- at t path
    Aeson.toJSON . map (\e -> info (child path e.name) e) <$> keptOr t.listings (T.toLower there) (list t.dropbox there)
  "read" -> within \t -> do
    path   <- param "path"
    offset <- fromMaybe 0 <$> optional "offset"
    len    <- optional "length"
    there  <- at t path
    download t.dropbox there offset len c.send
    pure Null
  "write" -> within \t -> do
    there <- param "path" >>= inside t
    upload t.dropbox there True c.receive `finally` forget t [there]
    pure Null
  "newFile" -> within \t -> do
    path  <- param "path"
    there <- inside t path
    upload t.dropbox there False (pure Nothing) `finally` forget t [there]
    info path <$> stat t.dropbox there
  "newFolder" -> within \t -> do
    path  <- param "path"
    there <- inside t path
    makeFolder t.dropbox there `finally` forget t [there]
    info path <$> stat t.dropbox there
  "move" -> within \t -> do
    moves <- param "moves" :: IO [(Text, Text)]
    forM_ moves \(from, to) -> do
      here  <- inside t from
      there <- inside t to
      unless (here == there) (move t.dropbox here there `finally` forget t [here, there])
    pure Null
  "rename" -> within \t -> do
    path <- param "path"
    name <- param "name"
    when (T.null name || T.any (== '/') name || name `elem` [".", ".."]) (failWith "invalid_path" "not a name")
    here  <- inside t path
    there <- inside t (T.dropWhileEnd (/= '/') (T.dropWhileEnd (== '/') path) <> name)
    unless (here == there) (move t.dropbox here there `finally` forget t [here, there])
    pure Null
  "delete" -> within \t -> do
    there <- param "path" >>= inside t
    remove t.dropbox there `finally` forget t [there]
    pure Null
  "usage" -> within \t -> do
    (used, total) <- usage t.dropbox
    pure (object ([ "used" .= used ] <> [ "total" .= n | Just n <- [total] ]))
  "changes/since" -> within \t -> optional "cursor" >>= \case
    Nothing -> pure (answer 0 [])
    Just (cursor :: Text) -> do
      folders <- atomically (stateTVar t.told (, Set.empty))
      pure (answer (maybe 0 (+ 1) (readMaybe (T.unpack cursor))) (Set.toList folders))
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

    answer :: Int -> [Text] -> Value
    answer n found = object [ "cursor" .= T.pack (show n), "changes" .= [ object [ "path" .= p ] | p <- found ] ]


------------------------------------------------------------
-- Paths

-- | Where a target's path is in the Dropbox: under the target's folder,
-- with no "/" at its end (the top of a Dropbox is "").
at :: Target -> Text -> IO Text
at t path = do
  let names = filter (\n -> not (T.null n) && n /= ".") (T.splitOn "/" path)
  when (".." `elem` names) (failWith "invalid_path" "a path may not climb with ..")
  pure (t.folder <> T.concat (map ("/" <>) names))

-- | `at`, for what's in the target: not the target itself.
inside :: Target -> Text -> IO Text
inside t path = do
  there <- at t path
  when (there == t.folder) (failWith "denied" "that's the whole folder")
  pure there

child :: Text -> Text -> Text
child dir name = case T.dropWhileEnd (== '/') dir of
  ""   -> "/" <> name
  dir' -> dir' <> "/" <> name

-- | The folder something is in, as listings are kept: in small letters.
parentOf :: Text -> Text
parentOf = T.toLower . T.dropEnd 1 . T.dropWhileEnd (/= '/')

-- | Forget what's kept of the folders these are in, after changing them.
forget :: Target -> [Text] -> IO ()
forget t paths = atomically (Kept.forget t.listings (map parentOf paths))


info :: Text -> Entry -> Value
info path e = object $
  [ "path" .= (if T.null path then "/" else path)
  , "type" .= (if e.folder then "dir" else "file" :: Text)
  , "mime" .= (if e.folder then "inode/directory" else TE.decodeUtf8Lenient (defaultMimeLookup path))
  , "link" .= ("none" :: Text)
  ]
  <> [ "size"  .= s | Just s <- [e.size] ]
  <> [ "mtime" .= m | Just m <- [e.modified] ]


------------------------------------------------------------
-- Changes

-- | Wait on Dropbox for as long as the target is open: when it says
-- something changed, what did is asked for; the folders those are in are no
-- longer what's kept of them, and noodleOS is nudged. If Dropbox can't be
-- asked, that's said (in the plugin's log) and tried again in a while.
watch :: Manager -> Host -> Text -> Dropbox -> Text -> Kept Text [Entry] -> TVar (Set Text) -> Text -> IO ()
watch manager host tid dropbox folder listings told = go
  where
    go cursor = trySync (longpoll manager dropbox cursor) >>= \case
      Left e -> do
        hPutStrLn stderr ("Dropbox can't be asked what changes (trying again in a minute): " <> take 300 (show e))
        threadDelay (60 * 1000000) >> go cursor
      Right (changed, wait) -> do
        next <- if not changed then pure cursor else do
          (changes, next) <- changesSince dropbox cursor
          -- "/Photos/2026/a.jpg" changed: the folder "/2026" of a target that is "/photos" isn't what it was.
          let parents = Set.fromList [ T.dropEnd 1 (T.dropWhileEnd (/= '/') path) | Change path <- changes ]
              inTarget = [ if T.null p then "/" else p | parent <- Set.toList parents
                         , T.toLower folder `T.isPrefixOf` T.toLower parent, let p = T.drop (T.length folder) parent, T.null p || "/" `T.isPrefixOf` p ]
          unless (null inTarget) do
            atomically (Kept.forget listings (map T.toLower (Set.toList parents)) >> modifyTVar' told (Set.union (Set.fromList inTarget)))
            host.changed tid
          pure next
        threadDelay (wait * 1000000)
        go next


------------------------------------------------------------
-- Signing in

-- | The app noodleOS signs in as, from a target's settings.
data App = App
  { key    :: Text
  , secret :: Maybe Text
  , folder :: Text
  }

appOf :: Value -> IO App
appOf cfg = do
  (key, secretEnv, folder) <- either (\e -> failWith "invalid_path" ("bad settings: " <> T.pack e)) pure (parseEither settings cfg)
  secret <- traverse (\variable -> lookupEnv (T.unpack variable) >>= maybe (failWith "invalid_path" ("the app's secret isn't set: " <> variable <> " (and is it among the plugin's `env`?)")) (pure . T.pack)) secretEnv
  -- "Photos/2026/" is "/Photos/2026"; all of it is "".
  let parts = filter (not . T.null) (T.splitOn "/" (fromMaybe "" folder))
  when (".." `elem` parts) (failWith "invalid_path" "folder: not a folder of the Dropbox")
  pure App { key, secret, folder = T.concat (map ("/" <>) parts) }
  where
    settings :: Value -> Parser (Text, Maybe Text, Maybe Text)
    settings = withObject "settings" \o -> (,,) <$> (T.strip <$> o .: "app_key") <*> given o "app_secret_env" <*> given o "folder"
    -- An empty field is a field not given: Settings sends every field.
    given o k = (>>= \s -> if T.null (T.strip s) then Nothing else Just (T.strip s)) <$> o .:? k

-- | Who's asking, as Dropbox's token endpoint wants it.
identity :: App -> [(Text, Text)]
identity app = ("client_id", app.key) : [ ("client_secret", s) | Just s <- [app.secret] ]


openTarget :: Env -> Host -> Value -> IO Value
openTarget env host params = do
  (tid, cfg, signedIn) <- either (\e -> failWith "invalid_path" ("bad request: " <> T.pack e)) pure
    (parseEither (withObject "params" \o -> (,,) <$> o .: "target" <*> o .: "config" <*> (o .:? "credential" >>= traverse (withObject "credential" (.: "refresh_token")))) params)
  app <- appOf cfg
  refresh <- maybe (failWith "sign_in" "Sign in to Dropbox to use these files") pure signedIn
  tokens <- newTokens (grant env.manager "Dropbox" (T.pack (snd env.signInAt)) ([ ("grant_type", "refresh_token"), ("refresh_token", refresh) ] <> identity app))
  -- Look now: a sign-in that's no longer good is said here, and can be made again.
  _ <- accessToken tokens `catch` \(e :: PluginError) ->
    if e.kind == "denied" then failWith "sign_in" ("Sign in to Dropbox again: " <> e.message) else throwIO e
  let api base = Api { service = "Dropbox", refusal, manager = env.manager, base, token = accessToken tokens, forget = forgetToken tokens, slots = env.slots, patience = 30 }
      dropbox = Dropbox { names = api env.names, contents = api env.contents, notify = env.notify, chunkSize = env.chunkSize }
  top <- stat dropbox app.folder
  unless top.folder (failWith "invalid_path" (app.folder <> " isn't a folder"))
  whose    <- account dropbox
  listings <- newKept env.cacheFor
  told     <- newTVarIO Set.empty
  cursor   <- cursorNow dropbox app.folder
  watcher  <- forkIO (watch env.manager host tid dropbox app.folder listings told cursor)
  old <- atomically (stateTVar env.targets (\m -> (Map.lookup tid m, Map.insert tid Target { dropbox, folder = app.folder, listings, told, watcher } m)))
  forM_ old \t -> killThread t.watcher
  pure (object [ "name" .= (if T.null app.folder then "Dropbox" else T.takeWhileEnd (/= '/') app.folder), "location" .= ("dropbox://" <> whose <> app.folder) ])
