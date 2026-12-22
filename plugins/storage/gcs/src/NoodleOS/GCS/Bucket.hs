-- | A Cloud Storage bucket as a tree of files. A bucket has no folders, only
-- names: a "/" in an object's name is taken as a folder separator, and a
-- folder is there while some name starts with it. An empty folder is an
-- empty object whose name ends in "/", as Google's own console makes them.
module NoodleOS.GCS.Bucket
  ( Bucket(..)
  , Entry(..)
  , reach
  , stat
  , list
  , readBytes
  , write
  , makeFolder
  , move
  , remove
  , used
  , foldersAbove
  ) where

import Control.Concurrent.Async (forConcurrently_)
import Control.Exception (catch, throwIO)
import Control.Monad (unless, void, when)
import Data.Aeson (FromJSON(..), Value, object, withObject, (.:), (.:?), (.=))
import Data.ByteString (ByteString)
import Data.ByteString qualified as BS
import Data.ByteString.Char8 qualified as BC
import Data.Maybe (fromMaybe)
import Data.Text (Text)
import Data.Text qualified as T
import Data.Text.Encoding qualified as TE
import Data.Time.Clock (UTCTime)
import Network.HTTP.Client (brRead, responseBody)
import Network.HTTP.Types (urlEncode)
import Network.Mime (defaultMimeLookup)
import NoodleOS.OAuth.Http
import NoodleOS.OAuth.Resumable qualified as Resumable
import NoodleOS.Sidecar.Plugin (PluginError(..), failWith)
import Text.Read (readMaybe)


data Bucket = Bucket
  { api       :: Api
  , name      :: Text
  , chunkSize :: Int     -- ^ of an upload
  }


data Entry = Entry
  { path     :: Text
  , folder   :: Bool
  , size     :: Maybe Integer
  , modified :: Maybe UTCTime
  , mime     :: Text
  } deriving (Show, Eq)


-- | An object, as the API gives it.
data Item = Item { name :: Text, size :: Maybe Integer, updated :: Maybe UTCTime, contentType :: Maybe Text }

instance FromJSON Item where
  parseJSON = withObject "object" \o ->
    Item <$> o .: "name" <*> ((>>= readMaybe) <$> o .:? "size") <*> o .:? "updated" <*> o .:? "contentType"   -- (a size is a string, in Google's JSON)

data Page = Page { items :: [Item], prefixes :: [Text], next :: Maybe Text }

instance FromJSON Page where
  parseJSON = withObject "objects" \o ->
    Page <$> (fromMaybe [] <$> o .:? "items") <*> (fromMaybe [] <$> o .:? "prefixes") <*> o .:? "nextPageToken"

itemFields :: ByteString
itemFields = "name,size,updated,contentType"


------------------------------------------------------------
-- Operations

-- | Is the bucket there, and ours to use? Says why not.
reach :: Bucket -> IO ()
reach b = void (callJSON b.api "GET" (bucketPath b) [ ("fields", Just "name") ] NoBody :: IO Value)
  `catch` \(e :: PluginError) -> throwIO if e.kind == "not_found" then PluginError "invalid_path" "There's no bucket by that name" else e


-- | What's at a path; Nothing if no object is named that, or starts with that and "/".
stat :: Bucket -> Text -> IO (Maybe Entry)
stat b path
  | T.null (nameOf path) = pure (Just (folderAt "/"))
  | otherwise = found (callJSON b.api "GET" (objectPath b (nameOf path)) [ ("fields", Just itemFields) ] NoBody) >>= \case
      Just item -> pure (Just (fileOf item))
      Nothing   -> do
        page <- objects b [ ("prefix", prefixOf path), ("maxResults", "1"), ("fields", "items(name)") ] Nothing
        pure if null page.items then Nothing else Just (folderAt ("/" <> T.dropWhileEnd (== '/') (nameOf path)))


-- | What's directly in a folder. (Google answers a thousand names at a time.)
list :: Bucket -> Text -> IO [Entry]
list b dir = concat <$> paged \token -> do
  page <- objects b [ ("prefix", prefixOf dir), ("delimiter", "/"), ("fields", "nextPageToken,prefixes,items(" <> TE.decodeUtf8 itemFields <> ")") ] token
  pure ( [ fileOf item | item <- page.items, item.name /= prefixOf dir ]    -- the folder's own marker ("a/") isn't in it
         <> [ folderAt ("/" <> T.dropWhileEnd (== '/') p) | p <- page.prefixes ]
       , page.next )


-- | The bytes from an offset, up to a length, handed on as they come.
readBytes :: Bucket -> Text -> Integer -> Maybe Integer -> (ByteString -> IO ()) -> IO ()
readBytes b path offset len sink
  | len == Just 0 = pure ()
  | otherwise = callStream b.api "GET" (objectPath b (nameOf path)) [ ("alt", Just "media") ] NoBody range \resp ->
      let pump = brRead (responseBody resp) >>= \chunk -> unless (BS.null chunk) (sink chunk >> pump)
      in pump
  where
    range
      | offset == 0, Nothing <- len = []
      | otherwise = [ ("Range", BC.pack ("bytes=" <> show offset <> "-" <> maybe "" (\l -> show (offset + l - 1)) len)) ]


-- | A file's contents, from `next` (Nothing at the end), a chunk at a time.
write :: Bucket -> Text -> IO (Maybe ByteString) -> IO ()
write b path next = void $ Resumable.upload b.api b.chunkSize
  ( "POST", "/upload" <> bucketPath b <> "/o", [ ("uploadType", Just "resumable"), ("name", Just (TE.encodeUtf8 (nameOf path))), ("fields", Just "name") ]
  , JsonBody (object [ "contentType" .= mime ]), [ ("X-Upload-Content-Type", TE.encodeUtf8 mime) ] ) next
  where mime = TE.decodeUtf8Lenient (defaultMimeLookup (nameOf path))


-- | An empty folder: its marker, an empty object named "a/b/".
makeFolder :: Bucket -> Text -> IO ()
makeFolder b path = void $ call b.api "POST" ("/upload" <> bucketPath b <> "/o")
  [ ("uploadType", Just "media"), ("name", Just (TE.encodeUtf8 (prefixOf path))), ("fields", Just "name") ] (RawBody "application/x-directory" "")


-- | Move a file, or a folder with all that's in it. Google copies each
-- object on its side; then the old one is deleted.
move :: Bucket -> Text -> Text -> IO ()
move b from to = do
  isFile <- found (callJSON b.api "GET" (objectPath b (nameOf from)) [ ("fields", Just "name") ] NoBody :: IO Value)
  case isFile of
    Just _  -> one (nameOf from) (nameOf to)
    Nothing -> do
      names <- under b (prefixOf from)
      when (null names) (failWith "not_found" "no such file")
      when (prefixOf from `T.isPrefixOf` prefixOf to) (failWith "invalid_path" "a folder can't go into itself")
      forConcurrently_ names \n -> one n (prefixOf to <> T.drop (T.length (prefixOf from)) n)
  where
    one source dest = rewrite Nothing >> delete b source
      where
        -- A big object is copied a piece a call: asked again until it's done.
        rewrite token = do
          Rewrite { done, token = more } <- callJSON b.api "POST" (objectPath b source <> "/rewriteTo/b/" <> encoded b.name <> "/o/" <> encoded dest)
            ([ ("fields", Just "done,rewriteToken") ] <> [ ("rewriteToken", Just (TE.encodeUtf8 t)) | Just t <- [token] ]) NoBody
          unless done (rewrite more)

data Rewrite = Rewrite { done :: Bool, token :: Maybe Text }

instance FromJSON Rewrite where
  parseJSON = withObject "rewrite" \o -> Rewrite <$> o .: "done" <*> o .:? "rewriteToken"


-- | Delete a file, or a folder with all that's in it.
remove :: Bucket -> Text -> IO ()
remove b path = do
  gone <- found (delete b (nameOf path))
  names <- under b (prefixOf path)
  when (gone == Nothing && null names) (failWith "not_found" "no such file")
  forConcurrently_ names (delete b)


-- | The bytes in the bucket: every object's size (there's no other way to ask).
used :: Bucket -> IO Integer
used b = sum <$> paged \token -> do
  page <- objects b [ ("fields", "nextPageToken,items(size)") ] token
  pure (sum [ s | item <- page.items, Just s <- [item.size] ], page.next)


