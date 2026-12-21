-- | Dropbox's API (v2), as far as files go. A call is a POST: one about
-- files' names takes JSON and answers JSON; one that carries a file's
-- contents says what it's about in a header, and the contents are the body.
-- Dropbox knows a file by its path, the top being "" (not "/"), and takes
-- "Report.pdf" and "report.PDF" for one name.
module NoodleOS.Dropbox.Api
  ( Dropbox(..)
  , Entry(..)
  , Change(..)
  , refusal
  , stat
  , list
  , download
  , upload
  , makeFolder
  , move
  , remove
  , usage
  , account
  , cursorNow
  , changesSince
  , longpoll
  ) where

import Control.Exception (throwIO, try)
import Control.Monad (unless)
import Data.Aeson (FromJSON(..), Value(..), object, withObject, (.:), (.:?), (.=))
import Data.Aeson qualified as Aeson
import Data.Aeson.Types (parseMaybe)
import Data.ByteString (ByteString)
import Data.ByteString qualified as BS
import Data.ByteString.Char8 qualified as BC
import Data.ByteString.Lazy qualified as LBS
import Data.Char (ord)
import Data.Maybe (fromMaybe)
import Data.Text (Text)
import Data.Text qualified as T
import Data.Text.Encoding qualified as TE
import Data.Time.Clock (UTCTime)
import Network.HTTP.Client
import Network.HTTP.Types (HeaderName, Status(..), hContentType)
import NoodleOS.OAuth.Http
import NoodleOS.Sidecar.Plugin (PluginError(..), failWith)
import Numeric (showHex)


-- | Where Dropbox is called: for names, for contents, and to wait for changes.
data Dropbox = Dropbox
  { names     :: Api
  , contents  :: Api
  , notify    :: String      -- ^ asked without saying who's asking
  , chunkSize :: Int         -- ^ of an upload
  }


data Entry = Entry
  { name     :: Text
  , folder   :: Bool
  , size     :: Maybe Integer
  , modified :: Maybe UTCTime
  } deriving (Show, Eq)

instance FromJSON Entry where
  parseJSON = withObject "entry" \o -> do
    tag <- o .: ".tag"
    Entry <$> o .: "name" <*> pure (tag == ("folder" :: Text)) <*> o .:? "size" <*> o .:? "server_modified"

-- | Something that changed: where, as its path is written.
newtype Change = Change Text

instance FromJSON Change where
  parseJSON = withObject "change" \o -> Change <$> (o .:? "path_display" >>= maybe (o .: "path_lower") pure)

data Listed a = Listed [a] Text Bool

instance FromJSON a => FromJSON (Listed a) where
  parseJSON = withObject "listing" \o -> Listed <$> o .: "entries" <*> o .: "cursor" <*> o .: "has_more"


-- | What Dropbox's "no" means. It says 409 for whatever is wrong with what
-- was asked, and what, in words: "path/not_found/", "to/conflict/file/".
refusal :: Int -> LBS.ByteString -> PluginError
refusal code bytes
  | code == 416 = pastTheEnd
  | otherwise   = PluginError { kind, message = "Dropbox: " <> said }
  where
    summary = fromMaybe "" (Aeson.decode bytes >>= parseMaybe (withObject "error" (.: "error_summary")))
    said = if T.null summary then T.take 300 (TE.decodeUtf8Lenient (LBS.toStrict bytes)) else T.dropWhileEnd (\ch -> ch == '/' || ch == '.') summary
    has word = word `T.isInfixOf` summary
    kind | code == 401 = "denied"
         | code == 429 || code >= 500 = "unavailable"
         | has "not_found" || has "not_folder" = "not_found"
         | has "conflict" = "exists"
         | has "insufficient_space" || has "too_many_write_operations" = "unavailable"
         | has "no_write_permission" || has "access_denied" || code == 403 = "denied"
         | has "malformed_path" || has "disallowed_name" || has "not_file" || code == 400 = "invalid_path"
         | otherwise = "internal"


------------------------------------------------------------
-- Names

-- | A call about names: JSON in, JSON out.
rpc :: FromJSON a => Dropbox -> String -> Value -> IO a
rpc d method arguments = callJSON d.names "POST" ("/2/" <> method) [] (JsonBody arguments)


