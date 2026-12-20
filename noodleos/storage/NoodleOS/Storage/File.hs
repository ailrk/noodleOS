{-# LANGUAGE AllowAmbiguousTypes #-}
{-# LANGUAGE ConstraintKinds #-}
{-# LANGUAGE KindSignatures #-}
{-# LANGUAGE MultiParamTypeClasses #-}
{-# LANGUAGE MultiWayIf #-}
{-# LANGUAGE NamedFieldPuns #-}
-- |
-- Maintainer  :  jimmy@ailrk.com
-- Copyright   :  (c) 2025-present Jinyang yao
--
-- File system storage backend.
--
-- === Cache
-- We use a simple cache aside strategy.
-- when reading data, we first try to read from the cache. if it's a miss, we then
-- perform the full read, then cache the result.
-- When updating, we first delete the cache, then write the full update.
module NoodleOS.Storage.File where

import NoodleOS.Prelude
import NoodleOS.Storage.Changes (Change(..), Stamp)
import Data.Map.Strict qualified as Map
import Data.Set qualified as Set
import UnliftIO.STM (checkSTM)
import System.Posix.Files qualified as Posix
import System.FSNotify qualified as FSNotify
import Cache.Key (CacheKey, SomeCacheKey (..))
import Data.Zip qualified as Zip
import Conduit (ConduitT, ResourceT, (.|), runResourceT)
import Conduit qualified
import Control.Service.Cache (MonadCache(..))
import Control.Service.LockManager qualified as LockManager
import Data.ByteString qualified as B
import Data.ByteString.Builder (Builder)
import Data.ByteString.Builder qualified as BB
import Data.ClientPath (AbsPath(..), Root(..), withinRoot)
import Data.ClientPath (validateAbsPath)
import Data.Conduit.Binary qualified as Conduit
import Data.File (File (..), FileInfo, FileType (..), FileWithContent, FileContent (..), IsLink (..))
import Data.List (sort)
import NoodleOS.Error (NoodleOSError(..), Error' (..))
import NoodleOS.Storage (MonadStorage, invalidFileName)
import NoodleOS.Storage.CacheKey (CacheKind, storageKey)
import Log (logAttention, logAttention_)
import Network.Mime (defaultMimeLookup)
import Prelude hiding (read, writeFile)
import System.FilePath ((</>), makeRelative, takeDirectory, takeFileName, dropTrailingPathSeparator)
import System.IO.Error (isDoesNotExistError, ioeGetErrorType)
import GHC.IO.Exception (IOErrorType (UnsupportedOperation), IOException)
import System.IO (openTempFile)
import UnliftIO (withFile, IOMode (..), hClose, tryAny, withTempFile)
import UnliftIO.Async (pooledForConcurrentlyN)
import UnliftIO.Directory (doesDirectoryExist, pathIsSymbolicLink, removeFile, getModificationTime, doesPathExist, doesFileExist, createDirectoryIfMissing, renameFile, renamePath, copyFile, copyPermissions, listDirectory, removeDirectoryRecursive, removeDirectoryLink, getTemporaryDirectory, canonicalizePath, getSymbolicLinkTarget, createFileLink, createDirectoryLink)
import Control.Concurrent (threadDelay)


-- | Whether a path, with every symlink resolved, is inside the root. This is
-- what decides whether the server may follow it (read, write, list, enter).
-- Works for paths that don't exist yet: the existing part is resolved.
resolvesWithinRoot :: MonadStorage m => Root -> AbsPath -> m Bool
resolvesWithinRoot (Root (AbsPath root)) (AbsPath path) = do
  realRoot <- canonicalizePath root
  realPath <- canonicalizePath path
  pure (withinRoot (Root (AbsPath realRoot)) (AbsPath realPath))


-- | Where a path really is, as a path under the root again: symlinks
-- followed (also when the root itself is reached through one). A path that
-- leads outside the root stays as resolved: nothing is granted there.
resolveInRoot :: MonadStorage m => Root -> AbsPath -> m AbsPath
resolveInRoot (Root (AbsPath root)) (AbsPath path) = do
  realRoot <- canonicalizePath root
  realPath <- canonicalizePath path
  pure . AbsPath $
    if withinRoot (Root (AbsPath realRoot)) (AbsPath realPath)
      then case makeRelative realRoot realPath of { "." -> root; rel -> root </> rel }
      else realPath


-- | Whether the folder a path lives in, with symlinks resolved, is inside the
-- root. Enough for operations on the entry itself (delete, rename, move), which
-- don't follow it: a symlink pointing outside can still be deleted.
parentWithinRoot :: MonadStorage m => Root -> AbsPath -> m Bool
parentWithinRoot root (AbsPath path) = resolvesWithinRoot root (AbsPath (takeDirectory (dropTrailingPathSeparator path)))


validateFileName :: MonadStorage m => String -> m ()
validateFileName name = for_ (invalidFileName name) \why -> throwIO (NoodleOSError InvalidPath why)




-- | Keyed by absolute path alone (see NoodleOS.Storage.CacheKey).
createCacheKey :: forall s a . CacheKind s a => Builder -> CacheKey a
createCacheKey = storageKey @s "fs" []


-- | A file's type: by its name, else by how it starts. `plain`: it's a
-- plain file. Nothing else is opened: a pipe waits for someone to write to
-- it, a device does what it does when read.
getMimetype :: MonadIO m => AbsPath -> Bool -> m ByteString
getMimetype path plain = do
  let ext = defaultMimeLookup (txt_pack (coerce path))
  if ext /= "application/octet-stream" || not plain
    then pure ext
    else do
      header <- liftIO $ tryIO $ withFile (coerce path) ReadMode (`B.hGet` 512)
      pure $ case header of
        Left  _  -> ext
        Right bs -> sniffMimetype bs `orElse` ext
  where
    orElse x fallback = if x == "application/octet-stream" then fallback else x


sniffMimetype :: ByteString -> ByteString
sniffMimetype bs
  -- images
  | "\x89PNG\r\n\x1a\n"   `bs_isPrefixOf` bs                        = "image/png"
  | "\xFF\xD8\xFF"        `bs_isPrefixOf` bs                        = "image/jpeg"
  | "GIF87a"              `bs_isPrefixOf` bs                        = "image/gif"
  | "GIF89a"              `bs_isPrefixOf` bs                        = "image/gif"
  | "RIFF"                `bs_isPrefixOf` bs
      && "WEBP"           `bs_isInfixOf`  bs_take 12 bs             = "image/webp"
  | "BM"                  `bs_isPrefixOf` bs                        = "image/bmp"
  | "\x00\x00\x01\x00"    `bs_isPrefixOf` bs                        = "image/x-icon"
  | "\x00\x00\x00\x0C\x6A\x50\x20\x20" `bs_isPrefixOf` bs           = "image/jp2"
  | "II\x2A\x00"          `bs_isPrefixOf` bs                        = "image/tiff"
  | "MM\x00\x2A"          `bs_isPrefixOf` bs                        = "image/tiff"
  -- documents
  | "%PDF"                `bs_isPrefixOf` bs                        = "application/pdf"
  -- archives
  | "PK\x03\x04"          `bs_isPrefixOf` bs                        = "application/zip"
  | "\x1f\x8b"            `bs_isPrefixOf` bs                        = "application/gzip"
  | "BZh"                 `bs_isPrefixOf` bs                        = "application/x-bzip2"
  | "\xFD7zXZ\x00"        `bs_isPrefixOf` bs                        = "application/x-xz"
  | "7z\xBC\xAF\x27\x1C"  `bs_isPrefixOf` bs                        = "application/x-7z-compressed"
  | "Rar!\x1A\x07"        `bs_isPrefixOf` bs                        = "application/vnd.rar"
  -- audio
  | "ID3"                 `bs_isPrefixOf` bs                        = "audio/mpeg"
  | "\xFF\xFB"            `bs_isPrefixOf` bs                        = "audio/mpeg"
  | "\xFF\xF3"            `bs_isPrefixOf` bs                        = "audio/mpeg"
  | "\xFF\xF2"            `bs_isPrefixOf` bs                        = "audio/mpeg"
  | "OggS"                `bs_isPrefixOf` bs                        = "audio/ogg"
  | "fLaC"                `bs_isPrefixOf` bs                        = "audio/flac"
  | "RIFF"                `bs_isPrefixOf` bs                        = "audio/wav"
  -- video
  | "\x1aE\xDF\xA3"       `bs_isPrefixOf` bs                        = "video/webm"
  | "ftyp"                `bs_isInfixOf`  bs_take 12 bs             = "video/mp4"
  -- text heuristic: all bytes are printable ASCII or common whitespace
  | isLikelyText bs                                                 = "text/plain"
  | otherwise                                                       = "application/octet-stream"
  where
    isLikelyText chunk =
      let sample = bs_take 512 chunk
       in not (bs_null sample) && bs_all (\w -> w >= 9 && w <= 126 || w >= 128) sample


get :: MonadStorage m => AbsPath -> m FileInfo
get path = do
  mCached <- cacheLookup cacheKey
  case mCached of
    Just cached -> do
      pure cached
    Nothing -> do
      -- Asked of the system once, and once more for what a link leads to.
      itself <- liftIO (tryIO (Posix.getSymbolicLinkStatus (coerce path)))
      led    <- case itself of
        Right st | Posix.isSymbolicLink st -> liftIO (tryIO (Posix.getFileStatus (coerce path)))
        other                              -> pure other
      file <- case (itself, led) of
        (Right link, Right st) -> do
          mimetype <- getMimetype path (Posix.isRegularFile st)
          pure File
            { path     = path
            , size     = Just (fromIntegral (Posix.fileSize st))
            , mtime    = Just (time_posixToUTC (Posix.modificationTimeHiRes st))
            , atime    = Just (time_posixToUTC (Posix.accessTimeHiRes st))
            , mimetype = mimetype
            , isLink   = if Posix.isSymbolicLink link then Link else NotLink
            , content  = if Posix.isDirectory st then Dir else Regular
            }
        -- A link that leads nowhere.
        (Right _, Left _) -> pure File
          { path = path, size = Nothing, mtime = Nothing, atime = Nothing
          , mimetype = "inode/symlink", isLink = BrokenLink, content = Regular }
        (Left _, _) -> do
          logAttention_ (txt_pack ("[97zcsm] get: invalid path" ++ show path))
          throwIO (NoodleOSError InvalidPath "get: invalid path")
      cacheInsert cacheKey cacheDeps cacheTTL file
      pure file
  where
    cacheKey  = createCacheKey @"file" @FileInfo (coerce BB.string8 path)
    cacheDeps = [ SomeCacheKey (createCacheKey @"dir" @[FileInfo] (BB.string8 (coerce takeDirectory path))) ]
    cacheTTL  = Just (time_fromSeconds 10)


isDirectory :: MonadStorage m => AbsPath -> m Bool
isDirectory filePath = do
  mCached <- cacheLookup cacheKey
  case mCached of
    Just (File { content = Dir }) -> pure True
    Just _                        -> pure False
    Nothing -> do
      pathExists <- doesPathExist (coerce filePath)
      dirExists  <- doesDirectoryExist (coerce filePath)
      result     <- if not pathExists then pure False else pure dirExists
      pure result
  where
    cacheKey = createCacheKey @"file" @FileInfo (coerce BB.string8 filePath)


doesExist :: MonadStorage m => AbsPath -> m Bool
doesExist filePath = liftIO $ doesPathExist (coerce filePath)




readStream :: MonadStorage m => FileInfo -> Maybe Integer -> Maybe Integer -> m (ConduitT () ByteString (ResourceT IO) ())
readStream File{ path = AbsPath path } mOffset mCount = pure $ Conduit.sourceFileRange path mOffset mCount


newFolder :: MonadStorage m => AbsPath -> m FileInfo
newFolder path = do
  let dir = coerce takeDirectory path
  exists <- doesFileExist (coerce path)
  when exists do
    logAttention "[vd9fdz] path doesn't exists:" path
    throwIO (NoodleOSError FileExists "Folder already exists")

  createDirectoryIfMissing True (coerce path)

  forgetListing dir

  file <- get path

  pure file


new :: MonadStorage m => AbsPath -> m FileInfo
new path = do
  let dir = coerce takeDirectory path
  exists   <- doesFileExist (coerce path)
  when exists do
    logAttention "[9sc453] path doesn't exists:" path
    throwIO (NoodleOSError FileExists "File already exists")
  withFile (coerce path) ReadWriteMode (\_ -> pure ())

  forgetListing dir

  file <- get path

  pure file


write :: MonadStorage m => FileWithContent -> m ()
write File{ content, path = path } = do
  case content of
    FileContentRaw bytes -> go \_ h -> do liftIO $ B.hPut h bytes
    FileContentConduit conduit -> do
      go \p h -> do
        hClose h -- close the handle, sinkFile will create a handle for itself.
        liftIO . runResourceT . Conduit.runConduit
          $ conduit
          .| Conduit.sinkFile p
    FileContentDir _ -> pure ()
    FileContentNull -> pure ()
  where
    -- Write to a temp file next to the target, then rename it over the target,
    -- so readers never see a half-written file. A symlink is written through
    -- (its target is replaced, the link stays). The temp file gets the
    -- target's permissions; a new file first gets created the normal way, so
    -- it has the system's default permissions rather than the temp file's 600.
    go performWrite = do
      LockManager.withLock (LockManager.mkLockKey path) do
        isLink <- isSymlink path
        real   <- if isLink then canonicalizePath (coerce path) else pure (coerce path)
        fileExists <- doesFileExist real
        unless fileExists do
          liftIO (B.writeFile real "")
        let dir  = takeDirectory real
            name = takeFileName real
        withTempFile dir name \tempFile h -> do
          _ <- performWrite tempFile h
          copyPermissions real tempFile
          renameFile tempFile real
        for_ [coerce path, real] forget


mv :: MonadStorage m => [(AbsPath, AbsPath)] -> m ()
mv [] = throwIO (NoodleOSError CopyError "Nothing to copy")
mv cpPairs = do
  let pairs = sort cpPairs
  forConcurrently_ pairs \(src, dst) -> do
    let locks = if src == dst -- Dedup
                   then [LockManager.mkLockKey src]
                   else (fmap LockManager.mkLockKey [src, dst])
    LockManager.withLocks locks do
      -- A rename moves files, folders and symlinks as they are. Only across
      -- filesystems (where rename can't work) do we copy and delete.
      moved <- tryIO (renamePath (coerce src) (coerce dst))
      case moved of
        Right () -> pure ()
        Left e | isUnsupportedOperation e -> do
          copyEntry src dst
          delete' src
        Left e -> throwIO e
      for_ [src, dst] (forgetListing . coerce takeDirectory)


rename :: MonadStorage m => AbsPath -> String -> m ()
rename oldPath newName = do
  let dir     = coerce takeDirectory oldPath
      oldName = coerce takeFileName oldPath

  when (oldName == newName) do
    throwIO (NoodleOSError FileExists "Can't rename to itself")

  validateFileName newName

  LockManager.withLock (LockManager.mkLockKey oldPath) do
    newPath <- validateAbsPath (dir </> newName) (NoodleOSError InvalidPath ("<redacted>/" <> newName))
    LockManager.withLock (LockManager.mkLockKey newPath) do
      oldExists <- entryExists oldPath
      when (not oldExists) do
        throwIO (NoodleOSError InvalidPath ("Can't find <redacted>/" <> coerce oldName))

      newExists <- entryExists newPath
      when newExists do
        throwIO (NoodleOSError FileExists ("<redacted>/" <> coerce newName <> " already exists"))

      for_ [newPath, oldPath] (forget . coerce)

      renamePath (coerce oldPath) (coerce newPath)


-- | Copy a file, folder or symlink to dst. Folders are copied recursively;
-- symlinks are copied as symlinks and never followed, so a copy can't pull in
-- files from outside the root or loop forever on a link back up the tree.
-- Callers are responsible for locking src and dst.
copyEntry :: MonadStorage m => AbsPath -> AbsPath -> m ()
copyEntry src dst = do
  isLink <- isSymlink src
  isDir  <- doesDirectoryExist (coerce src)
  if | isLink    -> copyLink src dst
     | isDir     -> do
         createDirectoryIfMissing True (coerce dst)
         names <- listDirectory (coerce src)
         for_ names \name -> copyEntry (AbsPath (coerce src </> name)) (AbsPath (coerce dst </> name))
     | otherwise -> copyFile (coerce src) (coerce dst)


-- | Make dst a symlink with the same target as the symlink src.
copyLink :: MonadStorage m => AbsPath -> AbsPath -> m ()
copyLink (AbsPath src) (AbsPath dst) = do
  target  <- getSymbolicLinkTarget src
  toDir   <- doesDirectoryExist src
  if toDir then createDirectoryLink target dst else createFileLink target dst
  forgetListing (takeDirectory dst)


-- | Whether a path is a symlink (False if it doesn't exist).
isSymlink :: MonadStorage m => AbsPath -> m Bool
isSymlink (AbsPath p) = pathIsSymbolicLink p `catch` \(_ :: IOException) -> pure False


-- | Whether anything is at the path, including a broken symlink.
entryExists :: MonadStorage m => AbsPath -> m Bool
entryExists path = (||) <$> doesPathExist (coerce path) <*> isSymlink path


delete :: MonadStorage m => AbsPath -> m ()
delete path = LockManager.withLock (LockManager.mkLockKey path) do delete' path


delete' :: MonadStorage m => AbsPath -> m ()
delete' path = do
  isLink     <- isSymlink path
  fileExists <- doesFileExist (coerce path)
  dirExists  <- doesDirectoryExist (coerce path)
  if
     -- A symlink (even a broken one, or one to a folder) is removed itself;
     -- its target is never touched.
     | isLink && dirExists -> withRetry (removeDirectoryLink (coerce path))
     | isLink              -> withRetry (removeFile (coerce path))
     | fileExists          -> withRetry (removeFile (coerce path))
     | dirExists           -> withRetry (removeDirectoryRecursive (coerce path))
     | otherwise           -> pure ()
  forget (coerce path)
  where
    withRetry action = go (0 :: Int)
      where
        go n = do
          result <- tryIO action
          case result of
            Right _                        -> pure ()
            Left e | isDoesNotExistError e -> pure ()
            Left _ | n < 3                -> do
              liftIO (threadDelay (50000 * 2 ^ n))
              go (n + 1)
            Left e                         -> throwIO e


ls :: MonadStorage m => AbsPath -> m [FileInfo]
ls path = do
  mCached <- cacheLookup cacheKey
  case mCached of
    Just cached -> pure cached
    Nothing -> do
      exists <- doesDirectoryExist (coerce path)
      unless exists do
        logAttention "[idvdxa] dir doesn't exists:" path
        throwIO (NoodleOSError InvalidDir "Can't list, not a directory")
      -- (Not withCurrentDirectory: the working directory is shared by every
      -- thread of the server.)
      names <- listDirectory (coerce path)
      -- A few at a time: a thread for each of a folder's 100,000 files is 100,000 stacks.
      files <- pooledForConcurrentlyN 16 names \name -> get (AbsPath (coerce path </> name))
      -- (Nothing it depends on is named: what changes a file forgets its folder's listing, see `forget`.)
      cacheInsert cacheKey [] cacheTTL files
      pure files
  where
    cacheKey = createCacheKey @"dir" @[FileInfo] (coerce BB.string8 path)
    cacheTTL = Just (time_fromSeconds 10)


-- | Tell of every change in the folders of `open` (those someone is looking
-- at), however it's made, for as long as this runs: each is watched while
-- it's among them, and let go of when it no longer is. So what's watched is
-- a few folders, however large the tree; the rest is kept up with by its
-- folders' stamps (`stamp`). What was kept of a changed path is forgotten
-- first: the listing that follows is the folder as it is.
watch :: MonadStorage m => STM (Set AbsPath) -> (Change -> m ()) -> m ()
watch open tell = withRunInIO \run -> FSNotify.withManager \manager -> do
  let heed event = run do
        let path = FSNotify.eventPath event
        forget path
        tell (Dirty (AbsPath (takeDirectory path)))
      -- A folder that can't be watched (it's gone, there are no more watches
      -- to be had) is kept as if it were: it isn't tried again and again.
      start (AbsPath dir) = either (const (pure ())) id <$> tryAny (FSNotify.watchDir manager dir (const True) heed)
      wanted = Set.take watchAtMost <$> open
      -- `watched`: each folder watched, and how to stop watching it.
      follow watched = do
        now <- atomically (wanted >>= \w -> w <$ checkSTM (w /= Map.keysSet watched))
        sequence_ (Map.withoutKeys watched now)
        started <- traverse start (Map.fromSet id (now `Set.difference` Map.keysSet watched))
        follow (Map.restrictKeys watched now <> started)
  follow Map.empty


-- | The most folders of one target watched at once.
watchAtMost :: Int
watchAtMost = 2048


-- | A folder's stamp: when it was last changed, which it is whenever
-- something is put in it, taken out of it or renamed in it. (Not when a file
-- in it is written to: that's still the same folder of the same names.)
--
-- One changed a moment ago says so: something else may yet happen to it
-- within the time its clock tells apart, and leave the same stamp. Its stamp
-- is then one it won't have when looked at later, and it's listed once more.
-- What was cached of the folder is forgotten: its listing is about to be read.
stamp :: MonadStorage m => AbsPath -> m (Maybe Stamp)
stamp (AbsPath dir) = do
  forgetListing dir
  changed <- tryAny (liftIO (getModificationTime dir))
  now     <- liftIO time_now
  pure case changed of
    Left _ -> Nothing
    Right at
      | now `time_diff` at < 2 -> Just ("unsettled " <> txt_show at)
      | otherwise              -> Just (txt_show at)


-- | Forget what was cached of a path that's no longer what it was: itself,
-- its own listing if it's a folder, and the listing of the folder it's in
-- (and with that, what was cached of everything in that folder: each
-- depends on it).
forget :: MonadStorage m => FilePath -> m ()
forget path = do
  cacheDelete (SomeCacheKey (createCacheKey @"file" @FileInfo (BB.string8 path)))
  for_ [path, takeDirectory path] forgetListing


forgetListing :: MonadStorage m => FilePath -> m ()
forgetListing dir = cacheDelete (SomeCacheKey (createCacheKey @"dir" @[FileInfo] (BB.string8 dir)))


-- | Callers check the path against the root (see NoodleOS.Session).
download :: MonadStorage m => AbsPath -> m (ConduitT () ByteString (ResourceT IO) ())
download path = do
  file <- get path

  case file.isLink of
    BrokenLink -> throwIO (NoodleOSError InvalidPath "broken link")
    _          -> pure ()

  case file.content of
    Regular    -> readStream file Nothing Nothing
    Dir     -> do
      zipPath <- liftIO do
        tempDir <- getTemporaryDirectory >>= canonicalizePath
        (p, h)  <- openTempFile tempDir "DXXXXXX.zip"
        hClose h
        pure p

      onException
        (liftIO $ Zip.packDir zipPath (coerce path))
        (removeFile zipPath)

      pure $
        Conduit.bracketP
          (pure ())
          (\_ -> removeFile zipPath)
          (\_ -> Conduit.sourceFile zipPath)


--
-- | Helpers
--

-- | A rename across filesystems (EXDEV) fails with UnsupportedOperation.
isUnsupportedOperation :: IOException -> Bool
isUnsupportedOperation e = ioeGetErrorType e == UnsupportedOperation
