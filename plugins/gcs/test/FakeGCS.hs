-- | Enough of Google Cloud Storage to test against: buckets of objects in
-- memory, behind a token; listings by prefix and delimiter, two names a
-- page; downloads with ranges; resumable uploads; rewrites that take two
-- calls; and a Pub/Sub subscription to pull the bucket's events from.
module FakeGCS
  ( Fake(..)
  , newFake
  , app
  , elsewhere
  ) where

import Control.Concurrent.STM
import Data.Aeson (Value, object, (.=))
import Data.Aeson qualified as Aeson
import Data.ByteString (ByteString)
import Data.ByteString qualified as BS
import Data.ByteString.Char8 qualified as BC
import Data.ByteString.Lazy qualified as LBS
import Data.List (nub)
import Data.Map.Strict (Map)
import Data.Map.Strict qualified as Map
import Data.Maybe (fromMaybe)
import Data.Text (Text)
import Data.Text qualified as T
import Data.Text.Encoding qualified as TE
import Network.HTTP.Types
import Network.Wai


data Fake = Fake
  { objects  :: TVar (Map Text ByteString)             -- ^ the bucket "photos", by name
  , uploads  :: TVar (Map Text (Text, ByteString))     -- ^ uploads under way, by session: the name, and what's come
  , events   :: TVar [(Text, Text, Text)]              -- ^ not yet pulled: an ack id, a bucket, an object
  , acked    :: TVar [Text]
  , port     :: TVar Int
  , asked    :: TVar Int                               -- ^ listings answered
  }


-- | "photos" with 2026/trip/ (a.jpg, b.jpg, c.jpg), 2026/notes.txt and top.txt.
newFake :: IO Fake
newFake = Fake
  <$> newTVarIO (Map.fromList [ ("2026/trip/a.jpg", "aaa"), ("2026/trip/b.jpg", "bbbb"), ("2026/trip/c.jpg", "ccccc")
                              , ("2026/notes.txt", "0123456789"), ("top.txt", "top") ])
  <*> newTVarIO Map.empty <*> newTVarIO [] <*> newTVarIO [] <*> newTVarIO 0 <*> newTVarIO 0


-- | Something done to the bucket by someone else, and the event it sends.
elsewhere :: Fake -> Text -> Maybe ByteString -> IO ()
elsewhere f name contents = atomically do
  modifyTVar' f.objects (maybe (Map.delete name) (Map.insert name) contents)
  modifyTVar' f.events (<> [("ack-" <> name, "photos", name)])


