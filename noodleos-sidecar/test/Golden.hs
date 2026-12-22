-- | The plugin runtime held to the protocol as it's written down: the
-- conversations in test/golden. It's sent noodleOS's lines, by a plugin whose
-- handler does what the conversation has the plugin do, and must put out the
-- plugin's lines: the same messages and the same pieces of files, in order.
--
-- noodleOS is held to the same files from its side (its integration tests'
-- Test.Golden), so the two can't come apart, nor either from what a plugin
-- written by someone else was written to.
module Golden (spec) where

import Control.Concurrent (forkIO)
import Control.Monad (forM_, replicateM)
import Data.Aeson (Value(..))
import Data.Aeson qualified as Aeson
import Data.Aeson.KeyMap qualified as KeyMap
import Data.ByteString (ByteString)
import Data.ByteString qualified as BS
import Data.IORef
import Data.Text qualified as T
import Data.Text.Encoding qualified as TE
import Data.Text.IO qualified as T
import NoodleOS.Sidecar.Plugin
import NoodleOS.Sidecar.Protocol
import System.IO (Handle, hClose, hFlush)
import System.Process (createPipe)
import System.Timeout (timeout)
import Test.Hspec


-- | A line of a conversation: a message, or a piece of a file on a stream.
data Said = Said Message | Piece Int ByteString
  deriving (Show, Eq)


-- | What noodleOS sends, and what the plugin sends back before noodleOS speaks again.
data Exchange = Exchange { asked :: [Said], answered :: [Said] }


conversation :: FilePath -> IO [Exchange]
conversation path = exchanges . concatMap line . T.lines <$> T.readFile path
  where
    line l = case T.splitAt 3 (T.strip l) of
      ("-->", said) -> [(True, read' (T.strip said))]
      ("<--", said) -> [(False, read' (T.strip said))]
      _             -> []
    read' said = case T.stripPrefix "stream " said of
      Just piece | (number, bytes) <- T.breakOn ":" piece
                 , Just text <- Aeson.decodeStrict (TE.encodeUtf8 (T.drop 1 bytes)) -> Piece (read (T.unpack number)) (TE.encodeUtf8 text)
      _ -> either (error . (("unreadable line: " <> T.unpack said <> ": ") <>) . T.unpack) Said (messageFromJSON (TE.encodeUtf8 said))
    exchanges [] = []
    exchanges said =
      let (asked, rest)     = span fst said
          (answered, later) = break fst rest
      in Exchange (map snd asked) (map snd answered) : exchanges later


-- | A plugin that does what the conversation has the plugin do next
-- (`doing`), and notes what it was written (`written`).
speaking :: Value -> IORef [Said] -> IORef ByteString -> Host -> Plugin
speaking manifest doing written host = Plugin
  { manifest
  , concurrency = 4
  , handle = \call -> do
      let taken acc = call.receive >>= maybe (pure acc) (taken . (acc <>))
      taken "" >>= writeIORef written
      let go = \case
            Said (Notification "changed" v) : more | Just (String target) <- field "target" v -> host.changed target >> go more
            Said (Notification "credential" v) : more | Just (String target) <- field "target" v, Just credential <- field "credential" v ->
              host.renewed target credential >> go more
            Piece _ bytes : more -> (if BS.null bytes then pure () else call.send bytes) >> go more
            [Said (Response _ (Right v))] -> pure v
            [Said (Response _ (Left e))]  -> failWith (maybe "internal" id e.kind) e.message
            other -> error ("the runtime has no way to say " <> show other)
      readIORef doing >>= go
  }
  where
    field k = \case
      Object o -> KeyMap.lookup k o
      _        -> Nothing


-- | Say noodleOS's side of a conversation to the runtime; what it puts out
-- must be the plugin's side.
heldTo :: FilePath -> Expectation
heldTo path = do
  said <- conversation path
  manifest <- case said of
    Exchange _ [Said (Response _ (Right m))] : _ -> pure m
    _ -> fail "the conversation doesn't start with the handshake"
  (pin, toPlugin)     <- createPipe
  (fromPlugin, pout)  <- createPipe
  doing   <- newIORef []
  written <- newIORef ""
  buffer  <- newIORef ""
  _ <- forkIO (runPluginOn pin pout (pure . speaking manifest doing written))
  forM_ said \exchange -> do
    writeIORef doing exchange.answered
    forM_ exchange.asked \line -> BS.hPut toPlugin (encodeFrame (frameOf line))
    hFlush toPlugin
    got <- timeout 5000000 (replicateM (length exchange.answered) (receive fromPlugin buffer))
    got `shouldBe` Just exchange.answered
    case [ bytes | Piece _ bytes <- exchange.asked ] of
      []     -> pure ()
      pieces -> readIORef written `shouldReturn` mconcat pieces
  hClose toPlugin
  where
    frameOf = \case
      Said message       -> JsonFrame (encodeMessage message)
      Piece stream bytes -> DataFrame stream bytes


receive :: Handle -> IORef ByteString -> IO Said
receive from buffer = do
  buf <- readIORef buffer
  case decodeFrame buf of
    Right (Just (frame, rest)) -> do
      writeIORef buffer rest
      case frame of
        DataFrame stream bytes -> pure (Piece stream bytes)
        JsonFrame body         -> either (fail . T.unpack) (pure . Said) (messageFromJSON body)
    Right Nothing -> do
      more <- BS.hGetSome from 65536
      if BS.null more then fail "the plugin closed its output" else writeIORef buffer (buf <> more) >> receive from buffer
    Left e -> fail (T.unpack e)


spec :: Spec
spec = describe "The plugin protocol, as written down (test/golden)" do
  it "the runtime says the plugin's side of a backend plugin's conversation to the letter" do
    heldTo "test/golden/backend-plugin.txt"

  it "and of an auth plugin's that checks passwords" do
    heldTo "test/golden/auth-plugin.txt"

  it "and of one people sign in through elsewhere" do
    heldTo "test/golden/auth-redirect-plugin.txt"
