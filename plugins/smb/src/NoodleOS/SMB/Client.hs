-- | A session with an SMB server: connected, signed in, on a share. Several
-- requests may be under way at once on its one connection: each is told
-- apart by its message id, and costs credits the server hands out.
module NoodleOS.SMB.Client
  ( Session
  , Where(..)
  , SmbError(..)
  , connect
  , disconnect
  , alive
    -- * Files
  , stat
  , list
  , readBytes
  , writeBytes
  , make
  , rename
  , remove
  , space
  , watch
  ) where

import Control.Concurrent (forkIO)
import Control.Concurrent.MVar (MVar, newMVar, withMVar)
import Control.Concurrent.STM
import Control.Exception (Exception, SomeException, bracket, bracketOnError, finally, onException, throwIO, try)
import Control.Monad (unless, void, when)
import Crypto.Random (getRandomBytes)
import Data.Bits ((.&.))
import Data.ByteString (ByteString)
import Data.ByteString qualified as BS
import Data.ByteString.Builder (Builder)
import Data.Map.Strict (Map)
import Data.Map.Strict qualified as Map
import Data.Maybe (listToMaybe)
import Data.Text (Text)
import Data.Text qualified as T
import Data.Time.Clock.POSIX (getPOSIXTime)
import Data.Word (Word16, Word32, Word64)
import Network.Socket (AddrInfo(..), Socket, SocketType(Stream), defaultHints, getAddrInfo, openSocket)
import Network.Socket qualified as Socket
import Network.Socket.ByteString (recv, sendAll)
import NoodleOS.SMB.Auth
import NoodleOS.SMB.Wire
import System.Timeout (timeout)


-- | Where a share is, and who's asking.
data Where = Where
  { host  :: Text
  , port  :: Int
  , share :: Text
  , who   :: Who
  }


data SmbError
  = Refused Word32      -- ^ the server's status
  | Gone Text           -- ^ no session: it couldn't start, or ended
  deriving Show

instance Exception SmbError


-- | The connection: packets out, replies in to whoever waits for them.
data Link = Link
  { socket    :: Socket
  , writeLock :: MVar ()
  , nextId    :: TVar Word64
  , credits   :: TVar Int
  , pending   :: TVar (Map Word64 (TMVar (Maybe Reply)))   -- ^ Nothing: the connection ended first
  , ended     :: TVar Bool
  }

data Session = Session
  { link      :: Link
  , sessionId :: Word64
  , treeId    :: Word32
  , sign      :: Maybe (ByteString -> ByteString)   -- ^ a packet's signature, in a session with a key
  , chunk     :: Int                                -- ^ the most bytes read or written at once
  }


alive :: Session -> IO Bool
alive s = not <$> readTVarIO s.link.ended


disconnect :: Session -> IO ()
disconnect s = end s.link


------------------------------------------------------------
-- Connecting

-- | Connect, agree on a dialect, sign in, and connect to the share.
connect :: Where -> IO Session
connect w = do
  link <- dial
  (`onException` end link) do
    guid <- getRandomBytes 16
    negotiated <- exchange link 1 (\mid -> request (header 0 mid 0 0) (negotiate guid)) >>= accepted >>= decoded decodeNegotiated
    -- The sign-in's conversation: hello, the server's challenge, the answer to it.
    challenged <- exchange link 1 (\mid -> request (header 1 mid 0 0) (sessionSetup hello))
    unless (challenged.status == statusMoreProcessing) (throwIO (Refused challenged.status))
    challenge <- maybe (throwIO (Gone "the server signs in some other way than NTLM")) pure (decodeSessionSetup challenged >>= challengeIn . snd)
    mine <- getRandomBytes 8
    now  <- getPOSIXTime
    let (token, key) = answer w.who challenge mine (round ((now + 11644473600) * 10000000))
        sessionId = challenged.sessionId
    signedIn <- exchange link 1 (\mid -> request (header 1 mid sessionId 0) (sessionSetup token)) >>= accepted
    (sessionFlags, _) <- decoded decodeSessionSetup signedIn
    -- A guest's session, or an anonymous one, has no key to sign with.
    let keyed = sessionFlags .&. 3 == 0
        sign = if keyed then Just (signer negotiated.dialect key) else Nothing
    when (negotiated.mustSign && not keyed) (throwIO (Gone "the server wants packets signed, which a guest's can't be: sign in as a user"))
    let chunk = if negotiated.largeMtu then min (1024 * 1024) (min negotiated.maxRead negotiated.maxWrite) else 65536
        on tree = Session { link, sessionId, treeId = tree, sign, chunk }
    connected <- ask (on 0) 3 1 (treeConnect ("\\\\" <> w.host <> "\\" <> w.share)) >>= accepted
    pure (on connected.treeId)
  where
    dial = do
      addresses <- getAddrInfo (Just defaultHints { addrSocketType = Stream }) (Just (T.unpack w.host)) (Just (show w.port))
      address <- maybe (throwIO (Gone ("no such machine: " <> w.host))) pure (listToMaybe addresses)
      connected <- timeout (15 * 1000000) $ bracketOnError (openSocket address) Socket.close \sock ->
        sock <$ Socket.connect sock (addrAddress address)
      sock <- maybe (throwIO (Gone (w.host <> " doesn't answer"))) pure connected
      link <- Link sock <$> newMVar () <*> newTVarIO 0 <*> newTVarIO 1 <*> newTVarIO Map.empty <*> newTVarIO False
      _ <- forkIO (readLoop link `finally` end link)
      pure link


