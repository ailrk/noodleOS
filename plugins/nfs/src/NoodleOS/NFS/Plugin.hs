-- | NFS for noodleOS, as a backend plugin: a target is a folder a machine
-- exports, spoken to in NFS version 3 here (NoodleOS.NFS.Nfs3), with nothing
-- mounted and no other program's help.
--
-- NFS knows files by handle, not by path: a path is walked from the export's
-- handle, a name at a time, and links are followed here, as NFS leaves that
-- to whoever asks. A link that leads out of the export leads nowhere.
--
-- The connection is made when first needed, and again if it ends. NFS
-- says nothing of what others change: noodleOS walks the target instead.
module NoodleOS.NFS.Plugin
  ( Env(..)
  , newEnv
  , plugin
  ) where

import Control.Concurrent.MVar (MVar, modifyMVar, newMVar, readMVar)
import Control.Concurrent.STM
import Control.Exception (handle, throwIO, try)
import Control.Monad (forM, forM_, unless, when)
import Data.Aeson (FromJSON, Value(..), object, withObject, (.:), (.:?), (.=))
import Data.Aeson qualified as Aeson
import Data.Aeson.Key qualified as Key
import Data.Aeson.Types (Parser, parseEither)
import Data.ByteString qualified as BS
import Data.Map.Strict (Map)
import Data.Map.Strict qualified as Map
import Data.Maybe (fromMaybe, isJust)
import Data.Text (Text)
import Data.Text qualified as T
import Data.Text.Encoding qualified as TE
import Data.Word (Word32, Word64)
import Network.Mime (defaultMimeLookup)
import NoodleOS.NFS.Nfs3
import NoodleOS.NFS.Rpc (Link, RpcError(..), Who(..), alive, dial, hangUp, portOf)
import NoodleOS.Sidecar.Plugin (Call(..), Plugin(..), PluginError(..), failWith)
import NoodleOS.Sidecar.Protocol (protocolVersion)
import System.Posix.User (getEffectiveGroupID, getEffectiveUserID)
import Text.Read (readMaybe)


newtype Env = Env
  { targets :: TVar (Map Text Target)
  }

data Target = Target
  { host   :: Text
  , port   :: Int                    -- ^ where the machine's NFS listens
  , who    :: Who
  , root   :: Handle                 -- ^ the export's handle: "/"
  , most   :: Limits                 -- ^ of a read, and of a write
  , link   :: MVar (Maybe Link)      -- ^ made when needed
  }


newEnv :: IO Env
newEnv = Env <$> newTVarIO Map.empty


manifest :: Value
manifest = object
  [ "protocol" .= protocolVersion
  , "label"    .= ("NFS export" :: Text)
  , "icon"     .= ("bxs-hdd" :: Text)
  , "fields"   .=
      [ field "host"       "Server"     "nas.local, or an address" True
      , field "export"     "Export"     "/srv/files: the folder the server exports" True
      , field "uid"        "User id"    "the user to act as there, by number (default: the one noodleOS runs as)" False
      , field "gid"        "Group id"   "and the group (default: the one noodleOS runs as)" False
      , field "port"       "NFS port"   "default: as the server's port mapper says, or 2049" False
      , field "mount_port" "MOUNT port" "default: as the server's port mapper says" False
      ]
  , "supports" .= object [ "folders" .= True, "symlinks" .= True, "usage" .= True, "zip" .= False, "concurrent" .= True, "changes" .= False ]
  ]
  where
    field :: Text -> Text -> Text -> Bool -> Value
    field key label placeholder required = object [ "key" .= key, "label" .= label, "placeholder" .= placeholder, "required" .= required ]


plugin :: Env -> Plugin
plugin env = Plugin { manifest, concurrency = 16, handle = said . answerTo env }


-- | A target, with its connection: what every call is made with.
data On = On { target :: Target, wire :: Link }