app :: Fake -> Application
app f req respond = do
  body <- LBS.toStrict <$> strictRequestBody req
  port <- readTVarIO f.port
  let q k        = lookup k (queryString req) >>= id
      qt k       = TE.decodeUtf8 <$> q k
      json s v   = respond (responseLBS s [(hContentType, "application/json")] (Aeson.encode (v :: Value)))
      refuse s m = json s (object [ "error" .= object [ "code" .= statusCode s, "message" .= (m :: Text) ] ])
      authed     = lookup hAuthorization (requestHeaders req) == Just "Bearer tok"
      meta name bytes = object [ "name" .= name, "size" .= show (BS.length bytes), "updated" .= ("2026-01-02T03:04:05Z" :: Text) ]
  case (requestMethod req, pathInfo req) of
    ("POST", ["token"]) -> json status200 (object [ "access_token" .= ("tok" :: Text), "expires_in" .= (3600 :: Int) ])
    _ | not authed -> refuse status401 "Invalid Credentials"

    ("GET", ["storage", "v1", "b", bucket])
      | bucket == "photos" -> json status200 (object [ "name" .= bucket ])
      | bucket == "theirs" -> refuse status403 "you don't have storage.buckets.get access"
      | otherwise          -> refuse status404 "The specified bucket does not exist."

    ("GET", ["storage", "v1", "b", "photos", "o"]) -> do
      atomically (modifyTVar' f.asked (+ 1))
      all' <- readTVarIO f.objects
      let prefix   = fromMaybe "" (qt "prefix")
          inside   = [ (n, b) | (n, b) <- Map.toList all', prefix `T.isPrefixOf` n ]
          -- With a delimiter, a name with one after the prefix stands for its folder.
          shown    = case qt "delimiter" of
            Just d  -> nub [ case T.breakOn d (T.drop (T.length prefix) n) of
                               (_, "")   -> Right (n, b)
                               (dir, _)  -> Left (prefix <> dir <> d)
                           | (n, b) <- inside ]
            Nothing -> map Right inside
          size     = maybe 2 (read . BC.unpack) (q "maxResults")
          from     = maybe 0 (read . BC.unpack) (q "pageToken") :: Int
          page     = take size (drop from shown)
      json status200 $ object $
        [ "items" .= [ meta n b | Right (n, b) <- page ], "prefixes" .= [ p | Left p <- page ] ]
        <> [ "nextPageToken" .= show (from + size) | from + size < length shown ]

    ("GET", ["storage", "v1", "b", "photos", "o", name]) -> Map.lookup name <$> readTVarIO f.objects >>= \case
      Nothing -> refuse status404 ("No such object: photos/" <> name)
      Just bytes
        | q "alt" /= Just "media" -> json status200 (meta name bytes)
        | otherwise -> case lookup hRange (requestHeaders req) >>= BS.stripPrefix "bytes=" of
            Nothing -> respond (responseLBS status200 [] (LBS.fromStrict bytes))
            Just r  ->
              let (a, b) = BC.break (== '-') r
                  start  = read (BC.unpack a)
                  end    = if BS.length b > 1 then read (BC.unpack (BS.drop 1 b)) else BS.length bytes - 1
              in respond (responseLBS status206 [] (LBS.fromStrict (BS.take (end - start + 1) (BS.drop start bytes))))

    ("DELETE", ["storage", "v1", "b", "photos", "o", name]) -> do
      was <- atomically (stateTVar f.objects (\m -> (Map.member name m, Map.delete name m)))
      if was then respond (responseLBS status204 [] "") else refuse status404 ("No such object: photos/" <> name)

    -- A rewrite is done at the second call, with the token the first gave.
    ("POST", ["storage", "v1", "b", "photos", "o", from, "rewriteTo", "b", "photos", "o", to]) -> Map.lookup from <$> readTVarIO f.objects >>= \case
      Nothing -> refuse status404 ("No such object: photos/" <> from)
      Just bytes -> case q "rewriteToken" of
        Nothing -> json status200 (object [ "done" .= False, "rewriteToken" .= ("more" :: Text) ])
        Just _  -> do
          atomically (modifyTVar' f.objects (Map.insert to bytes))
          json status200 (object [ "done" .= True ])

    ("POST", ["upload", "storage", "v1", "b", "photos", "o"]) -> case (q "uploadType", qt "name") of
      (Just "media", Just name) -> do
        atomically (modifyTVar' f.objects (Map.insert name body))
        json status200 (meta name body)
      (Just "resumable", Just name) -> do
        session <- atomically do
          n <- Map.size <$> readTVar f.uploads
          let s = T.pack (show n)
          s <$ modifyTVar' f.uploads (Map.insert s (name, ""))
        respond (responseLBS status200 [("Location", BC.pack ("http://127.0.0.1:" <> show port <> "/session/") <> TE.encodeUtf8 session)] "")
      _ -> refuse status400 "bad upload"

    -- "Content-Range: bytes 0-99/*" goes on; ".../300" (or "bytes */300") ends it.
    ("PUT", ["session", session]) -> do
      let range = fromMaybe "" (lookup "Content-Range" (requestHeaders req))
          final = not ("/*" `BS.isSuffixOf` range)
      (name, sofar) <- atomically do
        modifyTVar' f.uploads (Map.adjust (fmap (<> body)) session)
        fromMaybe ("", "") . Map.lookup session <$> readTVar f.uploads
      if final
        then atomically (modifyTVar' f.objects (Map.insert name sofar)) >> json status200 (meta name sofar)
        else respond (responseLBS (mkStatus 308 "Resume Incomplete") [("Range", BC.pack ("bytes=0-" <> show (BS.length sofar - 1)))] "")

    ("POST", ["v1", "projects", "p", "subscriptions", "s:pull"]) -> do
      waiting <- atomically (stateTVar f.events (, []))
      json status200 (object [ "receivedMessages" .=
        [ object [ "ackId" .= ack, "message" .= object [ "attributes" .= object [ "bucketId" .= b, "objectId" .= n, "eventType" .= ("OBJECT_FINALIZE" :: Text) ] ] ]
        | (ack, b, n) <- waiting ] ])
    ("POST", ["v1", "projects", "p", "subscriptions", "s:acknowledge"]) -> do
      let ids = fromMaybe [] (Aeson.decodeStrict body >>= \v -> case v of
                  Aeson.Object o -> Aeson.decode (Aeson.encode (Aeson.Object o)) >>= lookupIds
                  _ -> Nothing)
      atomically (modifyTVar' f.acked (<> ids))
      json status200 (object [])

    _ -> refuse status404 "no such thing here"
  where
    lookupIds :: Map Text [Text] -> Maybe [Text]
    lookupIds = Map.lookup "ackIds"
