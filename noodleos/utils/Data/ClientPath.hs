{-# LANGUAGE BangPatterns #-}
{-# LANGUAGE PatternSynonyms #-}
{-# LANGUAGE ViewPatterns #-}
{-# LANGUAGE DataKinds #-}
-- |
-- Maintainer  :  jimmy@ailrk.com
-- Copyright   :  (c) 2025-present Jinyang yao
--
-- Conceal the full absolute path by splitting a absolute path into
-- prefix part and the client part, the client part can be rendered safely in the frontend.
-- ClientPath is percent encoded, the frontend code can safely display it in the UI.
-- When the server receives a ClientPath, it will restore it to normal path by first decode
-- the percent encoding, then append the prefix prefix.
--
-- ClientPath is unique within a directory.
--
-- Note: S3 path is already absolute and fully qualified. Because prefix of S3 bucket is always "",
-- client path acts like a noop.
module Data.ClientPath
  ( ClientPath(..)
  , RawClientPath(..)
  , AbsPath(AbsPath)
  , packed
  , Root(..)
  , (<./>)
  , newAbsPath
  , toClientPath
  , fromClientPath
  , toRawClientPath
  , fromRawClientPath
  , withinRoot
  , resolveDots
  , validateAbsPath
  , ClientPathView(..)
  , AsClientPathView(..)
  )
  where

import Control.Monad.IO.Class (MonadIO)
import Data.Aeson (ToJSON(..))
import Data.Coerce (coerce)
import Data.Bits (shiftL, shiftR, (.&.), (.|.))
import Data.ByteString.Char8 qualified as Char8
import Data.ByteString.Short (ShortByteString)
import Data.ByteString.Short qualified as Short
import Data.Char (chr, ord)
import Data.Hashable (Hashable(..))
import Data.Word (Word8)
import GHC.Records (HasField(..))
import Data.List (stripPrefix, isPrefixOf)
import Network.URI.Encode qualified as URI.Encode
import Servant (FromHttpApiData (..), ToHttpApiData (..))
import System.FilePath ((</>), normalise, isAbsolute, dropTrailingPathSeparator, splitDirectories, joinPath, hasDrive)
import Text.Debug (Debug(..))


newtype Root = Root AbsPath
  deriving (Show, Ord, Eq)
  deriving newtype (Debug, Hashable, ToJSON)


-- | A path as its storage knows it. Kept packed (its text as bytes): there
-- are as many of these as files listed, and a path as a list of characters
-- takes some twenty times the room. It's made from a `FilePath` and read as
-- one, with the pattern `AbsPath`, or as `path.unAbsPath`.
newtype AbsPath = Packed ShortByteString
  deriving (Ord, Eq)             -- (as the paths' own: the bytes are in the order of the characters)
  deriving newtype Hashable

pattern AbsPath :: FilePath -> AbsPath
pattern AbsPath path <- (unAbsPath -> path)
  where AbsPath path = let !packed = pack path in Packed packed   -- (packed now: not a promise to, holding the characters)
{-# COMPLETE AbsPath #-}

unAbsPath :: AbsPath -> FilePath
unAbsPath (Packed packed) = unpack packed

instance HasField "unAbsPath" AbsPath FilePath where
  getField = unAbsPath

instance Show AbsPath where
  showsPrec d (AbsPath path) = showParen (d >= 11) (showString "AbsPath {unAbsPath = " . shows path . showString "}")

instance ToJSON AbsPath where
  toJSON = toJSON . unAbsPath

instance Debug AbsPath where
  debug = debug . unAbsPath


-- | The path as it's kept: its characters as bytes (see `pack`). For keys made of paths.
packed :: AbsPath -> ShortByteString
packed (Packed bytes) = bytes


-- | A path's characters as bytes, the way UTF-8 has them; and every
-- character has a way, so that a name the system gave that isn't proper
-- text (its odd bytes come as characters of their own) is given back as it came.
pack :: FilePath -> ShortByteString
pack path
  | all (< '\x80') path = Short.toShort (Char8.pack path)       -- nearly every path there is: a byte a character, written straight down
  | otherwise           = Short.pack (concatMap (bytes . ord) path)
  where
    bytes c
      | c < 0x80    = [byte c]
      | c < 0x800   = [byte (0xC0 .|. c `shiftR` 6), more c]
      | c < 0x10000 = [byte (0xE0 .|. c `shiftR` 12), more (c `shiftR` 6), more c]
      | otherwise   = [byte (0xF0 .|. c `shiftR` 18), more (c `shiftR` 12), more (c `shiftR` 6), more c]
    more c = byte (0x80 .|. c .&. 0x3F)
    byte = fromIntegral :: Int -> Word8


-- | What `pack` packed: read off the bytes as it's asked for, nothing else made on the way.
unpack :: ShortByteString -> FilePath
unpack bytes = from 0
  where
    end = Short.length bytes
    at i = fromIntegral (Short.index bytes i) :: Int
    low i = at i .&. 0x3F
    from i
      | i >= end  = []
      | a < 0x80  = chr a : from (i + 1)
      | a < 0xE0  = chr ((a .&. 0x1F) `shiftL` 6 .|. low (i + 1)) : from (i + 2)
      | a < 0xF0  = chr ((a .&. 0x0F) `shiftL` 12 .|. low (i + 1) `shiftL` 6 .|. low (i + 2)) : from (i + 3)
      | otherwise = chr ((a .&. 0x07) `shiftL` 18 .|. low (i + 1) `shiftL` 12 .|. low (i + 2) `shiftL` 6 .|. low (i + 3)) : from (i + 4)
      where a = at i


(<./>) :: AbsPath -> AbsPath -> AbsPath
AbsPath a1 <./> AbsPath a2 = AbsPath (a1 </> a2)


newAbsPath :: FilePath -> Maybe AbsPath
newAbsPath path
  | isAbsolute path = Just (AbsPath path)
  | otherwise       = Nothing


-- | Filepath without the prefix part. The path is percent encoded safe to show in the frontend.
newtype ClientPath = ClientPath { unClientPath :: FilePath }
  deriving (Show, Ord, Eq)
  deriving newtype (Semigroup, Monoid, Hashable, Debug)


-- | ClientPath but not percent encoded
newtype RawClientPath = RawClientPath { unRawClientPath :: FilePath }
  deriving (Show, Ord, Eq)
  deriving newtype (Semigroup, Monoid, Hashable, Debug)


instance ToHttpApiData ClientPath where
  toUrlPiece (ClientPath p) = toUrlPiece p


instance FromHttpApiData ClientPath where
  parseUrlPiece p = ClientPath <$> parseUrlPiece p


instance ToJSON ClientPath where
  toJSON = toJSON . toUrlPiece


-- | Convert a file path into a ClientPath: the path from the root down,
-- percent-encoded, as it goes in a URL.
--
-- >>> toClientPath (Root (AbsPath "/srv/files")) (AbsPath "/srv/files/my docs/a.txt")
-- ClientPath {unClientPath = "my%20docs%2Fa.txt"}
toClientPath :: Root -> AbsPath -> ClientPath
toClientPath (Root (AbsPath prefix)) (AbsPath path) =
  let RawClientPath rcp = toRawClientPath prefix path
   in ClientPath (URI.Encode.encode rcp)
{-# INLINE toClientPath #-}


-- | The file a ClientPath means, under a root. It may be outside the root
-- (a path with ".." in it): `withinRoot` says, and callers ask.
--
-- >>> fromClientPath (Root (AbsPath "/srv/files")) (ClientPath "my%20docs%2Fa.txt")
-- AbsPath {unAbsPath = "/srv/files/my docs/a.txt"}
--
-- >>> fromClientPath (Root (AbsPath "/srv/files")) (ClientPath "..%2F..%2Fetc%2Fpasswd")
-- AbsPath {unAbsPath = "/etc/passwd"}
fromClientPath :: Root -> ClientPath -> AbsPath
fromClientPath prefix (ClientPath cp) =
  let decoded = URI.Encode.decode cp
      Root (AbsPath top) = prefix
   in AbsPath (fromRawClientPath top (RawClientPath decoded))
{-# INLINE fromClientPath #-}


-- | Remove the prefix part from the path, don't encode any characters.
--   prefix should starts with '/'. If not toRawClientPath will append one before stripping.
--   The path returned is guaranteed not start with '/'
toRawClientPath :: FilePath -> FilePath -> RawClientPath
toRawClientPath prefix path = do
  RawClientPath (normalise (ensureUnslash (removePrefix (ensureSlash prefix) path)))
{-# INLINE toRawClientPath #-}


-- | Prefix the client path. "." and ".." are resolved here, so a client path
-- like "../etc" ends up outside the prefix, where 'withinRoot' catches it.
fromRawClientPath :: FilePath -> RawClientPath -> FilePath
fromRawClientPath prefix (RawClientPath cp) = resolveDots (normalise (prefix </> ensureUnslash cp))
{-# INLINE fromRawClientPath #-}


-- | Resolve "." and ".." segments without touching the filesystem:
-- "/a/b/../c" is "/a/c". A ".." can't climb above the top ("/.." is "/",
-- "C:\\.." is "C:\\"). Uses the platform's separators, so it works on Windows.
--
-- >>> resolveDots "/a/b/../c/./d"
-- "/a/c/d"
--
-- >>> resolveDots "/../../etc"
-- "/etc"
resolveDots :: FilePath -> FilePath
resolveDots path =
  let (top, rest) = case splitDirectories path of
        d : ds | isAbsolute path || hasDrive d -> (Just d, ds)
        ds                                     -> (Nothing, ds)
      kept = reverse (foldl step [] rest)
      step acc seg
        | seg == "."  = acc
        | seg == ".." = drop 1 acc
        | otherwise   = seg : acc
   in joinPath (maybe kept (: kept) top)


removePrefix :: FilePath -> FilePath -> FilePath
removePrefix prefix path =
  case stripPrefix (normalise prefix) (normalise path) of
    Just removed -> removed
    Nothing -> path
{-# INLINE removePrefix #-}


ensureSlash :: FilePath -> FilePath
ensureSlash path =
  case path of
    '/':_ -> path
    _     -> '/':path


ensureUnslash :: FilePath -> FilePath
ensureUnslash path =
  case path of
    '/':rest -> rest
    _        -> path


-- | Check whether an AbsPath is within (or equal to) a Root.
-- Empty root or "/" root: always True (used by S3 targets whose keys can't
-- traverse the local filesystem).
--
-- >>> withinRoot (Root (AbsPath "/srv/files")) (AbsPath "/srv/files/docs/a.txt")
-- True
--
-- A folder beside the root whose name only starts the same isn't in it:
--
-- >>> withinRoot (Root (AbsPath "/srv/files")) (AbsPath "/srv/files-private/a.txt")
-- False
--
-- >>> withinRoot (Root (AbsPath "/srv/files")) (fromClientPath (Root (AbsPath "/srv/files")) (ClientPath "..%2Fother"))
-- False
withinRoot :: Root -> AbsPath -> Bool
withinRoot (Root (AbsPath root)) (AbsPath path)
  | null root = True
  | otherwise =
      let r = dropTrailingPathSeparator (normalise root)
      in r == "/" || (r ++ "/") `isPrefixOf` path || r == path


-- TODO: doesn't work with S3 paths — currently a noop that just wraps the path.
validateAbsPath :: MonadIO m => FilePath -> e -> m AbsPath
validateAbsPath path _ = pure (AbsPath path)


data ClientPathView = ClientPathView
  { clientPath :: ClientPath
  , hashPath   :: Word
  , path       :: AbsPath
  }


class AsClientPathView a where
  asClientPathView :: Root -> a -> ClientPathView


instance AsClientPathView AbsPath where
  asClientPathView root p =
    let cp = toClientPath root p
     in ClientPathView { clientPath = cp, hashPath = fromIntegral @_ @Word (hash cp), path = p }
  {-# INLINE asClientPathView #-}


instance AsClientPathView ClientPath where
  asClientPathView root cp =
    let p = fromClientPath root cp
     in ClientPathView { clientPath = cp, hashPath = fromIntegral @_ @Word (hash cp), path = p }
  {-# INLINE asClientPathView #-}
