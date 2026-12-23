-- | ONC RPC over TCP (RFC 5531), as NFS and its helpers are called: a
-- connection to one of a machine's services, and calls made of it. Several
-- may be under way at once: each is told apart by its id.
--
-- What's sent and answered is XDR (RFC 4506): everything in units of four
-- bytes, numbers with their biggest part first.
module NoodleOS.NFS.Rpc
  ( -- * Calling
    Link
  , Who(..)
  , RpcError(..)
  , dial
  , hangUp
  , alive
  , call
  , portOf
    -- * XDR
  , uint32, uint64, opaque, string
  , getUint32, getUint64, getOpaque, getBool, getOptional
  ) where

import Control.Concurrent (forkIO)
import Control.Concurrent.MVar (MVar, newMVar, withMVar)
import Control.Concurrent.STM
import Control.Exception (Exception, SomeException, bracket, bracketOnError, displayException, finally, onException, throwIO, try)
import Control.Monad (void, when)
import Data.Bits (testBit, (.&.), (.|.))
import Data.ByteString (ByteString)
import Data.ByteString qualified as BS
import Data.ByteString.Builder
import Data.ByteString.Lazy qualified as LBS
import Data.Map.Strict (Map)
import Data.Map.Strict qualified as Map
import Data.Maybe (listToMaybe)
import Data.Text (Text)
import Data.Text qualified as T
import Data.Word (Word32, Word64)
import Network.Socket (AddrInfo(..), Socket, SocketType(Stream), defaultHints, getAddrInfo, openSocket)
import Network.Socket qualified as Socket
import Network.Socket.ByteString (recv, sendAll)
import NoodleOS.Sidecar.Get
import System.Timeout (timeout)


-- | Who a call says it's from (AUTH_SYS): the server takes its word for it.
data Who = Who { uid :: Word32, gid :: Word32 }


data RpcError
  = Gone Text          -- ^ no connection: it couldn't be made, or ended
  | Rejected Text      -- ^ the service wouldn't take the call
  deriving Show

instance Exception RpcError


data Link = Link
  { socket    :: Socket
  , writeLock :: MVar ()
  , nextId    :: TVar Word32
  , pending   :: TVar (Map Word32 (TMVar (Maybe ByteString)))   -- ^ Nothing: the connection ended first
  , ended     :: TVar Bool
  }


