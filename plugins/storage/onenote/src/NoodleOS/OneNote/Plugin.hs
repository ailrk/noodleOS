-- | OneNote for noodleOS, as a backend plugin: a target is a person's
-- notebooks (NoodleOS.OneNote.Notes says how they're shown as files).
--
-- Who that is comes from signing in to Microsoft from noodleOS, as an app
-- registered for it (`client_id`). What the sign-in made is a refresh token
-- noodleOS keeps; Microsoft replaces it each time it's used, and noodleOS is
-- told of the new one (`Host.renewed`).
--
-- What OneNote's API can't do isn't done here either: notebooks and sections
-- can be made, but not renamed, moved or deleted.
module NoodleOS.OneNote.Plugin
  ( Env(..)
  , newEnv
  , plugin
  ) where

import Control.Concurrent (QSem, newQSem)
import Control.Concurrent.STM
import Control.Exception (catch, throwIO)
import Control.Monad (forM_, unless, when)
import Data.Aeson (FromJSON, Value(..), object, withObject, (.:), (.:?), (.=))
import Data.Aeson qualified as Aeson
import Data.Aeson.Key qualified as Key
import Data.Aeson.Types (Parser, parseEither)
import Data.ByteString (ByteString)
import Data.ByteString qualified as BS
import Data.ByteString.Lazy qualified as LBS
import Data.List (find)
import Data.Map.Strict (Map)
import Data.Map.Strict qualified as Map
import Data.Maybe (fromMaybe)
import Data.Text (Text)
import Data.Text qualified as T
import Data.Text.Encoding qualified as TE
import Data.Time.Clock (NominalDiffTime)
import Network.HTTP.Client (Manager)
import NoodleOS.OAuth.Http (Api(..), apiError)
import NoodleOS.OAuth.SignIn (SignIn, authorizeUrl, exchange, newSignIn)
import NoodleOS.OAuth.Tokens (Granted(..), accessToken, forgetToken, grant, newTokens)
import NoodleOS.OneNote.Notes
import NoodleOS.Sidecar.Kept (Kept, forget, keptOr, newKept)
import NoodleOS.Sidecar.Plugin (Call(..), Host(..), Plugin(..), PluginError(..), failWith)
import NoodleOS.Sidecar.Protocol (protocolVersion)
import System.Environment (lookupEnv)


data Env = Env
  { manager  :: Manager
  , graph    :: String          -- ^ Microsoft Graph (tests have their own)
  , signInAt :: String          -- ^ where Microsoft signs people in: a tenant's "/oauth2/v2.0/authorize" and "/token" are under it
  , slots    :: QSem            -- ^ calls to Graph at once, for every target
  , cacheFor :: NominalDiffTime
  , targets  :: TVar (Map Text Target)
  , signIns  :: TVar (Map Text (SignIn, ByteString))    -- ^ sign-ins under way, by target, each with where Microsoft sends the browser back
  }

data Target = Target
  { api      :: Api
  , listings :: Kept Node [Entry]     -- ^ by folder, for `cacheFor`
  }


newEnv :: Manager -> IO Env
newEnv manager = do
  slots   <- newQSem 4      -- (OneNote turns away an app that asks much at once.)
  targets <- newTVarIO Map.empty
  signIns <- newTVarIO Map.empty
  pure Env { manager, graph = "https://graph.microsoft.com/v1.0", signInAt = "https://login.microsoftonline.com", slots, cacheFor = 20, targets, signIns }


manifest :: Value
manifest = object
  [ "protocol" .= protocolVersion
  , "label"    .= ("OneNote" :: Text)
  , "icon"     .= ("bxs-notepad" :: Text)
  , "fields"   .=
      [ field "client_id"         "Application (client) ID" "of an app registered in Microsoft Entra, allowed Notes.ReadWrite" True
      , field "tenant"            "Tenant"                  "common, consumers, organizations, or a tenant's id (default: common)" False
      , field "client_secret_env" "Client secret variable"  "the environment variable with the app's client secret, if it has one" False
      ]
  , "supports" .= object [ "folders" .= True, "symlinks" .= False, "usage" .= False, "zip" .= False, "concurrent" .= True, "signIn" .= True, "changes" .= False ]
  ]
  where
    field :: Text -> Text -> Text -> Bool -> Value
    field key label placeholder required = object [ "key" .= key, "label" .= label, "placeholder" .= placeholder, "required" .= required ]


plugin :: Env -> Host -> Plugin
plugin env host = Plugin { manifest, concurrency = 8, handle = handle env host }


-- | What's asked of Microsoft: the notebooks, and a refresh token.
scope :: Text
scope = "Notes.ReadWrite offline_access"


handle :: Env -> Host -> Call -> IO Value
handle env host c = case c.method of
  "target/open"  -> openTarget env host c.params
  "target/close" -> do
    tid <- param "target"
    atomically (modifyTVar' env.targets (Map.delete tid))
    pure Null
  -- Signing in from noodleOS: where to send the browser, and then what
  -- Microsoft sent back, for the credential.
  "auth/begin" -> do
    tid      <- param "target"
    redirect <- TE.encodeUtf8 <$> param "redirect"
    app      <- param "config" >>= appOf
    signIn   <- newSignIn
    atomically (modifyTVar' env.signIns (Map.insert tid (signIn, redirect)))
    let url = authorizeUrl (endpoint env app "authorize") (TE.encodeUtf8 app.clientId) redirect signIn
                [ ("scope", TE.encodeUtf8 scope), ("response_mode", "query") ]
    pure (object [ "url" .= TE.decodeUtf8 url ])
  "auth/finish" -> do
    tid   <- param "target"
    app   <- param "config" >>= appOf
    query <- param "query" :: IO (Map Text Text)
    (signIn, redirect) <- atomically (stateTVar env.signIns (\m -> (Map.lookup tid m, Map.delete tid m)))
      >>= maybe (failWith "denied" "no sign-in was under way for this target: start again") pure
    let sent = [ (TE.encodeUtf8 k, Just (TE.encodeUtf8 v)) | (k, v) <- Map.toList query ]
    granted <- exchange env.manager "Microsoft" (endpoint env app "token") [ (TE.encodeUtf8 k, TE.encodeUtf8 v) | (k, v) <- identity app ] redirect signIn sent
    case granted of
      Left why -> failWith "denied" (T.pack why)
      Right g  -> maybe (failWith "denied" "Microsoft gave no refresh token: the app must be allowed offline_access") (pure . credentialOf) g.refresh
  "stat" -> within \t -> do
    path <- param "path"
    info path . (.entry) <$> (splitPath path >>= resolveOr "no such file" t)
  "list" -> within \t -> do
    path <- param "path"
    l <- splitPath path >>= resolveOr "no such folder" t
    Aeson.toJSON . map (\e -> info (child path e.name) e) <$> listing t l.entry.node
  "read" -> within \t -> do
    path   <- param "path"
    offset <- fromMaybe 0 <$> optional "offset"
    len    <- optional "length" :: IO (Maybe Integer)
    l <- splitPath path >>= resolveOr "no such file" t
    page <- pageOf l.entry
    -- (Graph gives a page whole: a range is cut from it here.)
    html <- pageHtml t.api page
    forM_ (LBS.toChunks (maybe id (LBS.take . fromIntegral) len (LBS.drop (fromIntegral (offset :: Integer)) html))) c.send
    pure Null
  -- A page written anew takes the place of the one that had its name.
  "write" -> within \t -> do
    (section, title, existing) <- param "path" >>= splitPath >>= pageAt t
    html <- gather c.receive
    _ <- newPage t.api section title html
    forM_ existing \e -> pageOf e >>= deletePage t.api
    Null <$ forgetListings t [Section section]
  "newFile" -> within \t -> do
    path <- param "path"
    (section, title, existing) <- splitPath path >>= pageAt t
    forM_ existing \_ -> failWith "exists" "a page with that name already exists"
    _ <- newPage t.api section title (TE.encodeUtf8 ("<!DOCTYPE html><html><head><title>" <> escaped title <> "</title></head><body></body></html>"))
    forgetListings t [Section section]
    shown t path
  "newFolder" -> within \t -> do
    path <- param "path"
    (parent, name) <- splitPath path >>= inFolder t
    taken t parent name
    case parent of
      Root      -> newNotebook t.api name
      Section _ -> failWith "unsupported" "a section holds pages, not folders"
      _         -> newSection t.api parent name
    forgetListings t [parent]
    shown t path
  "rename" -> within \t -> do
    name <- param "name"
    l <- param "path" >>= splitPath >>= resolveOr "no such file" t
    page <- pageOf l.entry
    title <- maybe (failWith "invalid_path" "a page's name ends in .html") pure (pageTitle name)
    unless (name == l.entry.name) do
      taken t l.parent name
      retitle t.api page title
      forgetListings t [l.parent]
    pure Null
  "move" -> within \t -> do
    moves <- param "moves" :: IO [(Text, Text)]
    forM_ moves \(from, to) -> do
      l <- splitPath from >>= resolveOr "no such file" t
      page <- pageOf l.entry
      (section, title, existing) <- splitPath to >>= pageAt t
      forM_ existing \e -> unless (e.node == l.entry.node) (failWith "exists" "a page with that name is already there")
      if Section section == l.parent
        then retitle t.api page title
        else do
          copy <- copyPage t.api page section
          when (pageTitle l.entry.name /= Just title) (retitle t.api copy title)
          deletePage t.api page
      forgetListings t [l.parent, Section section]
    pure Null
  "delete" -> within \t -> do
    l <- param "path" >>= splitPath >>= resolveOr "no such file" t
    page <- pageOf l.entry
    deletePage t.api page
    Null <$ forgetListings t [l.parent]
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

    shown t path = info path . (.entry) <$> (splitPath path >>= resolveOr "OneNote doesn't show what it made" t)

    taken t folder name = do
      there <- any (\e -> e.name == name) <$> listing t folder
      when there (failWith "exists" (name <> " already exists"))

    -- A page's bytes, all of them: OneNote takes a page in one piece.
    gather next = go [] (0 :: Int)
      where
        go acc n = next >>= \case
          Nothing -> pure (BS.concat (reverse acc))
          Just b | n + BS.length b > 64 * 1024 * 1024 -> failWith "unsupported" "that's too big for a OneNote page"
                 | otherwise -> go (b : acc) (n + BS.length b)


------------------------------------------------------------
-- Paths

-- | An entry at a path, and the folder it's in (the top is in itself).
data Located = Located { entry :: Entry, parent :: Node }


listing :: Target -> Node -> IO [Entry]
listing t folder = keptOr t.listings folder (children t.api folder)

forgetListings :: Target -> [Node] -> IO ()
forgetListings t = atomically . forget t.listings


-- | What's at a path, walking the listings from the top.
resolveOr :: Text -> Target -> [Text] -> IO Located
resolveOr what t names = go Located { entry = Entry { name = "", node = Root, modified = Nothing, created = Nothing }, parent = Root } names
  where
    missing = failWith "not_found" (what <> ": /" <> T.intercalate "/" names)
    go l [] = pure l
    go l (n : rest)
      | not (isFolder l.entry.node) = missing
      | otherwise = find (\e -> e.name == n) <$> listing t l.entry.node >>= maybe missing (\e -> go Located { entry = e, parent = l.entry.node } rest)


-- | The folder a new path goes in, and its name.
inFolder :: Target -> [Text] -> IO (Node, Text)
inFolder t names = case reverse names of
  [] -> failWith "invalid_path" "that's all of OneNote"
  (name : up) -> do
    when (T.null name || T.any (\ch -> ch == '/' || ch == '\0') name) (failWith "invalid_path" ("not a name: " <> name))
    l <- resolveOr "no such folder" t (reverse up)
    unless (isFolder l.entry.node) (failWith "invalid_path" "not in a folder")
    pure (l.entry.node, name)


-- | Where a page of this path goes: its section, its title, and the page
-- that has the name now. Only pages are files here, and only sections hold them.
pageAt :: Target -> [Text] -> IO (Text, Text, Maybe Entry)
pageAt t names = do
  (folder, name) <- inFolder t names
  section <- case folder of
    Section s -> pure s
    _         -> failWith "unsupported" "pages go in a section: OneNote keeps nothing else here"
  title <- maybe (failWith "unsupported" "OneNote keeps pages, as HTML: name it something.html") pure (pageTitle name)
  existing <- find (\e -> e.name == name) <$> listing t folder
  forM_ existing \e -> when (isFolder e.node) (failWith "exists" (name <> " is a folder"))
  pure (section, title, existing)


-- | The page an entry is. What OneNote's API can't change isn't one.
pageOf :: Entry -> IO Text
pageOf e = case e.node of
  Page p -> pure p
  _      -> failWith "unsupported" "notebooks and sections can only be renamed, moved or deleted in OneNote itself"


-- | "/a/b", as names; ".." is refused.
splitPath :: Text -> IO [Text]
splitPath p = do
  let parts = filter (\s -> not (T.null s) && s /= ".") (T.splitOn "/" p)
  if ".." `elem` parts then failWith "invalid_path" "a path may not climb with .." else pure parts


child :: Text -> Text -> Text
child dir name = case T.dropWhileEnd (== '/') dir of
  ""   -> "/" <> name
  dir' -> dir' <> "/" <> name


info :: Text -> Entry -> Value
info path e = object $
  [ "path" .= (if T.null path then "/" else path)
  , "type" .= (if isFolder e.node then "dir" else "file" :: Text)
  , "mime" .= (if isFolder e.node then "inode/directory" else "text/html" :: Text)
  , "link" .= ("none" :: Text)
  ]
  <> [ "mtime" .= m | Just m <- [e.modified] ]


escaped :: Text -> Text
escaped = T.concatMap \case
  '&' -> "&amp;"
  '<' -> "&lt;"
  '>' -> "&gt;"
  ch  -> T.singleton ch


------------------------------------------------------------
-- Signing in

-- | The app noodleOS signs in as, from a target's settings.
data App = App
  { clientId :: Text
  , tenant   :: Text
  , secret   :: Maybe Text     -- ^ its client secret, if it's registered with one
  }

appOf :: Value -> IO App
appOf cfg = do
  (clientId, tenant, secretEnv) <- either (\e -> failWith "invalid_path" ("bad settings: " <> T.pack e)) pure (parseEither settings cfg)
  secret <- traverse (\variable -> lookupEnv (T.unpack variable) >>= maybe (failWith "invalid_path" ("the client secret isn't set: " <> variable <> " (and is it among the plugin's `env`?)")) (pure . T.pack)) secretEnv
  pure App { clientId, tenant = fromMaybe "common" tenant, secret }
  where
    settings :: Value -> Parser (Text, Maybe Text, Maybe Text)
    settings = withObject "settings" \o -> (,,) <$> (T.strip <$> o .: "client_id") <*> given o "tenant" <*> given o "client_secret_env"
    -- An empty field is a field not given: Settings sends every field.
    given o k = (>>= \s -> if T.null (T.strip s) then Nothing else Just (T.strip s)) <$> o .:? k


-- | Who's asking, as Microsoft's token endpoint wants it.
identity :: App -> [(Text, Text)]
identity app = ("client_id", app.clientId) : [ ("client_secret", s) | Just s <- [app.secret] ]

endpoint :: Env -> App -> String -> String
endpoint env app what = env.signInAt <> "/" <> T.unpack app.tenant <> "/oauth2/v2.0/" <> what

credentialOf :: Text -> Value
credentialOf refresh = object [ "credential" .= object [ "refresh_token" .= refresh ] ]


openTarget :: Env -> Host -> Value -> IO Value
openTarget env host params = do
  (tid, cfg, signedIn) <- either (\e -> failWith "invalid_path" ("bad request: " <> T.pack e)) pure
    (parseEither (withObject "params" \o -> (,,) <$> o .: "target" <*> o .: "config" <*> (o .:? "credential" >>= traverse (withObject "credential" (.: "refresh_token")))) params)
  app <- appOf cfg
  refresh <- maybe (failWith "sign_in" "Sign in to Microsoft to use these notebooks") newTVarIO signedIn
  -- Microsoft gives a new refresh token with each access token: the new one
  -- is used from then on, and noodleOS is given it to keep.
  tokens <- newTokens do
    current <- readTVarIO refresh
    g <- grant env.manager "Microsoft" (T.pack (endpoint env app "token"))
           ([ ("grant_type", "refresh_token"), ("refresh_token", current), ("scope", scope) ] <> identity app)
    forM_ g.refresh \new -> when (new /= current) do
      atomically (writeTVar refresh new)
      host.renewed tid (object [ "refresh_token" .= new ])
    pure g
  -- Look now: a sign-in that's no longer good is said here, and can be made again.
  _ <- accessToken tokens `catch` \(e :: PluginError) ->
    if e.kind == "denied" then failWith "sign_in" ("Sign in to Microsoft again: " <> e.message) else throwIO e
  let api = Api { service = "OneNote", refusal = apiError "OneNote", manager = env.manager, base = env.graph, token = accessToken tokens, forget = forgetToken tokens, slots = env.slots, patience = 30 }
  listings <- newKept env.cacheFor
  let target = Target { api, listings }
  _ <- listing target Root
  atomically (modifyTVar' env.targets (Map.insert tid target))
  pure (object [ "name" .= ("OneNote" :: Text), "location" .= ("onenote://" <> app.tenant) ])
