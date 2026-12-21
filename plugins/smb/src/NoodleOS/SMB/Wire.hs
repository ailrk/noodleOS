-- | SMB2's packets ([MS-SMB2]): building requests, reading replies. Pure.
--
-- A packet is a 64-byte header (which request it is, whose, and its
-- signature) and then what its command says, all little-endian. Where a
-- reply says where something is, it's counted from the start of the header.
module NoodleOS.SMB.Wire
  ( -- * Packets
    Header(..)
  , request
  , Reply(..)
  , decodeReply
  , flagSigned
  , withSignature
    -- * Commands
  , negotiate, Negotiated(..), decodeNegotiated
  , sessionSetup, decodeSessionSetup
  , treeConnect
  , Open(..), create, Opened(..), decodeOpened
  , close
  , read', decodeRead
  , write
  , queryDirectory, decodeDirectory
  , queryInfo, decodeInfo, Space(..), decodeSpace
  , setInfo, renameTo
  , changeNotify, decodeChanges
    -- * Files
  , Info(..)
  , FileId
    -- * Statuses
  , statusOk, statusPending, statusMoreProcessing, statusNoMoreFiles, statusEndOfFile, statusNotifyEnumDir
    -- * Text and time
  , utf16
  ) where

import Data.Bits (testBit, (.|.))
import Data.ByteString (ByteString)
import Data.ByteString qualified as BS
import Data.ByteString.Builder
import Data.ByteString.Lazy qualified as LBS
import Data.Text (Text)
import Data.Text.Encoding qualified as TE
import Data.Text.Encoding.Error qualified as TE
import Data.Time.Clock (UTCTime)
import Data.Time.Clock.POSIX (posixSecondsToUTCTime)
import Data.Word (Word16, Word32, Word64, Word8)


------------------------------------------------------------
-- Packets

-- | What every request says of itself.
data Header = Header
  { command   :: Word16
  , charge    :: Word16     -- ^ the credits it costs: one for each 64 KiB it carries or asks for
  , messageId :: Word64
  , sessionId :: Word64
  , treeId    :: Word32
  , flags     :: Word32
  }

flagSigned :: Word32
flagSigned = 0x8


-- | A request: its header, with no signature yet, and its body.
request :: Header -> Builder -> ByteString
request h said = LBS.toStrict $ toLazyByteString $
  byteString "\xFESMB" <> word16LE 64 <> word16LE h.charge <> word32LE 0 <> word16LE h.command
  <> word16LE 64        -- credits asked for: enough for a few large requests at once
  <> word32LE h.flags <> word32LE 0 <> word64LE h.messageId <> word32LE 0 <> word32LE h.treeId <> word64LE h.sessionId
  <> byteString (BS.replicate 16 0) <> said


-- | A packet with this as its signature.
withSignature :: ByteString -> ByteString -> ByteString
withSignature signature packet = BS.take 48 packet <> BS.take 16 signature <> BS.drop 64 packet


data Reply = Reply
  { status    :: Word32
  , command   :: Word16
  , credits   :: Word16      -- ^ granted with it
  , flags     :: Word32
  , messageId :: Word64
  , sessionId :: Word64
  , treeId    :: Word32
  , packet    :: ByteString  -- ^ all of it, header first
  }


decodeReply :: ByteString -> Maybe Reply
decodeReply packet = run packet do
  magic <- bytes 4
  _size <- word16
  _charge <- word16
  status <- word32
  command <- word16
  credits <- word16
  flags <- word32
  _next <- word32
  messageId <- word64
  _reserved <- word32
  treeId <- word32
  sessionId <- word64
  _signature <- bytes 16
  if magic == "\xFESMB" then pure Reply { status, command, credits, flags, messageId, sessionId, treeId, packet } else failed


-- | A reply's body, read from after the header.
body :: Reply -> Get a -> Maybe a
body r = run (BS.drop 64 r.packet)

-- | The bytes a reply says are at an offset from its header.
at :: Reply -> Int -> Int -> Maybe ByteString
at r offset len
  | offset < 64 || offset + len > BS.length r.packet = Nothing
  | otherwise = Just (BS.take len (BS.drop offset r.packet))