header :: Word16 -> Word64 -> Word64 -> Word32 -> Header
header command messageId sessionId treeId = Header { command, charge = 1, messageId, sessionId, treeId, flags = 0 }


------------------------------------------------------------
-- Requests

-- | A request in the session, and its reply, whatever its status. A session
-- with a key signs it, and takes no reply that isn't signed with the key too.
ask :: Session -> Word16 -> Int -> Builder -> IO Reply
ask = askWithin (Just 50)

-- | `ask`, waiting this many seconds for the reply, or (Nothing) as long as it takes.
askWithin :: Maybe Int -> Session -> Word16 -> Int -> Builder -> IO Reply
askWithin patience s command charge body = do
  let build mid = seal (request Header { command, charge = fromIntegral charge, messageId = mid, sessionId = s.sessionId, treeId = s.treeId
                                       , flags = maybe 0 (const flagSigned) s.sign } body)
      seal packet = maybe packet (\sign -> withSignature (sign packet) packet) s.sign
  reply <- maybe (fmap Just) (\seconds -> timeout (seconds * 1000000)) patience (exchange s.link charge build)
    >>= maybe (throwIO (Gone "the server stopped answering")) pure
  forM_' s.sign \sign -> do
    let signature = BS.take 16 (BS.drop 48 reply.packet)
        genuine = reply.flags .&. flagSigned /= 0 && sign (withSignature (BS.replicate 16 0) reply.packet) == signature
    unless genuine (end s.link >> throwIO (Gone "an answer wasn't signed by the server: the connection can't be trusted"))
  pure reply
  where forM_' m f = maybe (pure ()) f m