-- | What's at a path. (The top can't be asked about: it's always a folder.)
stat :: Dropbox -> Text -> IO Entry
stat d path
  | T.null path = pure Entry { name = "", folder = True, size = Nothing, modified = Nothing }
  | otherwise   = rpc d "files/get_metadata" (object [ "path" .= path ])


-- | What's directly in a folder, however many answers that takes.
list :: Dropbox -> Text -> IO [Entry]
list d path = rpc d "files/list_folder" (object [ "path" .= path, "limit" .= (2000 :: Int) ]) >>= rest
  where
    rest (Listed entries cursor more)
      | more      = (entries <>) <$> (rpc d "files/list_folder/continue" (object [ "cursor" .= cursor ]) >>= rest)
      | otherwise = pure entries


makeFolder :: Dropbox -> Text -> IO ()
makeFolder d path = done <$> rpc d "files/create_folder_v2" (object [ "path" .= path, "autorename" .= False ])

-- | What's at one path is at another now; nothing there is replaced.
move :: Dropbox -> Text -> Text -> IO ()
move d from to = done <$> rpc d "files/move_v2" (object [ "from_path" .= from, "to_path" .= to, "autorename" .= False ])

-- | Delete a file, or a folder with all that's in it.
remove :: Dropbox -> Text -> IO ()
remove d path = done <$> rpc d "files/delete_v2" (object [ "path" .= path ])

done :: Value -> ()
done _ = ()


-- | The bytes used, and the bytes there are.
usage :: Dropbox -> IO (Integer, Maybe Integer)
usage d = do
  v <- rpc d "users/get_space_usage" Null :: IO Value
  maybe (failWith "internal" "Dropbox answered oddly about space") pure $
    parseMaybe (withObject "space" \o -> (,) <$> o .: "used" <*> (o .: "allocation" >>= withObject "allocation" (.:? "allocated"))) v


-- | Whose Dropbox this is: their e-mail address.
account :: Dropbox -> IO Text
account d = do
  v <- rpc d "users/get_current_account" Null :: IO Value
  pure (fromMaybe "Dropbox" (parseMaybe (withObject "account" (.: "email")) v))


------------------------------------------------------------
-- Contents

-- | What a call that carries contents is about: JSON, in a header, so with
-- nothing in it a header can't have.
about :: Value -> (HeaderName, ByteString)
about arguments = ("Dropbox-API-Arg", TE.encodeUtf8 (T.concatMap plain (TE.decodeUtf8 (LBS.toStrict (Aeson.encode arguments)))))
  where
    plain ch
      | ch < '\x7f'    = T.singleton ch
      | ch <= '\xffff' = escape (ord ch)
      | otherwise      = let n = ord ch - 0x10000 in escape (0xd800 + n `div` 0x400) <> escape (0xdc00 + n `mod` 0x400)
    escape n = "\\u" <> T.justifyRight 4 '0' (T.pack (showHex n ""))