statusOk, statusPending, statusMoreProcessing, statusNoMoreFiles, statusEndOfFile, statusNotifyEnumDir :: Word32
statusOk             = 0x00000000
statusPending        = 0x00000103
statusNotifyEnumDir  = 0x0000010C
statusNoMoreFiles    = 0x80000006
statusEndOfFile      = 0xC0000011
statusMoreProcessing = 0xC0000016


------------------------------------------------------------
-- Connecting

-- | NEGOTIATE: the dialects spoken here (2.0.2, 2.1, 3.0, 3.0.2), as a
-- client that can sign; `guid` is any 16 bytes of this client's own.
negotiate :: ByteString -> Builder
negotiate guid = word16LE 36 <> word16LE (fromIntegral (length dialects)) <> word16LE 1 <> word16LE 0
  <> word32LE 0 <> byteString guid <> word64LE 0 <> foldMap word16LE dialects
  where dialects = [0x0202, 0x0210, 0x0300, 0x0302]

data Negotiated = Negotiated
  { dialect      :: Word16
  , mustSign     :: Bool
  , largeMtu     :: Bool      -- ^ a request may carry more than 64 KiB, for more credits
  , maxRead      :: Int
  , maxWrite     :: Int
  , maxTransact  :: Int
  }

decodeNegotiated :: Reply -> Maybe Negotiated
decodeNegotiated r = body r do
  _size <- word16
  mode <- word16
  dialect <- word16
  _contexts <- word16
  _guid <- bytes 16
  capabilities <- word32
  maxTransact <- fromIntegral <$> word32
  maxRead <- fromIntegral <$> word32
  maxWrite <- fromIntegral <$> word32
  pure Negotiated { dialect, mustSign = testBit mode 1, largeMtu = testBit capabilities 2, maxRead, maxWrite, maxTransact }


-- | SESSION_SETUP, with a token of the sign-in's conversation.
sessionSetup :: ByteString -> Builder
sessionSetup token = word16LE 25 <> word8 0 <> word8 1 <> word32LE 0 <> word32LE 0
  <> word16LE (64 + 24) <> word16LE (fromIntegral (BS.length token)) <> word64LE 0 <> byteString token

-- | The session's flags (a guest's, an anonymous one's), and the server's token.
decodeSessionSetup :: Reply -> Maybe (Word16, ByteString)
decodeSessionSetup r = do
  (sessionFlags, offset, len) <- body r ((,,) <$> (word16 *> word16) <*> word16 <*> word16)
  (sessionFlags,) <$> if len == 0 then Just "" else at r (fromIntegral offset) (fromIntegral len)


-- | TREE_CONNECT to a share: "\\server\share".
treeConnect :: Text -> Builder
treeConnect path = word16LE 9 <> word16LE 0 <> word16LE (64 + 8) <> word16LE (fromIntegral (BS.length name)) <> byteString name
  where name = utf16 path


------------------------------------------------------------
-- Files

type FileId = ByteString     -- ^ 16 bytes the server knows an open file by

-- | How a file is opened.
data Open = Open
  { access      :: Word32   -- ^ what will be done with it
  , disposition :: Word32   -- ^ 1: it must be there; 2: it mustn't; 5: made, or emptied
  , options     :: Word32   -- ^ 0x1: a folder; 0x40: not a folder; 0x1000: deleted when closed; 0x200000: a link itself, not what it leads to
  }

-- | CREATE: open (or make) what's at a path in the share ("a\b"; "" is its top).
create :: Text -> Open -> Builder
create path open = word16LE 57 <> word8 0 <> word8 0 <> word32LE 2 <> word64LE 0 <> word64LE 0
  <> word32LE open.access <> word32LE 0 <> word32LE 7 <> word32LE open.disposition <> word32LE open.options
  <> word16LE (64 + 56) <> word16LE (fromIntegral (BS.length name)) <> word32LE 0 <> word32LE 0
  <> byteString (orPad name)
  where name = utf16 path

-- | What's known of a file.
data Info = Info
  { folder   :: Bool
  , link     :: Bool             -- ^ a reparse point: a link, most often
  , size     :: Integer
  , modified :: UTCTime
  , accessed :: UTCTime
  } deriving (Show, Eq)