-- | Send a packet (built for the message id it's given), and wait for its
-- reply. It waits first, if need be, for the credits it costs.
exchange :: Link -> Int -> (Word64 -> ByteString) -> IO Reply
exchange link charge build = do
  (mid, reply) <- atomically do
    over <- readTVar link.ended
    when over (throwSTM (Gone "the connection ended"))
    have <- readTVar link.credits
    when (have < charge) retry
    writeTVar link.credits (have - charge)
    mid <- readTVar link.nextId
    writeTVar link.nextId (mid + fromIntegral charge)
    v <- newEmptyTMVar
    modifyTVar' link.pending (Map.insert mid v)
    pure (mid, v)
  let packet = build mid
      framed = BS.pack [0, fromIntegral (BS.length packet `div` 65536), fromIntegral (BS.length packet `div` 256), fromIntegral (BS.length packet)] <> packet
  sent <- try (withMVar link.writeLock \_ -> sendAll link.socket framed)
  case sent of
    Left (_ :: SomeException) -> throwIO (Gone "the connection ended")
    Right () -> (atomically (readTMVar reply) `onException` atomically (modifyTVar' link.pending (Map.delete mid)))
                  >>= maybe (throwIO (Gone "the connection ended")) pure


readLoop :: Link -> IO ()
readLoop link = received 4 >>= \case
  Nothing -> pure ()
  Just size -> received (BS.foldl' (\acc b -> acc * 256 + fromIntegral b) 0 (BS.drop 1 size)) >>= \case
    Nothing -> pure ()
    Just packet -> do
      forM_' (decodeReply packet) \reply -> atomically do
        modifyTVar' link.credits (+ fromIntegral reply.credits)
        -- "Pending" says only that the real reply will take a while.
        unless (reply.status == statusPending) do
          waiting <- readTVar link.pending
          mapM_ (\v -> putTMVar v (Just reply)) (Map.lookup reply.messageId waiting)
          writeTVar link.pending (Map.delete reply.messageId waiting)
      readLoop link
  where
    forM_' m f = maybe (pure ()) f m
    received n = go n []
      where
        go 0 acc = pure (Just (BS.concat (reverse acc)))
        go left acc = try (recv link.socket (min left 65536)) >>= \case
          Right piece | not (BS.null piece) -> go (left - BS.length piece) (piece : acc)
          Right _ -> pure Nothing
          Left (_ :: SomeException) -> pure Nothing


-- | The connection is over: whoever waits is told.
end :: Link -> IO ()
end link = do
  atomically do
    writeTVar link.ended True
    waiting <- readTVar link.pending
    mapM_ (\v -> tryPutTMVar v Nothing) waiting
    writeTVar link.pending Map.empty
  void (try (Socket.close link.socket) :: IO (Either SomeException ()))


accepted :: Reply -> IO Reply
accepted reply = if reply.status == statusOk then pure reply else throwIO (Refused reply.status)

decoded :: (Reply -> Maybe a) -> Reply -> IO a
decoded decode reply = maybe (throwIO (Gone "the server answered with something that isn't SMB")) pure (decode reply)


------------------------------------------------------------
-- Files

-- | Something open, closed after. (If the session ended meanwhile, there's nothing to close.)
withOpen :: Session -> Text -> Open -> (Opened -> IO a) -> IO a
withOpen s path open = bracket acquire release
  where
    acquire = ask s 5 1 (create path open) >>= accepted >>= decoded decodeOpened
    release o = void (try (ask s 6 1 (close o.fileId)) :: IO (Either SmbError Reply))


-- | What's at a path: a link itself, not what it leads to.
stat :: Session -> Text -> IO Info
stat s path = withOpen s path Open { access = 0x80, disposition = 1, options = 0x200000 } (pure . (.info))


-- | Everything in a folder (but "." and "..").
list :: Session -> Text -> IO [(Text, Info)]
list s path = withOpen s path Open { access = 0x81, disposition = 1, options = 0x1 } \o -> do
  let more first acc = do
        reply <- ask s 14 1 (queryDirectory o.fileId first 65536)
        if reply.status == statusNoMoreFiles then pure acc else do
          entries <- accepted reply >>= decoded decodeDirectory
          more False (acc <> entries)
  filter (\(name, _) -> name /= "." && name /= "..") <$> more True []


-- | A file's bytes from `offset`, at most `len` of them, handed over in order.
readBytes :: Session -> Text -> Word64 -> Maybe Word64 -> (ByteString -> IO ()) -> IO ()
readBytes s path offset len send = withOpen s path Open { access = 0x81, disposition = 1, options = 0x40 } \o -> do
  let loop at left = unless (left == Just 0) do
        let want = maybe s.chunk (fromIntegral . min (fromIntegral s.chunk)) left
        reply <- ask s 8 (cost want) (read' o.fileId at want)
        unless (reply.status == statusEndOfFile) do
          got <- accepted reply >>= decoded decodeRead
          unless (BS.null got) do
            send got
            let n = fromIntegral (BS.length got)
            loop (at + n) (subtract n <$> left)
  loop offset len


-- | Write a file from the pieces `next` gives, until it gives none: made if
-- it isn't there, emptied first if it is.
writeBytes :: Session -> Text -> IO (Maybe ByteString) -> IO ()
writeBytes s path next = withOpen s path Open { access = 0x182, disposition = 5, options = 0x40 } \o -> do
  let put at piece = unless (BS.null piece) do
        let (now, later) = BS.splitAt s.chunk piece
        _ <- ask s 9 (cost (BS.length now)) (write o.fileId at now) >>= accepted
        put (at + fromIntegral (BS.length now)) later
      loop at = next >>= \case
        Nothing    -> pure ()
        Just piece -> put at piece >> loop (at + fromIntegral (BS.length piece))
  loop 0


-- | A request carrying this many bytes costs a credit for each 64 KiB.
cost :: Int -> Int
cost n = max 1 ((n + 65535) `div` 65536)


-- | Make an empty file, or a folder, where nothing is.
make :: Session -> Text -> Bool -> IO Info
make s path folder = withOpen s path Open { access = 0x182, disposition = 2, options = if folder then 0x1 else 0x40 } (pure . (.info))


-- | What's at one path is at another now; nothing there is replaced.
rename :: Session -> Text -> Text -> IO ()
rename s from to = withOpen s from Open { access = 0x10080, disposition = 1, options = 0x200000 } \o ->
  void (ask s 17 1 (setInfo o.fileId 10 (renameTo to)) >>= accepted)


-- | Delete a file, or a folder with nothing in it: opened to be gone when closed.
remove :: Session -> Text -> IO ()
remove s path = withOpen s path Open { access = 0x10080, disposition = 1, options = 0x201000 } (const (pure ()))


-- | The size of the volume the share is on, and what's free.
space :: Session -> IO Space
space s = withOpen s "" Open { access = 0x80, disposition = 1, options = 0x1 } \o ->
  ask s 16 1 (queryInfo o.fileId 2 7) >>= accepted >>= decoded (\r -> decodeInfo r >>= decodeSpace)


-- | Watch a folder and all under it: `told` is given the paths that changed
-- (from the folder, "a\b.txt"), or Nothing when more changed than the server
-- could say. Returns only when the server won't watch (any more), with its status.
watch :: Session -> Text -> (Maybe [Text] -> IO ()) -> IO Word32
watch s path told = withOpen s path Open { access = 0x81, disposition = 1, options = 0x1 } \o -> do
  let loop = do
        reply <- askWithin Nothing s 15 1 (changeNotify o.fileId True)
        if | reply.status == statusNotifyEnumDir -> told Nothing >> loop
           | reply.status == statusOk -> decoded decodeChanges reply >>= told . Just >> loop
           | otherwise -> pure reply.status
  loop