-- | Bytes were asked for from past the end of a file (HTTP's 416).
pastTheEnd :: PluginError
pastTheEnd = PluginError { kind = "invalid_path", message = "Dropbox: that's past the end of the file" }


-- | A file's bytes from an offset, up to a length, handed on as they come.
download :: Dropbox -> Text -> Integer -> Maybe Integer -> (ByteString -> IO ()) -> IO ()
download d path offset len sink
  | len == Just 0 = pure ()
  | otherwise = try (callStream d.contents "POST" "/2/files/download" [] NoBody (about (object [ "path" .= path ]) : range) pump) >>= \case
      Right () -> pure ()
      -- (From past the end of the file there's nothing: Dropbox calls that an error.)
      Left (e :: PluginError) | e.message == pastTheEnd.message -> pure ()
                              | otherwise -> throwIO e
  where
    range
      | offset == 0, Nothing <- len = []
      | otherwise = [ ("Range", BC.pack ("bytes=" <> show offset <> "-" <> maybe "" (\l -> show (offset + l - 1)) len)) ]
    pump resp = let go = brRead (responseBody resp) >>= \chunk -> unless (BS.null chunk) (sink chunk >> go) in go


-- | A file's contents, from `next` (Nothing at the end): in one call if it's
-- small, a chunk at a time if not. `replace`: what's there is replaced;
-- otherwise something being there is an error.
upload :: Dropbox -> Text -> Bool -> IO (Maybe ByteString) -> IO ()
upload d path replace next = do
  (first, ended) <- chunk
  if ended
    then send "files/upload" commit first
    else do
      session <- sendFor "files/upload_session/start" (object [ "close" .= False ]) first
        >>= maybe (failWith "internal" "Dropbox didn't start the upload") pure . parseMaybe (withObject "session" (.: "session_id"))
      let rest offset = do
            (bytes, final) <- chunk
            let cursor = object [ "session_id" .= (session :: Text), "offset" .= (offset :: Int) ]
            if final
              then send "files/upload_session/finish" (object [ "cursor" .= cursor, "commit" .= commit ]) bytes
              else send "files/upload_session/append_v2" (object [ "cursor" .= cursor, "close" .= False ]) bytes >> rest (offset + BS.length bytes)
      rest (BS.length first)
  where
    commit = object [ "path" .= path, "mode" .= (if replace then "overwrite" else "add" :: Text), "autorename" .= False, "mute" .= True ]
    send method arguments bytes = done <$> sendFor method arguments bytes
    sendFor :: String -> Value -> ByteString -> IO Value
    sendFor method arguments bytes =
      callStream d.contents "POST" ("/2/" <> method) [] (RawBody "application/octet-stream" bytes) [ about arguments ] \resp -> do
        answer <- LBS.fromChunks <$> brConsume (responseBody resp)
        -- (A chunk taken is answered with nothing, or "null".)
        pure (fromMaybe Null (Aeson.decode answer))
    -- The next chunk: a chunk's worth, unless the file ends first (then True).
    chunk = gather [] 0
    gather acc n
      | n >= d.chunkSize = pure (BS.concat (reverse acc), False)
      | otherwise        = next >>= \case
          Nothing    -> pure (BS.concat (reverse acc), True)
          Just bytes -> gather (bytes : acc) (n + BS.length bytes)


------------------------------------------------------------
-- Changes

-- | A mark for now: what changes under a folder after it can be asked for.
cursorNow :: Dropbox -> Text -> IO Text
cursorNow d path = do
  v <- rpc d "files/list_folder/get_latest_cursor" (object [ "path" .= path, "recursive" .= True ]) :: IO Value
  maybe (failWith "internal" "Dropbox gave no cursor") pure (parseMaybe (withObject "cursor" (.: "cursor")) v)


-- | What changed since a mark, and the mark for after.
changesSince :: Dropbox -> Text -> IO ([Change], Text)
changesSince d cursor = do
  Listed changes next more <- rpc d "files/list_folder/continue" (object [ "cursor" .= cursor ])
  if more then (\(later, final) -> (changes <> later, final)) <$> changesSince d next else pure (changes, next)


-- | Wait until something changes after a mark, or a while passes: whether
-- something did, and how many seconds Dropbox wants left alone after.
longpoll :: Manager -> Dropbox -> Text -> IO (Bool, Int)
longpoll manager d cursor = do
  req0 <- parseRequest (d.notify <> "/2/files/list_folder/longpoll")
  let req = req0 { method = "POST", requestHeaders = [ (hContentType, "application/json") ]
                 , requestBody = RequestBodyLBS (Aeson.encode (object [ "cursor" .= cursor, "timeout" .= (90 :: Int) ]))
                 , responseTimeout = responseTimeoutMicro (200 * 1000000) }
  resp <- httpLbs req manager
  let answer = Aeson.decode (responseBody resp) >>= parseMaybe (withObject "poll" \o -> (,) <$> o .: "changes" <*> (fromMaybe 0 <$> o .:? "backoff"))
  case answer of
    Just a | statusCode (responseStatus resp) == 200 -> pure a
    _ -> failWith "unavailable" ("Dropbox won't say whether something changed (" <> T.pack (show (statusCode (responseStatus resp))) <> ")")