data Opened = Opened { fileId :: FileId, info :: Info }

decodeOpened :: Reply -> Maybe Opened
decodeOpened r = body r do
  _ <- bytes 8                       -- size, oplock, flags, what was done
  _created <- word64
  accessed <- fileTime
  modified <- fileTime
  _changed <- word64
  _allocated <- word64
  size <- fromIntegral <$> word64
  attributes <- word32
  _ <- word32
  fileId <- bytes 16
  pure Opened { fileId, info = infoOf attributes size modified accessed }

infoOf :: Word32 -> Integer -> UTCTime -> UTCTime -> Info
infoOf attributes size modified accessed = Info { folder = testBit attributes 4, link = testBit attributes 10, size, modified, accessed }


close :: FileId -> Builder
close fileId = word16LE 24 <> word16LE 0 <> word32LE 0 <> byteString fileId


-- | READ: at most `len` bytes from `offset`.
read' :: FileId -> Word64 -> Int -> Builder
read' fileId offset len = word16LE 49 <> word8 0x50 <> word8 0 <> word32LE (fromIntegral len) <> word64LE offset <> byteString fileId
  <> word32LE 0 <> word32LE 0 <> word32LE 0 <> word16LE 0 <> word16LE 0 <> word8 0

decodeRead :: Reply -> Maybe ByteString
decodeRead r = do
  (offset, len) <- body r ((,) <$> (word16 *> byte <* byte) <*> word32)
  at r (fromIntegral offset) (fromIntegral len)


-- | WRITE: these bytes at `offset`.
write :: FileId -> Word64 -> ByteString -> Builder
write fileId offset bytes' = word16LE 49 <> word16LE (64 + 48) <> word32LE (fromIntegral (BS.length bytes')) <> word64LE offset <> byteString fileId
  <> word32LE 0 <> word32LE 0 <> word16LE 0 <> word16LE 0 <> word32LE 0 <> byteString bytes'


