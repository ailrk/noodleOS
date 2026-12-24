{-# LANGUAGE TemplateHaskell #-}
-- | A plugin store: a folder of plugins, served for noodleOS's Plugin Store
-- tool (and for anyone's browser).
--
-- The store is the folder. Each plugin is a folder in it, named by the
-- plugin's id, with a `plugin.json` that says what it is and the files it
-- names:
--
-- > world-clock/
-- >   plugin.json     { "name": "World Clock", "kind": "js", "entry": "world-clock.js", … }
-- >   world-clock.js
-- >   README.md       (optional: shown on the plugin's page)
--
-- A JavaScript plugin (`"kind": "js"`) is one file, its `entry`: what a
-- noodleOS installs. A backend plugin (`"kind": "backend"`) is a program a
-- noodleOS's owner sets up: its `source` (an archive), and whatever
-- `binaries` there are, by platform ("x86_64-linux": "bin/…"). Only one of
-- the two need be there.
--
-- Nothing is kept but the folder: it's read when asked about, so a plugin
-- put in it is in the store. Everything is for reading, by anyone, from any
-- site (a noodleOS page asks from its own address).
--
--   GET /                     the store's page (data/store.html)
--   GET /api/store            what the store is, and its plugins in short
--   GET /api/plugins/:id      one plugin in full: its files (size, SHA-256), its README
--   GET /files/:id/…          a file of a plugin's
module NoodleOS.Store
  ( Store(..)
  , app
  ) where

import Control.Exception (SomeException, try)
import Control.Monad (filterM, forM)
import Crypto.Hash.SHA256 qualified as SHA256
import Data.Aeson (FromJSON(..), Value, object, withObject, (.!=), (.:), (.:?), (.=))
import Data.Aeson qualified as Aeson
import Data.Aeson.Key qualified as Key
import Data.Aeson.KeyMap qualified as KeyMap
import Data.ByteString (ByteString)
import Data.ByteString qualified as BS
import Data.ByteString.Lazy qualified as LBS
import Data.Char (isAsciiLower, isDigit)
import Data.FileEmbed (embedFile, makeRelativeToProject)
import Data.List (sort)
import Data.Maybe (catMaybes)
import Data.Text (Text)
import Data.Text qualified as T
import Data.Text.Encoding qualified as TE
import Network.HTTP.Types (Status, hContentType, methodGet, methodHead, status200, status404, status405)
import Network.Mime (defaultMimeLookup)
import Network.Wai (Application, Response, pathInfo, requestMethod, responseFile, responseLBS)
import Numeric (showHex)
import System.Directory (doesDirectoryExist, doesFileExist, getFileSize, listDirectory)
import System.FilePath ((</>))


-- | A store: the folder its plugins are in, and what it says of itself.
data Store = Store
  { dir   :: FilePath
  , name  :: Text
  , about :: Text
  }


-- | What a plugin's `plugin.json` says.
data Plugin = Plugin
  { name        :: Text
  , summary     :: Text
  , description :: Text
  , version     :: Text
  , author      :: Text
  , license     :: Text
  , homepage    :: Maybe Text
  , kind        :: Text              -- ^ "js" or "backend"
  , tags        :: [Text]
  , icon        :: Maybe Text        -- ^ a boxicons class, or a picture among its files
  , entry       :: Maybe Text        -- ^ js: the plugin's file
  , source      :: Maybe Text        -- ^ backend: its source, an archive
  , binaries    :: [(Text, Text)]    -- ^ backend: platform → file
  , setup       :: Maybe Text        -- ^ backend: what goes in a noodleOS's config to use it
  }

instance FromJSON Plugin where
  parseJSON = withObject "plugin" \o -> do
    kind <- o .: "kind"
    if kind `notElem` ["js", "backend" :: Text] then fail "kind must be \"js\" or \"backend\"" else pure ()
    Plugin <$> o .: "name" <*> o .:? "summary" .!= "" <*> o .:? "description" .!= "" <*> o .:? "version" .!= ""
           <*> o .:? "author" .!= "" <*> o .:? "license" .!= "" <*> o .:? "homepage" <*> pure kind <*> o .:? "tags" .!= []
           <*> o .:? "icon" <*> o .:? "entry" <*> o .:? "source"
           <*> (maybe [] (\m -> [ (Key.toText k, v) | (k, Aeson.String v) <- KeyMap.toList m ]) <$> o .:? "binaries")
           <*> o .:? "setup"


-- | A plugin's id is its folder's name: lower-case letters, digits, and - . _ inside it.
isId :: Text -> Bool
isId t = case T.uncons t of
  Just (c, rest) -> (isAsciiLower c || isDigit c) && T.all (\x -> isAsciiLower x || isDigit x || x `elem` ("-._" :: String)) rest && not (".." `T.isInfixOf` t)
  Nothing        -> False


-- | A path inside a plugin's folder, as its segments: none of them a way out.
insidePath :: [Text] -> Maybe FilePath
insidePath segments
  | null segments || any bad segments = Nothing
  | otherwise                         = Just (T.unpack (T.intercalate "/" segments))
  where bad s = T.null s || s == "." || s == ".." || T.any (`elem` ("/\\\0" :: String)) s


-- | The plugins in the store that can be read, by id.
plugins :: Store -> IO [(Text, Plugin)]
plugins store = do
  names <- either (\(_ :: SomeException) -> []) id <$> try (listDirectory store.dir)
  dirs  <- filterM (\n -> doesDirectoryExist (store.dir </> n)) (sort names)
  catMaybes <$> forM [ T.pack d | d <- dirs, isId (T.pack d) ] \pid ->
    fmap (pid,) <$> pluginOf store pid


pluginOf :: Store -> Text -> IO (Maybe Plugin)
pluginOf store pid
  | not (isId pid) = pure Nothing
  | otherwise = do
      read' <- try (BS.readFile (store.dir </> T.unpack pid </> "plugin.json"))
      pure case read' of
        Left (_ :: SomeException) -> Nothing
        Right bytes               -> Aeson.decodeStrict bytes


-- | A plugin in short: what a list of them shows.
brief :: Text -> Plugin -> Value
brief pid p = object
  [ "id" .= pid, "name" .= p.name, "summary" .= p.summary, "version" .= p.version, "author" .= p.author
  , "kind" .= p.kind, "tags" .= p.tags, "icon" .= p.icon ]


-- | A plugin in full: with the files it names (those that are there) and its README.
full :: Store -> Text -> Plugin -> IO Value
full store pid p = do
  let named = [ ("entry", f) | Just f <- [p.entry] ] <> [ ("source", f) | Just f <- [p.source] ] <> [ ("binary:" <> platform, f) | (platform, f) <- p.binaries ]
  files <- fmap catMaybes $ forM named \(role, file) -> case insidePath (T.splitOn "/" file) of
    Nothing   -> pure Nothing
    Just path -> do
      let at = store.dir </> T.unpack pid </> path
      there <- doesFileExist at
      if not there then pure Nothing else do
        size <- getFileSize at
        -- Read a piece at a time: a program for a platform can be large.
        sum' <- SHA256.hashlazy <$> LBS.readFile at
        pure (Just (object [ "role" .= (role :: Text), "path" .= file, "size" .= size, "sha256" .= hex sum'
                           -- (From wherever the store is: it may be served under a folder of a site.)
                           , "url" .= ("files/" <> pid <> "/" <> file) ]))
  readme <- either (\(_ :: SomeException) -> Nothing) (Just . TE.decodeUtf8Lenient) <$> try (BS.readFile (store.dir </> T.unpack pid </> "README.md"))
  pure $ object
    [ "id" .= pid, "name" .= p.name, "summary" .= p.summary, "description" .= p.description, "version" .= p.version
    , "author" .= p.author, "license" .= p.license, "homepage" .= p.homepage, "kind" .= p.kind, "tags" .= p.tags
    , "icon" .= p.icon, "setup" .= p.setup, "files" .= files, "readme" .= readme ]
  where
    hex = T.pack . concatMap (\b -> let h = showHex b "" in if length h == 1 then '0' : h else h) . BS.unpack


-- | The store, as a web application.
app :: Store -> Application
app store req respond
  | requestMethod req `notElem` [methodGet, methodHead] = respond (plain status405 "Only for reading.")
  | otherwise = case pathInfo req of
      []                    -> respond (responseLBS status200 (open <> [(hContentType, "text/html; charset=utf-8")]) (LBS.fromStrict page))
      ["api", "store"]      -> do
        all' <- plugins store
        respond (json status200 (object [ "name" .= store.name, "about" .= store.about, "plugins" .= [ brief pid p | (pid, p) <- all' ] ]))
      ["api", "plugins", pid] -> pluginOf store pid >>= \case
        Nothing -> respond (plain status404 "No such plugin.")
        Just p  -> full store pid p >>= respond . json status200
      ("files" : pid : rest) | isId pid, Just path <- insidePath rest -> do
        let at = store.dir </> T.unpack pid </> path
        there <- doesFileExist at
        respond if there
          then responseFile status200 (open <> [ (hContentType, defaultMimeLookup (T.pack path)), ("X-Content-Type-Options", "nosniff") ]) at Nothing
          else plain status404 "No such file."
      _                     -> respond (plain status404 "Nothing here.")
  where
    -- For reading from any site: a noodleOS's page asks from its own address.
    open = [ ("Access-Control-Allow-Origin", "*"), ("Cache-Control", "no-cache") ]
    json :: Status -> Value -> Response
    json status v = responseLBS status (open <> [(hContentType, "application/json")]) (Aeson.encode v)
    plain status msg = responseLBS status (open <> [(hContentType, "text/plain; charset=utf-8")]) msg


-- | The store's own page: for a browser, and (narrow, in a frame) for noodleOS's Plugin Store tool.
page :: ByteString
page = $(makeRelativeToProject "data/store.html" >>= embedFile)
