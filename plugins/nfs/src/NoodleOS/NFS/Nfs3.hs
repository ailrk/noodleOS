-- | NFS version 3 (RFC 1813): its procedures, each a call (NoodleOS.NFS.Rpc)
-- with its arguments built and its answer read. A file is known by a handle
-- the server gives: the export's, from the server's MOUNT service, and from
-- there each name's, looked up in its folder's.
module NoodleOS.NFS.Nfs3
  ( Handle
  , Attrs(..)
  , Kind(..)
  , NfsError(..)
  , mount
  , getAttrs
  , lookup'
  , readLink
  , readDirectory
  , read'
  , write
  , commit
  , create
  , makeDirectory
  , symlink
  , remove
  , removeDirectory
  , rename
  , truncate'
  , Limits(..)
  , limits
  , Space(..)
  , space
  ) where

import Control.Exception (Exception, bracket, throwIO, try)
import Data.ByteString (ByteString)
import Data.ByteString qualified as BS
import Data.ByteString.Builder (Builder)
import Data.Text (Text)
import Data.Text.Encoding qualified as TE
import Data.Text.Encoding.Error qualified as TE
import Data.Time.Clock (UTCTime)
import Data.Time.Clock.POSIX (posixSecondsToUTCTime)
import Data.Word (Word32, Word64)
import NoodleOS.NFS.Rpc
import NoodleOS.Sidecar.Get


type Handle = ByteString     -- ^ what the server knows a file by: up to 64 bytes, its own business

data Kind = File | Directory | Link | Other
  deriving (Show, Eq)

data Attrs = Attrs
  { kind     :: Kind
  , size     :: Integer
  , modified :: UTCTime
  , accessed :: UTCTime
  } deriving (Show, Eq)


-- | The server said no: NFS's status (RFC 1813, 2.6).
newtype NfsError = NfsError Word32
  deriving Show

instance Exception NfsError


------------------------------------------------------------
-- Calls

-- | The handle of an export, from the machine's MOUNT service (at a port).
-- Left: MOUNT's own status, when it won't give it.
mount :: Text -> Int -> Who -> Text -> IO (Either Word32 Handle)
mount host port who export = bracket (dial host port) hangUp \link -> do
  answer <- call link who 100005 3 1 (string (TE.encodeUtf8 export))
  decoded answer (getUint32 >>= \status -> if status == 0 then Right <$> getOpaque else pure (Left status))


-- | A call to NFS itself, whose answer starts with a status: what follows
-- it, read, if the status is 0.
nfs :: Link -> Who -> Word32 -> Builder -> Get a -> IO a
nfs link who procedure arguments result = do
  answer <- call link who 100003 3 procedure arguments
  decoded answer ((,) <$> getUint32 <*> rest) >>= \case
    (0, body)   -> decoded body result
    (status, _) -> throwIO (NfsError status)

decoded :: ByteString -> Get a -> IO a
decoded answer g = maybe (throwIO (Rejected "the server answered with something that isn't NFS")) pure (run answer g)


getAttrs :: Link -> Who -> Handle -> IO Attrs
getAttrs link who h = nfs link who 1 (opaque h) attrs