-- | QUERY_DIRECTORY: some more of an open folder's entries (from the start, if `first`).
queryDirectory :: FileId -> Bool -> Int -> Builder
queryDirectory fileId first room = word16LE 33 <> word8 1 <> word8 (if first then 1 else 0) <> word32LE 0 <> byteString fileId
  <> word16LE (64 + 32) <> word16LE (fromIntegral (BS.length pattern')) <> word32LE (fromIntegral room) <> byteString pattern'
  where pattern' = utf16 "*"

-- | The entries of a QUERY_DIRECTORY reply (FileDirectoryInformation), "." and ".." among them.
decodeDirectory :: Reply -> Maybe [(Text, Info)]
decodeDirectory r = output r >>= entries
  where
    entries buffer = do
      (next, entry) <- run buffer do
        next <- word32
        _index <- word32
        _created <- word64
        accessed <- fileTime
        modified <- fileTime
        _changed <- word64
        size <- fromIntegral <$> word64
        _allocated <- word64
        attributes <- word32
        nameLength <- word32
        name <- bytes (fromIntegral nameLength)
        pure (fromIntegral next, (fromUtf16 name, infoOf attributes size modified accessed))
      if next == 0 then Just [entry] else (entry :) <$> entries (BS.drop next buffer)


-- | QUERY_INFO: of an open file (type 1: class 18 is everything about it),
-- or of the volume it's on (type 2: class 7 is its size).
queryInfo :: FileId -> Word8 -> Word8 -> Builder
queryInfo fileId infoType infoClass = word16LE 41 <> word8 infoType <> word8 infoClass <> word32LE 4096 <> word16LE 0 <> word16LE 0
  <> word32LE 0 <> word32LE 0 <> word32LE 0 <> byteString fileId <> word8 0

decodeInfo :: Reply -> Maybe ByteString
decodeInfo = output

-- | A volume's size, in bytes: all of it, and what's free to whoever asks.
data Space = Space { total :: Integer, free :: Integer }

-- | FileFsFullSizeInformation.
decodeSpace :: ByteString -> Maybe Space
decodeSpace buffer = run buffer do
  units <- fromIntegral <$> word64
  available <- fromIntegral <$> word64
  _actual <- word64
  sectors <- fromIntegral <$> word32
  bytesPer <- fromIntegral <$> word32
  let unit = sectors * bytesPer :: Integer
  pure Space { total = units * unit, free = available * unit }


-- | SET_INFO, about an open file itself (type 1).
setInfo :: FileId -> Word8 -> ByteString -> Builder
setInfo fileId infoClass buffer = word16LE 33 <> word8 1 <> word8 infoClass <> word32LE (fromIntegral (BS.length buffer)) <> word16LE (64 + 32) <> word16LE 0
  <> word32LE 0 <> byteString fileId <> byteString buffer

-- | FileRenameInformation (class 10): the open file is at this path now;
-- nothing that's there is replaced.
renameTo :: Text -> ByteString
renameTo path = LBS.toStrict $ toLazyByteString $
  word8 0 <> byteString (BS.replicate 7 0) <> word64LE 0 <> word32LE (fromIntegral (BS.length name)) <> byteString (orPad name)
  where name = utf16 path


-- | CHANGE_NOTIFY: answered when something changes in an open folder, or
-- (`tree`) anywhere under it: names, sizes, times of writing.
changeNotify :: FileId -> Bool -> Builder
changeNotify fileId tree = word16LE 32 <> word16LE (if tree then 1 else 0) <> word32LE 65536 <> byteString fileId
  <> word32LE (0x1 .|. 0x2 .|. 0x8 .|. 0x10) <> word32LE 0

-- | The paths a CHANGE_NOTIFY reply is about, from the folder watched ("a\b.txt").
decodeChanges :: Reply -> Maybe [Text]
decodeChanges r = output r >>= \buffer -> if BS.null buffer then Just [] else entries buffer
  where
    entries buffer = do
      (next, name) <- run buffer do
        next <- word32
        _action <- word32
        len <- word32
        name <- bytes (fromIntegral len)
        pure (fromIntegral next, fromUtf16 name)
      if next == 0 then Just [name] else (name :) <$> entries (BS.drop next buffer)


-- | What a reply carries: where its body says (its length, a 16-bit offset, a 32-bit length).
output :: Reply -> Maybe ByteString
output r = do
  (offset, len) <- body r ((,) <$> (word16 *> word16) <*> word32)
  if len == 0 then Just "" else at r (fromIntegral offset) (fromIntegral len)


------------------------------------------------------------
-- Text and time

utf16 :: Text -> ByteString
utf16 = TE.encodeUtf16LE

fromUtf16 :: ByteString -> Text
fromUtf16 = TE.decodeUtf16LEWith TE.lenientDecode

-- | What's there, or the one byte a request must have where nothing is.
orPad :: ByteString -> ByteString
orPad b = if BS.null b then "\0" else b

-- | A time as Windows counts it: 100 ns since 1601.
fileTime :: Get UTCTime
fileTime = (\t -> posixSecondsToUTCTime (fromIntegral t / 10000000 - 11644473600)) <$> word64


------------------------------------------------------------
-- Reading bytes

newtype Get a = Get (ByteString -> Maybe (a, ByteString))

instance Functor Get where
  fmap f (Get g) = Get \s -> (\(a, r) -> (f a, r)) <$> g s

instance Applicative Get where
  pure a = Get \s -> Just (a, s)
  Get f <*> Get g = Get \s -> f s >>= \(h, r) -> g r >>= \(a, r') -> Just (h a, r')

instance Monad Get where
  Get g >>= k = Get \s -> g s >>= \(a, r) -> let Get h = k a in h r

run :: ByteString -> Get a -> Maybe a
run s (Get g) = fst <$> g s

failed :: Get a
failed = Get (const Nothing)

byte :: Get Word8
byte = Get BS.uncons

bytes :: Int -> Get ByteString
bytes n = Get \s -> if BS.length s < n then Nothing else Just (BS.splitAt n s)

little :: Num a => Int -> Get a
little n = BS.foldr' (\b acc -> acc * 256 + fromIntegral b) 0 <$> bytes n

word16 :: Get Word16
word16 = little 2

word32 :: Get Word32
word32 = little 4

word64 :: Get Word64
word64 = little 8