answerTo :: Env -> Call -> IO Value
answerTo env c = case c.method of
  "target/open"  -> openTarget env c.params
  "target/close" -> do
    tid    <- param "target"
    closed <- atomically (stateTVar env.targets (\m -> (Map.lookup tid m, Map.delete tid m)))
    forM_ closed \t -> readMVar t.link >>= mapM_ hangUp
    pure Null
  "stat" -> within \on -> do
    path <- param "path"
    names <- namesOf path
    walk on False names >>= entry on names path . snd
  "list" -> within \on -> do
    path  <- param "path"
    names <- namesOf path
    (dir, _) <- folderAt on names
    found <- readDirectory on.wire on.target.who dir
    Aeson.toJSON <$> forM found \(name, _, a) -> entry on (names <> [name]) (child path name) a
  "read" -> within \on -> do
    offset <- fromMaybe 0 <$> optional "offset"
    len    <- optional "length"
    (h, a) <- param "path" >>= namesOf >>= walk on True
    when (a.kind == Directory) (failWith "invalid_path" "that's a folder")
    readBytes on h offset len c.send
    pure Null
  "write" -> within \on -> do
    (dir, name) <- param "path" >>= namesOf >>= inFolder on
    h <- create on.wire on.target.who dir name False
    truncate' on.wire on.target.who h
    writeBytes on h c.receive
    pure Null
  "newFile" -> within \on -> do
    path <- param "path"
    names <- namesOf path
    (dir, name) <- inFolder on names
    h <- create on.wire on.target.who dir name True
    getAttrs on.wire on.target.who h >>= entry on names path
  "newFolder" -> within \on -> do
    path <- param "path"
    names <- namesOf path
    (dir, name) <- inFolder on names
    h <- makeDirectory on.wire on.target.who dir name
    getAttrs on.wire on.target.who h >>= entry on names path
  "copyLink" -> within \on -> do
    (h, a) <- param "from" >>= namesOf >>= walk on False
    unless (a.kind == Link) (failWith "invalid_path" "not a link")
    to <- readLink on.wire on.target.who h
    (dir, name) <- param "to" >>= namesOf >>= inFolder on
    symlink on.wire on.target.who dir name to
    pure Null
  "move" -> within \on -> do
    moves <- param "moves" :: IO [(Text, Text)]
    forM_ moves \(from, to) -> do
      here  <- namesOf from
      there <- namesOf to
      unless (here == there) (move on here there)
    pure Null
  "rename" -> within \on -> do
    name <- param "name"
    when (T.null name || T.any (== '/') name || name `elem` [".", ".."]) (failWith "invalid_path" "not a name")
    here <- param "path" >>= namesOf
    when (null here) (failWith "denied" "that's the whole export")
    unless (last here == name) (move on here (init here <> [name]))
    pure Null
  "delete" -> within \on -> do
    (dir, name) <- param "path" >>= namesOf >>= inFolder on
    removeAll on dir name
    pure Null
  "usage" -> within \on -> do
    Space { total, free } <- space on.wire on.target.who on.target.root
    pure (object [ "used" .= (total - free), "total" .= total ])
  other -> failWith "unsupported" ("unknown method " <> other)
  where
    param :: FromJSON a => Text -> IO a
    param k = either (\e -> failWith "invalid_path" ("bad request: " <> T.pack e)) pure
      (parseEither (withObject "params" (.: Key.fromText k)) c.params)

    optional :: FromJSON a => Text -> IO (Maybe a)
    optional k = either (\e -> failWith "invalid_path" ("bad request: " <> T.pack e)) pure
      (parseEither (withObject "params" (.:? Key.fromText k)) c.params)

    -- With the target named, and its connection (made if there's none).
    within :: (On -> IO Value) -> IO Value
    within k = do
      tid <- param "target"
      t <- Map.lookup tid <$> readTVarIO env.targets >>= maybe (failWith "unavailable" "that target isn't open") pure
      wire <- linkOf t
      k On { target = t, wire }


------------------------------------------------------------
-- Paths

-- | "/a/b", as names. A path can't climb: only a link's can, in `walk`.
namesOf :: Text -> IO [Text]
namesOf path = do
  let names = filter (\n -> not (T.null n) && n /= ".") (T.splitOn "/" path)
  when (".." `elem` names) (failWith "invalid_path" "a path may not climb with ..")
  pure names


-- | What a path leads to: its handle, and what it is. Links on the way are
-- followed; the last name's too, if `through`. A link that leads above the
-- export, or round in circles, leads nowhere.
walk :: On -> Bool -> [Text] -> IO (Handle, Attrs)
walk on through names = do
  top <- getAttrs on.wire on.target.who on.target.root
  go (40 :: Int) [(on.target.root, top)] names
  where
    nowhere = failWith "not_found" ("no such file: /" <> T.intercalate "/" names)
    -- `above`: where the walk is, and every folder above it up to the export's top.
    go _ above [] = maybe nowhere pure (firstOf above)
    go budget above (name : rest)
      | name == "."  = go budget above rest
      | name == ".." = if length above > 1 then go budget (drop 1 above) rest else nowhere
      | otherwise = case above of
          (dir, a) : _ | a.kind == Directory -> do
            found@(h, attrs) <- lookup' on.wire on.target.who dir name
            if attrs.kind == Link && (through || not (null rest))
              then do
                when (budget == 0) nowhere
                to <- readLink on.wire on.target.who h
                when ("/" `T.isPrefixOf` to) nowhere
                go (budget - 1) above (filter (not . T.null) (T.splitOn "/" to) <> rest)
              else go budget (found : above) rest
          _ -> nowhere
    firstOf = \case
      (x : _) -> Just x
      []      -> Nothing


-- | The folder at a path.
folderAt :: On -> [Text] -> IO (Handle, Attrs)
folderAt on names = do
  found@(_, a) <- walk on True names
  unless (a.kind == Directory) (failWith "not_found" "not a folder")
  pure found


-- | The folder a path's last name is in, and that name: not the export itself.
inFolder :: On -> [Text] -> IO (Handle, Text)
inFolder on names = case reverse names of
  [] -> failWith "denied" "that's the whole export"
  name : up -> (, name) . fst <$> folderAt on (reverse up)


child :: Text -> Text -> Text
child dir name = case T.dropWhileEnd (== '/') dir of
  ""   -> "/" <> name
  dir' -> dir' <> "/" <> name


-- | A file as noodleOS is told of it. A link is shown as what it leads to,
-- or as broken.
entry :: On -> [Text] -> Text -> Attrs -> IO Value
entry on names path a
  | a.kind == Link = (try (said (walk on True names)) :: IO (Either PluginError (Handle, Attrs))) >>= \case
      Right (_, to) -> pure (described to "link")
      Left _        -> pure (described a "broken")
  | otherwise = pure (described a "none")
  where
    described :: Attrs -> Text -> Value
    described of' linked = object $
      [ "path" .= (if T.null path then "/" else path)
      , "type" .= (if of'.kind == Directory then "dir" else "file" :: Text)
      , "mime" .= (if of'.kind == Directory then "inode/directory" else TE.decodeUtf8Lenient (defaultMimeLookup path))
      , "link" .= linked
      , "mtime" .= of'.modified
      , "atime" .= of'.accessed
      ]
      <> [ "size" .= of'.size | of'.kind /= Directory ]


------------------------------------------------------------
-- Files

-- | A file's bytes from `offset`, at most `len` of them, handed over in order.
readBytes :: On -> Handle -> Word64 -> Maybe Word64 -> (BS.ByteString -> IO ()) -> IO ()
readBytes on h offset len send = loop offset len
  where
    loop at left = unless (left == Just 0) do
      let want = maybe on.target.most.readAtMost (fromIntegral . min (fromIntegral on.target.most.readAtMost)) left
      (got, end) <- read' on.wire on.target.who h at want
      unless (BS.null got) (send got)
      let n = fromIntegral (BS.length got)
      unless (end || BS.null got) (loop (at + n) (subtract n <$> left))


-- | Write a file from the pieces `next` gives, until it gives none, and have
-- the server keep it for good. A server that restarted meanwhile may have
-- lost some of it: said, not hidden.
writeBytes :: On -> Handle -> IO (Maybe BS.ByteString) -> IO ()
writeBytes on h next = do
  marks <- loop 0 []
  final <- commit on.wire on.target.who h
  unless (all (== final) marks) (failWith "unavailable" "the server restarted while the file was being written: write it again")
  where
    put at piece marks
      | BS.null piece = pure marks
      | otherwise = do
          (taken, mark) <- write on.wire on.target.who h at (BS.take on.target.most.writeAtMost piece)
          when (taken <= 0) (failWith "unavailable" "the server takes no more of the file")
          put (at + fromIntegral taken) (BS.drop taken piece) (if mark `elem` marks then marks else mark : marks)
    loop at marks = next >>= \case
      Nothing    -> pure marks
      Just piece -> put at piece marks >>= loop (at + fromIntegral (BS.length piece))


-- | What's at one path is at another now. NFS would replace what's there:
-- looked for first, and refused.
move :: On -> [Text] -> [Text] -> IO ()
move on here there = do
  (from, name)  <- inFolder on here
  (to, name2)   <- inFolder on there
  taken <- isJust <$> ifThere (lookup' on.wire on.target.who to name2)
  when taken (failWith "exists" (name2 <> " already exists"))
  rename on.wire on.target.who from name to name2


-- | Remove a name from a folder: a folder with everything in it first, a
-- link itself and not what it leads to.
removeAll :: On -> Handle -> Text -> IO ()
removeAll on dir name = do
  (h, a) <- lookup' on.wire on.target.who dir name
  if a.kind == Directory
    then do
      readDirectory on.wire on.target.who h >>= mapM_ \(inner, _, _) -> removeAll on h inner
      removeDirectory on.wire on.target.who dir name
    else remove on.wire on.target.who dir name


-- | A call whose answer may be that there's no such file: Nothing then.
ifThere :: IO a -> IO (Maybe a)
ifThere k = try k >>= \case
  Right a           -> pure (Just a)
  Left (NfsError 2) -> pure Nothing
  Left e            -> throwIO e


------------------------------------------------------------
-- Connections

-- | The target's connection: the one there is, or a new one if it ended.
linkOf :: Target -> IO Link
linkOf t = modifyMVar t.link \current -> do
  live <- maybe (pure False) alive current
  case current of
    Just l | live -> pure (current, l)
    _ -> do
      l <- dial t.host t.port
      pure (Just l, l)


openTarget :: Env -> Value -> IO Value
openTarget env params = do
  (tid, settings) <- either (\e -> failWith "invalid_path" ("bad request: " <> T.pack e)) pure
    (parseEither (withObject "params" \o -> (,) <$> o .: "target" <*> (o .: "config" >>= settingsOf)) params)
  uid <- maybe (fromIntegral <$> getEffectiveUserID) pure settings.uid
  gid <- maybe (fromIntegral <$> getEffectiveGroupID) pure settings.gid
  let who = Who { uid, gid }
      -- Where a service listens, as the machine's port mapper says, if it has one.
      asked program version = either (\(_ :: RpcError) -> Nothing) id <$> try (portOf settings.host program version)
  mountPort <- maybe (asked 100005 3) (pure . Just) settings.mountPort
    >>= maybe (failWith "invalid_path" "the server's port mapper doesn't say where its MOUNT service is: name its port (mount_port)") pure
  port <- maybe (fromMaybe 2049 <$> asked 100003 3) pure settings.port
  root <- mount settings.host mountPort who settings.export >>= \case
    Right h -> pure h
    Left 2  -> failWith "invalid_path" "the server exports no such folder"
    Left 13 -> failWith "denied" "the server doesn't export that folder to this machine (or wants calls from a port below 1024: export it `insecure`)"
    Left n  -> failWith "denied" ("the server won't give the export (MOUNT said " <> T.pack (show n) <> ")")
  wire <- dial settings.host port
  -- Look now: what's wrong is said here, not on first use.
  most <- (`orHangUp` wire) do
    top <- getAttrs wire who root
    unless (top.kind == Directory) (failWith "invalid_path" "that isn't a folder")
    Limits r w <- limits wire who root
    pure Limits { readAtMost = clamp r, writeAtMost = clamp w }
  link <- newMVar (Just wire)
  replaced <- atomically (stateTVar env.targets (\m -> (Map.lookup tid m, Map.insert tid Target { host = settings.host, port, who, root, most, link } m)))
  forM_ replaced \old -> readMVar old.link >>= mapM_ hangUp
  let name = fromMaybe settings.export (lastOf (filter (not . T.null) (T.splitOn "/" settings.export)))
  pure (object [ "name" .= name, "location" .= ("nfs://" <> settings.host <> settings.export) ])
  where
    lastOf xs = if null xs then Nothing else Just (last xs)
    -- A megabyte at once at most; a server that doesn't say gets 64 KiB.
    clamp n = if n <= 0 then 65536 else min n (1024 * 1024)
    orHangUp k wire = said k `catchAll` \e -> hangUp wire >> throwIO e
    catchAll :: IO a -> (PluginError -> IO a) -> IO a
    catchAll k h = try k >>= either h pure


data Settings = Settings
  { host      :: Text
  , export    :: Text
  , uid       :: Maybe Word32
  , gid       :: Maybe Word32
  , port      :: Maybe Int
  , mountPort :: Maybe Int
  }

settingsOf :: Value -> Parser Settings
settingsOf = withObject "config" \o -> do
  host   <- T.strip <$> o .: "host"
  export <- T.strip <$> o .: "export"
  when (T.null host || not ("/" `T.isPrefixOf` export)) (fail "host, and export (a path from /): both are needed")
  Settings host export <$> number o "uid" <*> number o "gid" <*> number o "port" <*> number o "mount_port"
  where
    -- (Settings sends every field as text; a config file may have a number.)
    number :: Integral a => Aeson.Object -> Text -> Parser (Maybe a)
    number o k = o .:? Key.fromText k >>= \case
      Nothing         -> pure Nothing
      Just (Number n) -> pure (Just (round n))
      Just (String s) | T.null (T.strip s) -> pure Nothing
                      | Just n <- (readMaybe (T.unpack (T.strip s)) :: Maybe Integer) -> pure (Just (fromIntegral n))
      Just _          -> fail (T.unpack k <> ": a number")


------------------------------------------------------------
-- Errors

-- | What went wrong, as noodleOS shows it.
said :: IO a -> IO a
said = handle rpc . handle nfs
  where
    rpc = \case
      Gone why     -> throwIO PluginError { kind = "unavailable", message = why }
      Rejected why -> throwIO PluginError { kind = "denied", message = why }
    nfs (NfsError status) = throwIO case status of
      1     -> PluginError "denied" "the server won't allow that"
      13    -> PluginError "denied" "the server won't allow that"
      30    -> PluginError "denied" "the export is read-only"
      2     -> PluginError "not_found" "no such file"
      20    -> PluginError "not_found" "not a folder"
      17    -> PluginError "exists" "that name is already taken"
      21    -> PluginError "invalid_path" "that's a folder"
      22    -> PluginError "invalid_path" "the server won't have that"
      63    -> PluginError "invalid_path" "that name is too long"
      28    -> PluginError "unavailable" "the disk is full"
      69    -> PluginError "unavailable" "the user's share of the disk is used up"
      66    -> PluginError "unavailable" "the folder isn't empty yet: someone put something in it"
      70    -> PluginError "unavailable" "the server no longer knows that file: it was moved or removed meanwhile"
      10008 -> PluginError "unavailable" "the server is busy: try again in a while"
      _     -> PluginError "internal" ("the server refused (NFS error " <> T.pack (show status) <> ")")