-- | A name in a folder: its handle, and what it is.
lookup' :: Link -> Who -> Handle -> Text -> IO (Handle, Attrs)
lookup' link who dir name = do
  (h, known) <- nfs link who 3 (opaque dir <> name' name) ((,) <$> getOpaque <*> getOptional attrs)
  (h,) <$> maybe (getAttrs link who h) pure known


-- | Where a link leads, as it's written.
readLink :: Link -> Who -> Handle -> IO Text
readLink link who h = nfs link who 5 (opaque h) (getOptional attrs *> (text <$> getOpaque))


-- | Everything in a folder (but "." and ".."), each with its handle and what
-- it is. Asked for all at once (READDIRPLUS); of a server that can't, the
-- names are asked for, and then each of them looked up.
readDirectory :: Link -> Who -> Handle -> IO [(Text, Handle, Attrs)]
readDirectory link who dir = try (listed 17 (uint32 8192) ((,) <$> getOptional attrs <*> getOptional getOpaque)) >>= \case
  Right entries           -> mapM complete entries
  Left (NfsError 10004)   -> listed 16 mempty (pure (Nothing, Nothing)) >>= mapM complete
  Left e                  -> throwIO e
  where
    -- Some at a time: each answer says where the next starts (its last entry's cookie).
    listed procedure room more = go 0 0
      where
        go cookie verifier = do
          (verifier', entries, done) <- nfs link who procedure (opaque dir <> uint64 cookie <> uint64 verifier <> room <> uint32 65536) do
            _ <- getOptional attrs
            (,,) <$> getUint64 <*> list <*> getBool
          let here = [ (name, known) | (name, _, known) <- entries, name /= ".", name /= ".." ]
          case reverse entries of
            (_, next, _) : _ | not done -> (here <>) <$> go next verifier'
            _ -> pure here
        -- Entries, each said to follow by a flag before it.
        list = getBool >>= \another -> if not another then pure [] else do
          entry <- (,,) <$> (getUint64 *> (text <$> getOpaque)) <*> getUint64 <*> more
          (entry :) <$> list
    -- A server may leave out an entry's handle or attributes: asked for then.
    complete (name, known) = case known of
      (Just a, Just h)  -> pure (name, h, a)
      (Nothing, Just h) -> (name, h,) <$> getAttrs link who h
      (_, Nothing)      -> (\(h, a) -> (name, h, a)) <$> lookup' link who dir name


-- | At most `count` bytes of a file from `offset`, and whether that's its end.
read' :: Link -> Who -> Handle -> Word64 -> Int -> IO (ByteString, Bool)
read' link who h offset count = nfs link who 6 (opaque h <> uint64 offset <> uint32 (fromIntegral count)) do
  _ <- getOptional attrs
  _count <- getUint32
  end <- getBool
  (, end) <$> getOpaque


-- | Write bytes at an offset, not yet for good (`commit` does that): how
-- many were taken, and the server's mark for this run of it.
write :: Link -> Who -> Handle -> Word64 -> ByteString -> IO (Int, Word64)
write link who h offset piece = nfs link who 7 (opaque h <> uint64 offset <> uint32 (fromIntegral (BS.length piece)) <> uint32 0 <> opaque piece) do
  changed
  count <- fromIntegral <$> getUint32
  _committed <- getUint32
  (count,) <$> getUint64


-- | What was written to a file is kept for good; the server's mark. If it
-- isn't the one the writes got, the server restarted between, and may have
-- lost some of them.
commit :: Link -> Who -> Handle -> IO Word64
commit link who h = nfs link who 21 (opaque h <> uint64 0 <> uint32 0) (changed *> getUint64)


-- | Make an empty file in a folder, where no such name is (`fresh`), or
-- whether or not one is (then it's kept as it is).
create :: Link -> Who -> Handle -> Text -> Bool -> IO Handle
create link who dir name fresh = nfs link who 8 (opaque dir <> name' name <> uint32 (if fresh then 1 else 0) <> settings (Just 0o644)) made >>= orLookup link who dir name

makeDirectory :: Link -> Who -> Handle -> Text -> IO Handle
makeDirectory link who dir name = nfs link who 9 (opaque dir <> name' name <> settings (Just 0o755)) made >>= orLookup link who dir name

-- | Make a link in a folder, leading where `to` says.
symlink :: Link -> Who -> Handle -> Text -> Text -> IO ()
symlink link who dir name to = () <$ nfs link who 10 (opaque dir <> name' name <> settings Nothing <> string (TE.encodeUtf8 to)) made

-- | What making something answers: its handle, if the server says.
made :: Get (Maybe Handle)
made = getOptional getOpaque <* getOptional attrs <* changed

orLookup :: Link -> Who -> Handle -> Text -> Maybe Handle -> IO Handle
orLookup link who dir name = maybe (fst <$> lookup' link who dir name) pure


remove :: Link -> Who -> Handle -> Text -> IO ()
remove link who dir name = nfs link who 12 (opaque dir <> name' name) changed

-- | Remove a folder with nothing in it.
removeDirectory :: Link -> Who -> Handle -> Text -> IO ()
removeDirectory link who dir name = nfs link who 13 (opaque dir <> name' name) changed

-- | A name in a folder is another name in another folder now. What had
-- that name is replaced: whoever minds looks first.
rename :: Link -> Who -> Handle -> Text -> Handle -> Text -> IO ()
rename link who from name to name2 = nfs link who 14 (opaque from <> name' name <> opaque to <> name' name2) (changed *> changed)

-- | Empty a file.
truncate' :: Link -> Who -> Handle -> IO ()
truncate' link who h = nfs link who 2 (opaque h <> uint32 0 <> uint32 0 <> uint32 0 <> uint32 1 <> uint64 0 <> uint32 0 <> uint32 0 <> uint32 0) changed


-- | The most the server reads and writes at once.
data Limits = Limits { readAtMost :: Int, writeAtMost :: Int }

limits :: Link -> Who -> Handle -> IO Limits
limits link who h = nfs link who 19 (opaque h) do
  _ <- getOptional attrs
  readAtMost <- fromIntegral <$> getUint32
  _ <- getUint32 *> getUint32
  writeAtMost <- fromIntegral <$> getUint32
  pure Limits { readAtMost, writeAtMost }


-- | The size of the file system an export is on, in bytes, and what of it
-- is free to whoever asks.
data Space = Space { total :: Integer, free :: Integer }

space :: Link -> Who -> Handle -> IO Space
space link who h = nfs link who 18 (opaque h) do
  _ <- getOptional attrs
  total <- fromIntegral <$> getUint64
  _free <- getUint64
  free <- fromIntegral <$> getUint64
  pure Space { total, free }


------------------------------------------------------------
-- XDR, as NFS uses it

name' :: Text -> Builder
name' = string . TE.encodeUtf8

text :: ByteString -> Text
text = TE.decodeUtf8With TE.lenientDecode

-- | What a new thing is to be like: its mode, if given, and nothing else said.
settings :: Maybe Word32 -> Builder
settings mode = maybe (uint32 0) (\m -> uint32 1 <> uint32 m) mode <> uint32 0 <> uint32 0 <> uint32 0 <> uint32 0 <> uint32 0

-- | fattr3: what a file is.
attrs :: Get Attrs
attrs = do
  kind <- (\case { 1 -> File; 2 -> Directory; 5 -> Link; _ -> Other }) <$> getUint32
  _ <- bytes 16                      -- mode, links, uid, gid
  size <- fromIntegral <$> getUint64
  _ <- bytes 32                      -- used, device, file system, file id
  accessed <- time
  modified <- time
  _changed <- time
  pure Attrs { kind, size, modified, accessed }
  where time = (\s ns -> posixSecondsToUTCTime (fromIntegral s + fromIntegral ns / 1000000000)) <$> getUint32 <*> getUint32

-- | wcc_data: what a folder (or file) was like before and after a change. Not used here.
changed :: Get ()
changed = () <$ getOptional (bytes 24) <* getOptional attrs
