{-# LANGUAGE MultiWayIf #-}
-- | Enough of Dropbox to test against: a sign-in, and files in memory, known
-- by path whatever the case of its letters; listings two at a time; uploads
-- whole or in sessions; and a log of what changed, to wait on.
module FakeDropbox
  ( Fake(..)
  , newFake
  , app
  , elsewhere
  , shown
  ) where

import Control.Concurrent (threadDelay)
import Control.Concurrent.STM
import Data.Aeson (Value(..), object, (.=))
import Data.Aeson qualified as Aeson
import Data.Aeson.Key qualified as Key
import Data.Aeson.Types (FromJSON, parseMaybe, withObject, (.:))
import Data.ByteString (ByteString)
import Data.ByteString qualified as BS
import Data.ByteString.Char8 qualified as BC
import Data.ByteString.Lazy qualified as LBS
import Data.Map.Strict (Map)
import Data.Map.Strict qualified as Map
import Data.Maybe (fromMaybe)
import Data.Text (Text)
import Data.Text qualified as T
import Network.HTTP.Types
import Network.Wai


data Fake = Fake
  { files    :: TVar (Map Text (Text, Maybe ByteString))   -- ^ by path in small letters: the path as written, and a file's bytes (Nothing: a folder)
  , changed  :: TVar [Text]                               -- ^ every path that ever changed, as it was written, oldest first
  , sessions :: TVar (Map Text ByteString)                -- ^ uploads under way
  , listed   :: TVar Int                                  -- ^ folders listed
  , waited   :: TVar Int                                  -- ^ times it was waited on for changes
  }


-- | Photos/ (2026/ (a.jpg, b.jpg, c.jpg), notes.txt) and Top.txt.
newFake :: IO Fake
newFake = Fake
  <$> newTVarIO (Map.fromList [ (T.toLower p, (p, c)) | (p, c) <-
        [ ("/Photos", Nothing), ("/Photos/2026", Nothing), ("/Photos/2026/a.jpg", Just "aaa"), ("/Photos/2026/b.jpg", Just "bbbb")
        , ("/Photos/2026/c.jpg", Just "ccccc"), ("/Photos/notes.txt", Just "0123456789"), ("/Top.txt", Just "top") ] ])
  <*> newTVarIO [] <*> newTVarIO Map.empty <*> newTVarIO 0 <*> newTVarIO 0


-- | Something done to the Dropbox by someone else.
elsewhere :: Fake -> Text -> Maybe ByteString -> IO ()
elsewhere f path contents = atomically (put f path (fmap Just contents))


-- | The paths there are, as written.
shown :: Fake -> IO [Text]
shown f = map fst . Map.elems <$> readTVarIO f.files


-- | A path is this now (a file's bytes, a folder), or (Nothing) gone, with all under it.
put :: Fake -> Text -> Maybe (Maybe ByteString) -> STM ()
put f path what = do
  let key = T.toLower path
  modifyTVar' f.files case what of
    Just contents -> Map.insert key (path, contents)
    Nothing       -> Map.filterWithKey (\k _ -> k /= key && not ((key <> "/") `T.isPrefixOf` k))
  modifyTVar' f.changed (<> [path])


app :: Fake -> Application
app f req respond = do
  body <- LBS.toStrict <$> strictRequestBody req
  let json s v     = respond (responseLBS s [(hContentType, "application/json")] (Aeson.encode (v :: Value)))
      refuse what  = json status409 (object [ "error_summary" .= (what <> "/..." :: Text), "error" .= object [ ".tag" .= T.takeWhile (/= '/') what ] ])
      authed       = lookup hAuthorization (requestHeaders req) == Just "Bearer tok"
      form         = parseQuery body
      sent k       = lookup k form >>= id
      -- What the call is about: its JSON body, or for contents the header.
      about        = fromMaybe Null (Aeson.decodeStrict (fromMaybe body (lookup "Dropbox-API-Arg" (requestHeaders req))))
      arg :: FromJSON a => Text -> Maybe a
      arg k        = parseMaybe (withObject "arg" (.: Key.fromText k)) about
      within k     = parseMaybe (withObject "arg" (.: k)) about :: Maybe Value
      meta (path, contents) = object $
        [ ".tag" .= (maybe "folder" (const "file") contents :: Text), "name" .= T.takeWhileEnd (/= '/') path, "path_display" .= path, "path_lower" .= T.toLower path ]
        <> [ "size" .= BS.length b | Just b <- [contents] ] <> [ "server_modified" .= ("2026-01-02T03:04:05Z" :: Text) | Just _ <- [contents] ]
      parent p     = T.dropEnd 1 (T.dropWhileEnd (/= '/') p)
      -- A page of something, two at a time, and the cursor for the rest.
      page prefix found from = object [ "entries" .= take 2 (drop from found), "cursor" .= (prefix <> T.pack (show (from + 2))), "has_more" .= (from + 2 < length (found :: [Value])) ]
      listing path from = do
        all' <- readTVarIO f.files
        let key = T.toLower path
        case Map.lookup key all' of
          _ | T.null key || fmap snd (Map.lookup key all') == Just Nothing ->
            json status200 (page ("list:" <> key <> ":") [ meta e | (k, e) <- Map.toList all', parent k == key ] from)
          Just _  -> refuse "path/not_folder"
          Nothing -> refuse "path/not_found"
      store path mode bytes = do
        taken <- atomically do
          there <- Map.member (T.toLower path) <$> readTVar f.files
          if there && mode == ("add" :: Text) then pure True else False <$ put f path (Just (Just bytes))
        if taken then refuse "path/conflict/file" else json status200 (meta (path, Just bytes))
  case (requestMethod req, pathInfo req) of
    ("POST", ["oauth2", "token"])
      | sent "grant_type" == Just "authorization_code", sent "code" == Just "c1", sent "client_id" == Just "key" ->
          json status200 (object [ "access_token" .= ("tok" :: Text), "expires_in" .= (14400 :: Int), "refresh_token" .= ("r1" :: Text) ])
      | sent "grant_type" == Just "refresh_token", sent "refresh_token" == Just "r1" ->
          json status200 (object [ "access_token" .= ("tok" :: Text), "expires_in" .= (14400 :: Int) ])
      | otherwise -> json status400 (object [ "error" .= ("invalid_grant" :: Text), "error_description" .= ("refresh token is invalid or revoked" :: Text) ])

    -- (Asked without saying who's asking: it knows the cursor.) Answers when
    -- something has changed since, or after a moment.
    ("POST", ["2", "files", "list_folder", "longpoll"]) -> do
      atomically (modifyTVar' f.waited (+ 1))
      let since = maybe 0 (read . T.unpack . T.drop 4) (arg "cursor" :: Maybe Text) :: Int
          wait n = do
            now <- length <$> readTVarIO f.changed
            if now > since || n == (0 :: Int) then pure (now > since) else threadDelay 20000 >> wait (n - 1)
      wait 25 >>= \changes -> json status200 (object [ "changes" .= changes ])

    _ | not authed -> json status401 (object [ "error_summary" .= ("invalid_access_token/..." :: Text) ])

    ("POST", ["2", "users", "get_current_account"]) -> json status200 (object [ "email" .= ("me@example.com" :: Text) ])
    ("POST", ["2", "users", "get_space_usage"]) -> do
      used <- sum . map (maybe 0 BS.length . snd) . Map.elems <$> readTVarIO f.files
      json status200 (object [ "used" .= used, "allocation" .= object [ ".tag" .= ("individual" :: Text), "allocated" .= (1000 :: Int) ] ])

    ("POST", ["2", "files", "get_metadata"]) -> do
      found <- Map.lookup (T.toLower (fromMaybe "" (arg "path"))) <$> readTVarIO f.files
      maybe (refuse "path/not_found") (json status200 . meta) found
    ("POST", ["2", "files", "list_folder"]) -> atomically (modifyTVar' f.listed (+ 1)) >> listing (fromMaybe "" (arg "path")) 0
    ("POST", ["2", "files", "list_folder", "get_latest_cursor"]) -> do
      n <- length <$> readTVarIO f.changed
      json status200 (object [ "cursor" .= ("chg:" <> T.pack (show n)) ])
    ("POST", ["2", "files", "list_folder", "continue"]) -> case T.splitOn ":" (fromMaybe "" (arg "cursor")) of
      ["list", path, from] -> listing path (read (T.unpack from))
      ["chg", from] -> do
        log' <- readTVarIO f.changed
        all' <- readTVarIO f.files
        let since = drop (read (T.unpack from)) log'
            entry p = maybe (object [ ".tag" .= ("deleted" :: Text), "path_lower" .= T.toLower p, "path_display" .= p, "name" .= T.takeWhileEnd (/= '/') p ]) meta (Map.lookup (T.toLower p) all')
        -- One at a time, to be asked again.
        json status200 (object [ "entries" .= map entry (take 1 since), "cursor" .= ("chg:" <> T.pack (show (length log' - length (drop 1 since)))), "has_more" .= (length since > 1) ])
      _ -> refuse "reset"
    ("POST", ["2", "files", "create_folder_v2"]) -> do
      let path = fromMaybe "" (arg "path")
      taken <- atomically do
        there <- Map.member (T.toLower path) <$> readTVar f.files
        if there then pure True else False <$ put f path (Just Nothing)
      if taken then refuse "path/conflict/folder" else json status200 (object [ "metadata" .= meta (path, Nothing) ])
    ("POST", ["2", "files", "delete_v2"]) -> do
      let path = fromMaybe "" (arg "path")
      was <- atomically do
        there <- Map.member (T.toLower path) <$> readTVar f.files
        there <$ put f path Nothing
      if was then json status200 (object []) else refuse "path_lookup/not_found"
    -- Moved with all under it.
    ("POST", ["2", "files", "move_v2"]) -> do
      let (from, to) = (fromMaybe "" (arg "from_path"), fromMaybe "" (arg "to_path"))
      outcome <- atomically do
        all' <- readTVar f.files
        let moving = [ (to <> T.drop (T.length from) p, c) | (k, (p, c)) <- Map.toList all', k == T.toLower from || (T.toLower from <> "/") `T.isPrefixOf` k ]
        if | null moving -> pure (Just "from_lookup/not_found")
           | Map.member (T.toLower to) all' -> pure (Just "to/conflict/file")
           | otherwise -> do
               put f from Nothing
               mapM_ (\(p, c) -> put f p (Just c)) moving
               pure Nothing
      maybe (json status200 (object [])) refuse outcome

    ("POST", ["2", "files", "download"]) -> do
      found <- Map.lookup (T.toLower (fromMaybe "" (arg "path"))) <$> readTVarIO f.files
      case found of
        Just (_, Just bytes) -> case lookup hRange (requestHeaders req) >>= BS.stripPrefix "bytes=" of
          Nothing -> respond (responseLBS status200 [] (LBS.fromStrict bytes))
          Just r  ->
            let (a, b) = BC.break (== '-') r
                start  = read (BC.unpack a)
                end    = if BS.length b > 1 then read (BC.unpack (BS.drop 1 b)) else BS.length bytes - 1
            in if start >= BS.length bytes then respond (responseLBS status416 [] "") else respond (responseLBS status206 [] (LBS.fromStrict (BS.take (end - start + 1) (BS.drop start bytes))))
        Just (_, Nothing) -> refuse "path/not_file"
        Nothing -> refuse "path/not_found"
    ("POST", ["2", "files", "upload"]) -> store (fromMaybe "" (arg "path")) (fromMaybe "add" (arg "mode")) body
    ("POST", ["2", "files", "upload_session", "start"]) -> do
      session <- atomically do
        n <- T.pack . show . Map.size <$> readTVar f.sessions
        n <$ modifyTVar' f.sessions (Map.insert n body)
      json status200 (object [ "session_id" .= session ])
    ("POST", ["2", "files", "upload_session", step]) | step `elem` ["append_v2", "finish"] -> do
      let cursor = within "cursor"
          session = cursor >>= parseMaybe (withObject "cursor" (.: "session_id")) :: Maybe Text
          offset  = cursor >>= parseMaybe (withObject "cursor" (.: "offset")) :: Maybe Int
      sofar <- maybe (pure Nothing) (\s -> Map.lookup s <$> readTVarIO f.sessions) session
      case (session, sofar) of
        (Just s, Just had)
          | Just (BS.length had) /= offset -> refuse "incorrect_offset"
          | step == "append_v2" -> atomically (modifyTVar' f.sessions (Map.insert s (had <> body))) >> respond (responseLBS status200 [] "null")
          | otherwise -> do
              let commit k = within "commit" >>= parseMaybe (withObject "commit" (.: k)) :: Maybe Text
              store (fromMaybe "" (commit "path")) (fromMaybe "add" (commit "mode")) (had <> body)
        _ -> refuse "lookup_failed/not_found"

    _ -> json status404 (object [ "error_summary" .= ("no such thing here" :: Text) ])