-- | Connect to a service at a port.
dial :: Text -> Int -> IO Link
dial host port = do
  addresses <- getAddrInfo (Just defaultHints { addrSocketType = Stream }) (Just (T.unpack host)) (Just (show port))
  address <- maybe (throwIO (Gone ("no such machine: " <> host))) pure (listToMaybe addresses)
  connected <- try $ timeout (15 * 1000000) $ bracketOnError (openSocket address) Socket.close \sock ->
    sock <$ Socket.connect sock (addrAddress address)
  sock <- case connected of
    Right (Just sock) -> pure sock
    Right Nothing -> throwIO (Gone (host <> " doesn't answer"))
    -- (With what the system said of it: "refused" is a server that isn't there, anything else is something else.)
    Left (e :: SomeException) -> throwIO (Gone ("nothing answers at " <> host <> ", port " <> T.pack (show port) <> " (" <> T.takeWhile (/= '\n') (T.pack (displayException e)) <> ")"))
  link <- Link sock <$> newMVar () <*> newTVarIO 1 <*> newTVarIO Map.empty <*> newTVarIO False
  _ <- forkIO (readLoop link `finally` hangUp link)
  pure link


alive :: Link -> IO Bool
alive link = not <$> readTVarIO link.ended


-- | The connection is over: whoever waits is told.
hangUp :: Link -> IO ()
hangUp link = do
  atomically do
    writeTVar link.ended True
    waiting <- readTVar link.pending
    mapM_ (\v -> tryPutTMVar v Nothing) waiting
    writeTVar link.pending Map.empty
  void (try (Socket.close link.socket) :: IO (Either SomeException ()))


-- | Call a procedure of a program (at a version) with these arguments; what
-- it answered with, after RPC's own part.
call :: Link -> Who -> Word32 -> Word32 -> Word32 -> Builder -> IO ByteString
call link who program version procedure arguments = do
  (xid, answer) <- atomically do
    over <- readTVar link.ended
    when over (throwSTM (Gone "the connection ended"))
    xid <- readTVar link.nextId
    writeTVar link.nextId (xid + 1)
    v <- newEmptyTMVar
    modifyTVar' link.pending (Map.insert xid v)
    pure (xid, v)
  let credential = uint32 0 <> string "noodleos" <> uint32 who.uid <> uint32 who.gid <> uint32 0
      message = LBS.toStrict $ toLazyByteString $
        uint32 xid <> uint32 0 <> uint32 2 <> uint32 program <> uint32 version <> uint32 procedure
        <> uint32 1 <> opaque (LBS.toStrict (toLazyByteString credential))     -- who: AUTH_SYS
        <> uint32 0 <> uint32 0                                                 -- no verifier
        <> arguments
      -- One record, in one piece: its length, marked as the last.
      framed = LBS.toStrict (toLazyByteString (word32BE (0x80000000 .|. fromIntegral (BS.length message)))) <> message
  sent <- try (withMVar link.writeLock \_ -> sendAll link.socket framed)
  reply <- case sent of
    Left (_ :: SomeException) -> throwIO (Gone "the connection ended")
    Right () -> (timeout (50 * 1000000) (atomically (readTMVar answer)) `onException` forget xid) >>= \case
      Nothing       -> forget xid >> throwIO (Gone "the server stopped answering")
      Just Nothing  -> throwIO (Gone "the connection ended")
      Just (Just r) -> pure r
  either (throwIO . Rejected) pure (accepted reply)
  where
    forget xid = atomically (modifyTVar' link.pending (Map.delete xid))


-- | The result in a reply (from after its id), or why there's none.
accepted :: ByteString -> Either Text ByteString
accepted reply = maybe (Left "the server answered with something that isn't RPC") id $ run reply do
  kind <- getUint32
  denied <- getUint32
  if kind /= 1 then failed else if denied /= 0
    then do
      why <- getUint32
      pure (Left (if why == 1 then "the server won't take this machine's word for who's asking (AUTH_SYS)" else "the server speaks another version of RPC"))
    else do
      _verifier <- getUint32 *> getOpaque
      status <- getUint32
      result <- rest
      pure case status of
        0 -> Right result
        1 -> Left "the server has no such service"
        2 -> Left "the server has no such version of the service"
        3 -> Left "the service has no such procedure"
        4 -> Left "the service couldn't read what it was sent"
        _ -> Left "the service failed"


-- | Records, each to whoever waits for its id. A record may come in fragments.
readLoop :: Link -> IO ()
readLoop link = record [] >>= \case
  Nothing -> pure ()
  Just message -> do
    case run message ((,) <$> getUint32 <*> rest) of
      Just (xid, reply) -> atomically do
        waiting <- readTVar link.pending
        mapM_ (\v -> putTMVar v (Just reply)) (Map.lookup xid waiting)
        writeTVar link.pending (Map.delete xid waiting)
      Nothing -> pure ()
    readLoop link
  where
    record fragments = received 4 >>= \case
      Nothing -> pure Nothing
      Just mark -> do
        let header = BS.foldl' (\acc b -> acc * 256 + fromIntegral b) 0 mark :: Word32
        received (fromIntegral (header .&. 0x7fffffff)) >>= \case
          Nothing -> pure Nothing
          Just fragment
            | testBit header 31 -> pure (Just (BS.concat (reverse (fragment : fragments))))
            | otherwise         -> record (fragment : fragments)
    received n = go n []
      where
        go 0 acc = pure (Just (BS.concat (reverse acc)))
        go left acc = try (recv link.socket (min left 65536)) >>= \case
          Right piece | not (BS.null piece) -> go (left - BS.length piece) (piece : acc)
          Right _ -> pure Nothing
          Left (_ :: SomeException) -> pure Nothing


-- | Where on a machine a program's version listens (TCP), as its port mapper
-- (port 111) says; Nothing if it has none.
portOf :: Text -> Word32 -> Word32 -> IO (Maybe Int)
portOf host program version = bracket (dial host 111) hangUp \link -> do
  answer <- call link (Who 0 0) 100000 2 3 (uint32 program <> uint32 version <> uint32 6 <> uint32 0)
  pure case run answer getUint32 of
    Just port | port /= 0 -> Just (fromIntegral port)
    _ -> Nothing


------------------------------------------------------------
-- XDR

uint32 :: Word32 -> Builder
uint32 = word32BE

uint64 :: Word64 -> Builder
uint64 = word64BE

-- | Bytes: how many, and then them, to a multiple of four.
opaque :: ByteString -> Builder
opaque b = word32BE (fromIntegral (BS.length b)) <> byteString b <> byteString (BS.replicate ((4 - BS.length b `mod` 4) `mod` 4) 0)

string :: ByteString -> Builder
string = opaque

getUint32 :: Get Word32
getUint32 = big 4

getUint64 :: Get Word64
getUint64 = big 8

getOpaque :: Get ByteString
getOpaque = do
  n <- fromIntegral <$> getUint32
  bytes n <* bytes ((4 - n `mod` 4) `mod` 4)

getBool :: Get Bool
getBool = (/= 0) <$> getUint32

-- | Something that's there only if a flag before it says so.
getOptional :: Get a -> Get (Maybe a)
getOptional g = getBool >>= \there -> if there then Just <$> g else pure Nothing