------------------------------------------------------------
-- Requests

delete :: Bucket -> Text -> IO ()
delete b name = void (call b.api "DELETE" (objectPath b name) [] NoBody)


-- | Every name that starts with a prefix (a folder's: its marker, and all under it).
under :: Bucket -> Text -> IO [Text]
under b prefix = concat <$> paged \token -> do
  page <- objects b [ ("prefix", prefix), ("fields", "nextPageToken,items(name)") ] token
  pure ([ item.name | item <- page.items ], page.next)


objects :: Bucket -> [(ByteString, Text)] -> Maybe Text -> IO Page
objects b query token = callJSON b.api "GET" (bucketPath b <> "/o")
  ([ (k, Just (TE.encodeUtf8 v)) | (k, v) <- query <> [ ("pageToken", t) | Just t <- [token] ] ]) NoBody


-- | Every page of an answer that comes in pages, each with the token for the next.
paged :: (Maybe Text -> IO (a, Maybe Text)) -> IO [a]
paged page = go Nothing
  where
    go token = page token >>= \case
      (a, Nothing) -> pure [a]
      (a, more)    -> (a :) <$> go more


-- | A call whose answer may be that there's no such thing: Nothing then.
found :: IO a -> IO (Maybe a)
found k = (Just <$> k) `catch` \(e :: PluginError) -> if e.kind == "not_found" then pure Nothing else throwIO e


bucketPath :: Bucket -> String
bucketPath b = "/storage/v1/b/" <> encoded b.name

objectPath :: Bucket -> Text -> String
objectPath b name = bucketPath b <> "/o/" <> encoded name

-- | A name as one part of an address: its "/" encoded too.
encoded :: Text -> String
encoded = BC.unpack . urlEncode False . TE.encodeUtf8


------------------------------------------------------------
-- Paths

-- | "/a/b" is the object "a/b".
nameOf :: Text -> Text
nameOf = T.dropWhile (== '/')

-- | What the names in a folder start with: "/a/b" is "a/b/", the top is "".
prefixOf :: Text -> Text
prefixOf path = case T.dropWhileEnd (== '/') (nameOf path) of
  "" -> ""
  p  -> p <> "/"

folderAt :: Text -> Entry
folderAt path = Entry { path, folder = True, size = Nothing, modified = Nothing, mime = "inode/directory" }

fileOf :: Item -> Entry
fileOf item = Entry
  { path = "/" <> item.name, folder = False, size = item.size, modified = item.updated
  , mime = fromMaybe (TE.decodeUtf8Lenient (defaultMimeLookup item.name)) item.contentType }


-- | The folders a name is in, from its own up: "a/b/c.txt" is in "/a/b",
-- "/a" and "/". All of them change with it: a name makes the folders above
-- it, and its going can unmake them.
foldersAbove :: Text -> [Text]
foldersAbove name = reverse [ "/" <> T.intercalate "/" (take n dirs) | n <- [0 .. length dirs] ]
  where dirs = filter (not . T.null) (init (T.splitOn "/" name))
