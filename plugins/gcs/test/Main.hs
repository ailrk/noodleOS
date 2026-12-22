{-# LANGUAGE TupleSections #-}
-- | The Cloud Storage plugin, against a bucket in memory (FakeGCS).
module Main (main) where

import Control.Concurrent (threadDelay)
import Control.Concurrent.STM
import Control.Exception (try)
import Data.Aeson (Value(..), object, (.=))
import Data.Aeson qualified as Aeson
import Data.Aeson.Key qualified as Key
import Data.Aeson.KeyMap qualified as KeyMap
import Data.Aeson.Types (Pair)
import Data.ByteString (ByteString)
import Data.ByteString qualified as BS
import Data.IORef
import Data.List (sort)
import Data.Map.Strict qualified as Map
import Data.Text (Text)
import FakeGCS
import Network.HTTP.Client (defaultManagerSettings, newManager)
import Network.Wai.Handler.Warp (testWithApplication)
import NoodleOS.GCS.Bucket (foldersAbove)
import NoodleOS.GCS.Plugin (Env(..), newEnv, plugin)
import NoodleOS.Sidecar.Plugin (Call(..), Host(..), Plugin(..), PluginError(..))
import System.Directory (getTemporaryDirectory)
import System.FilePath ((</>))
import NoodleOS.Sidecar.Contract qualified as Contract
import Test.Hspec
import Test.QuickCheck (withMaxSuccess)


data World = World { fake :: Fake, env :: Env, creds :: FilePath, nudges :: IORef [Text] }


withWorld :: (World -> IO a) -> IO a
withWorld k = do
  fake <- newFake
  testWithApplication (pure (app fake)) \port -> do
    atomically (writeTVar fake.port port)
    manager <- newManager defaultManagerSettings
    env0 <- newEnv manager
    let here = "http://127.0.0.1:" <> show port
    tmp <- getTemporaryDirectory
    let creds = tmp </> ("noodleos-gcs-test-" <> show port <> ".json")
    BS.writeFile creds $ BS.toStrict $ Aeson.encode $ object
      [ "type" .= ("authorized_user" :: Text), "client_id" .= ("cid" :: Text), "client_secret" .= ("secret" :: Text)
      , "refresh_token" .= ("good" :: Text), "token_uri" .= (here <> "/token") ]
    nudges <- newIORef []
    k World { fake, env = env0 { storage = here, pubsub = here, chunkSize = 256 * 1024, cacheFor = 0 }, creds, nudges }


-- | A request, as noodleOS would send it; what was sent back as bytes, and its answer.
request :: World -> Text -> [Pair] -> [ByteString] -> IO (Either PluginError Value, ByteString)
request w method params upload = do
  sent   <- newIORef ""
  chunks <- newIORef upload
  let call = Call
        { method
        , params  = object (("target" .= ("t1" :: Text)) : params)
        , send    = \b -> modifyIORef' sent (<> b)
        , receive = atomicModifyIORef' chunks \case
            (c : cs) -> (cs, Just c)
            []       -> ([], Nothing)
        }
  r <- try ((plugin w.env Host { changed = \t -> modifyIORef' w.nudges (t :), renewed = \_ _ -> pure () }).handle call)
  (r,) <$> readIORef sent

ok :: World -> Text -> [Pair] -> IO Value
ok w m ps = request w m ps [] >>= either (fail . show) pure . fst

failsWith :: World -> Text -> [Pair] -> IO Text
failsWith w m ps = request w m ps [] >>= either (pure . (.kind)) (fail . ("expected an error, got " <>) . show) . fst

open :: World -> [Pair] -> IO (Either PluginError Value)
open w settings = fst <$> request w "target/open" [ "config" .= object ([ "credentials" .= w.creds ] <> settings) ] []

opened :: (World -> IO a) -> IO a
opened k = withWorld \w -> open w [ "bucket" .= ("photos" :: Text) ] >>= either (fail . show) (const (k w))

field :: Text -> Value -> Maybe Value
field k = \case
  Object o -> KeyMap.lookup (Key.fromText k) o
  _        -> Nothing

paths :: Value -> [Text]
paths = \case
  Array xs -> sort [ p | x <- foldr (:) [] xs, Just (String p) <- [field "path" x] ]
  _        -> []

path :: Text -> [Pair]
path p = [ "path" .= p ]

names :: World -> IO [Text]
names w = Map.keys <$> readTVarIO w.fake.objects

contents :: World -> Text -> IO (Maybe ByteString)
contents w name = Map.lookup name <$> readTVarIO w.fake.objects


main :: IO ()
main = hspec do
  describe "a name's folders" do
    it "are every folder it's in; a folder's marker is in the folder it marks" do
      foldersAbove "a/b/c.txt" `shouldBe` ["/a/b", "/a", "/"]
      foldersAbove "top.txt"   `shouldBe` ["/"]
      foldersAbove "a/b/"      `shouldBe` ["/a/b", "/a", "/"]

  describe "opening a bucket" do
    it "opens one that's there; says so of one that isn't, or isn't ours" do
      withWorld \w -> do
        Right v <- open w [ "bucket" .= ("photos" :: Text) ]
        field "location" v `shouldBe` Just (String "gs://photos")
        Left missing <- open w [ "bucket" .= ("nowhere" :: Text) ]
        (missing.kind, missing.message) `shouldBe` ("invalid_path", "There's no bucket by that name")
        Left theirs <- open w [ "bucket" .= ("theirs" :: Text) ]
        theirs.kind `shouldBe` "denied"
    it "wants credentials" do
      withWorld \w -> do
        (r, _) <- request w "target/open" [ "config" .= object [ "bucket" .= ("photos" :: Text) ] ] []
        either (.kind) (const "opened") r `shouldBe` "invalid_path"

  describe "a bucket as files" do
    it "does what every storage must: any run of writes, folders, renames, moves and deletes leaves what a map would hold" do
      withMaxSuccess 40 $ Contract.holds True \k -> withWorld \w -> do
        atomically (writeTVar w.fake.objects Map.empty)
        open w [ "bucket" .= ("photos" :: Text) ] >>= either (fail . show) (const (k (Contract.viaPlugin (request w))))
    it "lists by folder, however many pages Google answers in; stats files, folders, and what isn't there" do
      opened \w -> do
        (paths <$> ok w "list" (path "/"))          `shouldReturn` ["/2026", "/top.txt"]
        (paths <$> ok w "list" (path "/2026"))      `shouldReturn` ["/2026/notes.txt", "/2026/trip"]
        (paths <$> ok w "list" (path "/2026/trip")) `shouldReturn` ["/2026/trip/a.jpg", "/2026/trip/b.jpg", "/2026/trip/c.jpg"]
        (field "type" <$> ok w "stat" (path "/2026/trip")) `shouldReturn` Just (String "dir")
        (field "type" <$> ok w "stat" (path "/"))          `shouldReturn` Just (String "dir")
        notes <- ok w "stat" (path "/2026/notes.txt")
        (field "type" notes, field "size" notes) `shouldBe` (Just (String "file"), Just (Number 10))
        failsWith w "stat" (path "/2026/tri") `shouldReturn` "not_found"
    it "reads a file whole, and a range of it" do
      opened \w -> do
        (snd <$> request w "read" (path "/2026/notes.txt") []) `shouldReturn` "0123456789"
        (snd <$> request w "read" (path "/2026/notes.txt" <> [ "offset" .= (3 :: Int), "length" .= (4 :: Int) ]) []) `shouldReturn` "3456"
        (snd <$> request w "read" (path "/2026/notes.txt" <> [ "offset" .= (8 :: Int) ]) []) `shouldReturn` "89"
        failsWith w "read" (path "/nope.txt") `shouldReturn` "not_found"
    it "writes a file of any size, in chunks: what arrives is what was sent" do
      opened \w -> do
        let big = [ BS.replicate 100000 (fromIntegral n) | n <- [1 .. 7 :: Int] ]   -- more than two chunks
        (r, _) <- request w "write" (path "/2026/big.bin") big
        either (fail . show) (const (pure ())) r
        contents w "2026/big.bin" `shouldReturn` Just (BS.concat big)
        _ <- request w "write" (path "/empty.txt") []
        contents w "empty.txt" `shouldReturn` Just ""
        failsWith w "write" (path "/") `shouldReturn` "denied"
    it "makes files and folders, but not where something is" do
      opened \w -> do
        made <- ok w "newFolder" (path "/2027")
        (field "type" made, field "path" made) `shouldBe` (Just (String "dir"), Just (String "/2027"))
        contents w "2027/" `shouldReturn` Just ""
        -- The folder is there though empty, and its marker isn't a file in it.
        (paths <$> ok w "list" (path "/"))     `shouldReturn` ["/2026", "/2027", "/top.txt"]
        (paths <$> ok w "list" (path "/2027")) `shouldReturn` []
        file <- ok w "newFile" (path "/2027/new.txt")
        field "size" file `shouldBe` Just (Number 0)
        failsWith w "newFile" (path "/2027/new.txt") `shouldReturn` "exists"
        failsWith w "newFolder" (path "/2026")       `shouldReturn` "exists"
    it "renames and moves a file; a taken name is refused" do
      opened \w -> do
        _ <- ok w "rename" (path "/top.txt" <> [ "name" .= ("first.txt" :: Text) ])
        contents w "first.txt" `shouldReturn` Just "top"
        contents w "top.txt"   `shouldReturn` Nothing
        _ <- ok w "move" [ "moves" .= [ [ "/first.txt", "/2026/first.txt" :: Text ] ] ]
        contents w "2026/first.txt" `shouldReturn` Just "top"
        failsWith w "rename" (path "/2026/first.txt" <> [ "name" .= ("notes.txt" :: Text) ]) `shouldReturn` "exists"
        failsWith w "move" [ "moves" .= [ [ "/2026/first.txt", "/2026/notes.txt" :: Text ] ] ] `shouldReturn` "exists"
        contents w "2026/notes.txt" `shouldReturn` Just "0123456789"
        failsWith w "rename" (path "/2026/first.txt" <> [ "name" .= ("a/b" :: Text) ])       `shouldReturn` "invalid_path"
    it "moves and deletes a folder with all that's in it, and nothing else" do
      opened \w -> do
        elsewhere w.fake "2026/trip2/keep.jpg" (Just "k")   -- its name starts the same, but it isn't in the folder
        _ <- ok w "move" [ "moves" .= [ [ "/2026/trip", "/moved" :: Text ] ] ]
        names w `shouldReturn` ["2026/notes.txt", "2026/trip2/keep.jpg", "moved/a.jpg", "moved/b.jpg", "moved/c.jpg", "top.txt"]
        contents w "moved/b.jpg" `shouldReturn` Just "bbbb"
        _ <- ok w "delete" (path "/moved")
        names w `shouldReturn` ["2026/notes.txt", "2026/trip2/keep.jpg", "top.txt"]
        _ <- ok w "delete" (path "/top.txt")
        names w `shouldReturn` ["2026/notes.txt", "2026/trip2/keep.jpg"]
        failsWith w "delete" (path "/gone") `shouldReturn` "not_found"
        failsWith w "delete" (path "/")     `shouldReturn` "denied"
    it "says how much is used: every object's size" do
      opened \w -> (field "used" <$> ok w "usage" []) `shouldReturn` Just (Number 25)

  describe "listings" do
    it "are kept a little while, and forgotten for every folder a change is in" do
      withWorld \w0 -> do
        let w = w0 { env = w0.env { cacheFor = 60 } }
        Right _ <- open w [ "bucket" .= ("photos" :: Text) ]
        let listed = readTVarIO w.fake.asked
        _ <- ok w "list" (path "/2026/trip")
        asked <- listed
        _ <- ok w "list" (path "/2026/trip")
        listed `shouldReturn` asked
        -- A new name deep down makes folders all the way up.
        _ <- request w "write" (path "/new/deep/x.txt") ["x"]
        (paths <$> ok w "list" (path "/")) `shouldReturn` ["/2026", "/new", "/top.txt"]

  describe "what others do to the bucket" do
    it "can't be asked where the bucket tells nowhere" do
      opened \w -> failsWith w "changes/since" [ "cursor" .= ("0" :: Text) ] `shouldReturn` "unsupported"
    it "is told by its subscription: noodleOS is nudged, handed the folders, and the events are acknowledged" do
      withWorld \w0 -> do
        let w = w0 { env = w0.env { cacheFor = 60 } }
        Right _ <- open w [ "bucket" .= ("photos" :: Text), "subscription" .= ("projects/p/subscriptions/s" :: Text) ]
        (field "cursor" <$> ok w "changes/since" []) `shouldReturn` Just (String "0")
        (paths <$> ok w "list" (path "/2026/trip")) `shouldReturn` ["/2026/trip/a.jpg", "/2026/trip/b.jpg", "/2026/trip/c.jpg"]
        elsewhere w.fake "2026/trip/d.jpg" (Just "d")
        atomically (modifyTVar' w.fake.events (<> [("ack-other", "another-bucket", "x.txt")]))
        waitFor (not . null <$> readIORef w.nudges)
        readIORef w.nudges `shouldReturn` ["t1"]
        changes <- ok w "changes/since" [ "cursor" .= ("0" :: Text) ]
        field "cursor" changes `shouldBe` Just (String "1")
        (paths <$> maybe (fail "no changes") pure (field "changes" changes)) `shouldReturn` ["/", "/2026", "/2026/trip"]
        -- The kept listing went with the event.
        (paths <$> ok w "list" (path "/2026/trip")) `shouldReturn` ["/2026/trip/a.jpg", "/2026/trip/b.jpg", "/2026/trip/c.jpg", "/2026/trip/d.jpg"]
        waitFor ((== 2) . length <$> readTVarIO w.fake.acked)
        -- Handed on once.
        again <- ok w "changes/since" [ "cursor" .= ("1" :: Text) ]
        (paths <$> maybe (fail "no changes") pure (field "changes" again)) `shouldReturn` []
        _ <- ok w "target/close" []
        pure ()

  describe "the handshake" do
    it "says what the plugin is, and what it can do" do
      withWorld \w -> do
        let m = (plugin w.env Host { changed = const (pure ()), renewed = \_ _ -> pure () }).manifest
        field "label" m `shouldBe` Just (String "Google Cloud Storage")
        (field "supports" m >>= field "folders") `shouldBe` Just (Bool True)
  where
    waitFor :: IO Bool -> IO ()
    waitFor done = go (100 :: Int)
      where go n = done >>= \ok' -> if ok' then pure () else if n == 0 then fail "it never happened" else threadDelay 50000 >> go (n - 1)
