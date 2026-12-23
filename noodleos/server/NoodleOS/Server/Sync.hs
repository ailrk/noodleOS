{-# LANGUAGE NamedFieldPuns #-}
-- | What a synced folder's program (sync/, the client) asks of the server,
-- and where its user makes and takes away the devices (NoodleOS.Sync).
--
-- The program says who it is with its token ("Authorization: Bearer …");
-- there's no session. Everything is about the one folder its device is for,
-- and paths are from that folder ("photos/a.jpg"; "" is the folder itself):
--
--   GET    /sync/tree            everything under it, a line each (below);
--                                `fresh`: walked now, not as last worked out
--   GET    /sync/file?path=      a file's bytes; `X-Sync-Entry`: its line
--   PUT    /sync/file?path=      write it (the folders it's in are made);
--                                answers with its line as it then is
--   DELETE /sync/file?path=      a file, or a folder with what's in it
--   POST   /sync/dir?path=       make a folder
--   GET    /sync/events          a line whenever a folder under it changed
--                                ("changed", tab, the folder), and "ping"
--                                now and then: held open, nothing is asked
--                                again and again
--
-- A line is: F or D, the size, when it was changed (milliseconds since
-- 1970), the path; tabs between. In a path a backslash, a tab and a new
-- line are written \\, \t and \n.
--
-- Writing and deleting take `if`: what the program believes is there now
-- ("none", "dir", or size-time of a file's line). If something else is, it
-- answers 409 and does nothing: someone changed it meanwhile, and the
-- program looks again instead of writing over what it hasn't seen.
--
-- Links aren't synced: where one leads is this machine's own affair.
module NoodleOS.Server.Sync
  ( sync
  , syncDevices
  , syncAddDevice
  , syncRemoveDevice
  ) where

import NoodleOS.Prelude
import Conduit (runConduit, runResourceT, yield, (.|))
import Conduit qualified
import Control.Monad.Reader (ask)
import Data.Aeson (Value, object, withObject, (.:), (.=))
import Data.Aeson.Types (parseEither)
import Data.Binary.Builder qualified as BB
import Data.ClientPath (AbsPath(..), ClientPath(..))
import Data.File (File(..), FileContent(..), FileInfo, FileType(..), IsLink(..), defaultFileWithContent)
import NoodleOS.Auth.Types (authIdKey)
import NoodleOS.Error (NoodleOSError(..), Error'(..))
import NoodleOS.Location qualified as Location
import NoodleOS.Monad (NoodleOS, runNoodleOS)
import NoodleOS.Server.File (answerError)
import NoodleOS.Server.Handler (ConfirmLogin)
import NoodleOS.Server.Util (badRequest)
import NoodleOS.Session (requireUser)
import NoodleOS.Storage (Storage(..))
import NoodleOS.Sync (Opened(..))
import NoodleOS.Sync qualified as Sync
import NoodleOS.Sync.Types (Device(..), Sync(..))
import NoodleOS.Target.Types (TargetId, getTargetId, toText)
import NoodleOS.Types (Env(..), SessionId)
import Network.HTTP.Types (Status, hAuthorization, status200, status401, status404, status405, status409)
import Network.Wai (Request(..), Response, getRequestBodyChunk, responseLBS, responseStream)
import Servant (Application, Tagged(..), err404, errBody, parseUrlPiece)
import System.FilePath (takeDirectory, (</>))
import UnliftIO.STM (dupTChan, readTChan, registerDelay, orElse, checkSTM)


------------------------------------
-- Devices: their user's, in the page
------------------------------------

-- | One's own devices.
syncDevices :: SessionId -> ConfirmLogin -> NoodleOS Value
syncDevices sessionId _ = do
  me      <- requireUser sessionId
  devices <- Sync.ofUser me
  pure $ object [ "devices" .=
    [ object [ "id" .= key, "name" .= d.name, "target" .= toText d.target, "folder" .= d.folder.unClientPath, "made" .= d.made ]
    | (key, d) <- devices ] ]


-- | Make a device for a folder: { name, target, folder }. Its token is in
-- the answer, and nowhere after.
syncAddDevice :: SessionId -> ConfirmLogin -> Value -> NoodleOS Value
syncAddDevice sessionId _ body = do
  me <- requireUser sessionId
  (raw, target, folder) <- either (const (badRequest "Bad request")) pure
    (parseEither (withObject "device" \o -> (,,) <$> o .: "name" <*> o .: "target" <*> o .: "folder") body)
  let name = txt_strip raw
  when (txt_null name || txt_length name > 64) (badRequest "A device needs a name, of at most 64 characters")
  tid <- either (const (badRequest "No such storage")) pure (parseUrlPiece target)
  (key, token) <- Sync.add name me tid (ClientPath folder)
  pure (object [ "id" .= key, "token" .= token, "user" .= authIdKey me ])


-- | Take one of one's own devices away.
syncRemoveDevice :: Text -> SessionId -> ConfirmLogin -> NoodleOS Value
syncRemoveDevice key sessionId login = do
  me   <- requireUser sessionId
  mine <- any ((== key) . fst) <$> Sync.ofUser me
  unless mine (throwIO (HTTPError err404 { errBody = "No such device" }))
  Sync.remove key
  syncDevices sessionId login


------------------------------------
-- The program's side
------------------------------------

sync :: Env -> Tagged NoodleOS Application
sync env = Tagged \req respond -> do
  let token  = lookup hAuthorization (requestHeaders req) >>= txt_stripPrefix "Bearer " . txt_decode
      param  = fmap txt_decode . join . (`lookup` queryString req)
      rel    = txt_unpack (fromMaybe "" (param "path"))
      -- What the storage itself throws (a path through a file, a folder where a
      -- file is wanted) is a refusal to answer with, like any other: the
      -- program on the other end may ask for anything.
      run :: NoodleOS a -> IO (Either NoodleOSError a)
      run act = tryIO (runNoodleOS env act) <&> either (\_ -> Left (NoodleOSError InvalidPath "That can't be done at that path")) id
      answer = either (respond . answerError) respond
      said   = fmap (fmap (plain status200))
  opened <- run (maybe (pure Nothing) Sync.byToken token >>= traverse Sync.open)
  case opened of
    Left err       -> respond (answerError err)
    Right Nothing  -> respond (responseLBS status401 [] "No such device: its token isn't one that's known")
    Right (Just o) -> case (requestMethod req, pathInfo req) of
      ("GET",    ["tree"])   -> said (run (tree o (isJust (lookup "fresh" (queryString req))))) >>= answer
      ("GET",    ["file"])   -> run (download o rel) >>= answer
      ("PUT",    ["file"])   -> run (upload o rel (param "if") req) >>= answer
      ("DELETE", ["file"])   -> run (remove o rel (param "if")) >>= answer
      ("POST",   ["dir"])    -> said (run (within o rel >>= \p -> "" <$ folders o p)) >>= answer
      ("GET",    ["events"]) -> respond (events env o)
      (_,        [_])        -> respond (responseLBS status405 [] "")
      _                      -> respond (responseLBS status404 [] "")


plain :: Status -> Text -> Response
plain status = responseLBS status [("Content-Type", "text/plain; charset=utf-8")] . lBS_fromStrict . txt_encode


-- | A path of the device's folder, as the storage knows it. Each part is a
-- name: none is empty, "." or "..", so it's under the folder as written.
-- (Where a link in it leads is the storage's to check: NoodleOS.Access.)
within :: Opened -> FilePath -> NoodleOS AbsPath
within o rel
  | null rel  = pure o.top
  | any (`elem` ["", ".", ".."]) parts || '\0' `elem` rel = throwIO (NoodleOSError InvalidPath "Not a path of the synced folder")
  | otherwise = pure (AbsPath (o.top.unAbsPath </> rel))
  where parts = txt_unpack <$> txt_splitOn "/" (txt_pack rel)


-- | The path from the device's folder.
relative :: Opened -> AbsPath -> FilePath
relative o p = dropWhile (== '/') (drop (length (dropTrailing o.top.unAbsPath)) p.unAbsPath)
  where dropTrailing = reverse . dropWhile (== '/') . reverse


-- | What's there, as `if` says it and a line has it: the size and the time.
stateOf :: FileInfo -> Text
stateOf f = case f.content of
  Dir -> "dir"
  _   -> txt_show (fromMaybe 0 f.size) <> "-" <> txt_show (changed f)


changed :: FileInfo -> Integer
changed f = maybe 0 (floor . (* 1000) . time_utcToPosix) f.mtime


line :: Opened -> FileInfo -> Text
line o f = txt_intercalate "\t" [ kind, txt_show size, txt_show time, escaped (txt_pack (relative o f.path)) ]
  where
    (kind, size, time) = case f.content of
      Dir -> ("D", 0, 0)
      _   -> ("F", fromMaybe 0 f.size, changed f)
    escaped = txt_replace "\n" "\\n" . txt_replace "\t" "\\t" . txt_replace "\\" "\\\\"


-- | Everything under the folder; its folders are watched from now on.
--
-- Worked out once, and kept until something under the folder changes (or a
-- minute passed: a change nothing told of is found by the next walk). A
-- device asks at every look, and mostly because its own side changed.
-- `fresh`: walked now whatever is kept: what the device asks for when it
-- starts, now and then, and when what it was told turned out not to be so.
tree :: Opened -> Bool -> NoodleOS Text
tree o fresh = do
  env  <- ask
  now  <- liftIO time_now
  let key = (getTargetId o.target, o.top)
  kept <- map_lookup key <$> readTVarIO env.sync.trees
  case kept of
    Just (at, text) | not fresh && now `time_diff` at < treeKeptFor -> pure text
    _ -> do
      before <- readTVarIO env.sync.changed
      files  <- under o.top
      Sync.watch (getTargetId o.target) (o.top : [ f.path | f <- files, f.content == Dir ])
      let text = txt_unlines (map (line o) files)
      -- (Not kept if something changed while it was walked: it may have missed it.)
      atomically do
        after <- readTVar env.sync.changed
        when (after == before) (modifyTVar' env.sync.trees (map_insert key (now, text)))
      pure text
  where
    under dir = do
      here <- filter ((== NotLink) . (.isLink)) <$> o.looking.ls dir
      (here <>) . concat <$> traverse (under . (.path)) [ f | f <- here, f.content == Dir ]


-- | How long a tree is answered with before it's walked again anyway.
treeKeptFor :: NominalDiffTime
treeKeptFor = 60


-- | What's at a path now, if anything.
found :: Opened -> AbsPath -> NoodleOS (Maybe FileInfo)
found o path = do
  exists <- o.storage.doesExist path
  if exists then Just <$> o.storage.get path else pure Nothing


-- | Go on only if what's there is what the program believes is (see the top).
unlessChanged :: Opened -> AbsPath -> Maybe Text -> NoodleOS () -> NoodleOS (Either Response ())
unlessChanged o path believed act = do
  now <- maybe "none" stateOf <$> found o path
  if maybe False (/= now) believed
    then pure (Left (plain status409 now))
    else Right <$> act


-- | The folder's listing is read again: so it's noted (NoodleOS.Freshness),
-- and everyone looking at it, and every other device, hears of the change.
noteFolder :: Opened -> AbsPath -> NoodleOS ()
noteFolder o path = do
  let dir = AbsPath (takeDirectory path.unAbsPath)
  exists <- o.storage.doesExist dir
  when exists (void (o.storage.ls dir))


-- | Make a folder, and those it's in, where they aren't there.
folders :: Opened -> AbsPath -> NoodleOS ()
folders o path = do
  exists <- o.storage.doesExist path
  unless (exists || path == o.top) do
    folders o (AbsPath (takeDirectory path.unAbsPath))
    void (o.storage.newFolder path)
    noteFolder o path


download :: Opened -> FilePath -> NoodleOS Response
download o rel = do
  path   <- within o rel
  info   <- o.storage.get path
  -- (A folder has no bytes to send: said so, not found out halfway through an answer.)
  when (info.content == Dir) (throwIO (NoodleOSError InvalidPath "That's a folder, not a file"))
  stream <- o.storage.readStream info Nothing Nothing
  pure $ responseStream status200 [ ("Content-Type", "application/octet-stream"), ("X-Sync-Entry", txt_encode (line o info)) ] \send flush ->
    runResourceT . runConduit $ stream .| Conduit.mapM_C \chunk -> liftIO (send (BB.fromByteString chunk) >> flush)


upload :: Opened -> FilePath -> Maybe Text -> Request -> NoodleOS Response
upload o rel believed req = do
  path <- within o rel
  when (path == o.top) (throwIO (NoodleOSError InvalidPath "That's the folder itself"))
  done <- unlessChanged o path believed do
    folders o (AbsPath (takeDirectory path.unAbsPath))
    o.storage.write defaultFileWithContent { path, content = FileContentConduit body }
    noteFolder o path
  either pure (\() -> plain status200 . line o <$> o.storage.get path) done
  where
    body = do
      chunk <- liftIO (getRequestBodyChunk req)
      unless (bs_null chunk) (yield chunk >> body)


remove :: Opened -> FilePath -> Maybe Text -> NoodleOS Response
remove o rel believed = do
  path <- within o rel
  when (path == o.top) (throwIO (NoodleOSError InvalidPath "That's the folder itself"))
  either id (\() -> plain status200 "") <$> unlessChanged o path believed do
    o.storage.delete path
    noteFolder o path


-- | Held open: a line for every folder under the device's that changed.
events :: Env -> Opened -> Response
events env o = responseStream status200 [ ("Content-Type", "text/plain; charset=utf-8"), ("Cache-Control", "no-store"), ("X-Accel-Buffering", "no") ] \send flush -> do
  changes <- atomically (dupTChan env.sync.changes)
  let say t = send (BB.fromByteString (txt_encode (t <> "\n"))) >> flush
      mine at = Location.targetOf at == tid && (Location.pathOf at == o.top || (top <> "/") `isPrefixOf` (Location.pathOf at).unAbsPath)
      top = reverse (dropWhile (== '/') (reverse o.top.unAbsPath))
      tid :: TargetId
      tid = getTargetId o.target
      loop = do
        quiet <- registerDelay (25 * 1000000)
        next  <- atomically ((Just <$> readTChan changes) `orElse` (Nothing <$ (readTVar quiet >>= checkSTM)))
        case next of
          Nothing -> say "ping"
          Just at -> when (mine at) (say ("changed\t" <> txt_pack (relative o (Location.pathOf at))))
        loop
  say "ping" >> loop
