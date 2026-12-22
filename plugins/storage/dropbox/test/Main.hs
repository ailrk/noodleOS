{-# LANGUAGE TupleSections #-}
-- | The Dropbox plugin, against a Dropbox in memory (FakeDropbox).
module Main (main) where

import Control.Concurrent (threadDelay)
import Control.Concurrent.STM
import Control.Exception (try)
import Control.Monad (unless)
import Data.Aeson (Value(..), object, (.=))
import Data.Aeson.Key qualified as Key
import Data.Aeson.KeyMap qualified as KeyMap
import Data.Aeson.Types (Pair)
import Data.ByteString (ByteString)
import Data.ByteString qualified as BS
import Data.IORef
import Data.List (sort)
import Data.Map.Strict qualified as Map
import Data.Text (Text)
import Data.Text qualified as T
import FakeDropbox
import Network.HTTP.Client (defaultManagerSettings, newManager)
import Network.Wai.Handler.Warp (testWithApplication)
import NoodleOS.Dropbox.Plugin (Env(..), newEnv, plugin)
import NoodleOS.Sidecar.Plugin (Call(..), Host(..), Plugin(..), PluginError(..))
import NoodleOS.Sidecar.Contract qualified as Contract
import Test.Hspec
import Test.QuickCheck (withMaxSuccess)


data World = World { fake :: Fake, env :: Env, nudges :: IORef [Text], folder :: Text }


withWorld :: (World -> IO a) -> IO a
withWorld k = do
  fake <- newFake
  testWithApplication (pure (app fake)) \port -> do
    manager <- newManager defaultManagerSettings
    env0 <- newEnv manager
    let here = "http://127.0.0.1:" <> show port
    nudges <- newIORef []
    k World { fake, nudges, folder = ""
            , env = env0 { names = here, contents = here, notify = here, signInAt = (here <> "/oauth2/authorize", here <> "/oauth2/token"), chunkSize = 256 * 1024, cacheFor = 0 } }


-- | A request, as noodleOS would send it; what was sent back as bytes, and its answer.
request :: World -> Text -> [Pair] -> [ByteString] -> IO (Either PluginError Value, ByteString)
request w method params upload = do
  sent   <- newIORef ""
  chunks <- newIORef upload
  let call = Call
        { method
        , params  = object ([ "target" .= ("t1" :: Text), "config" .= object [ "app_key" .= ("key" :: Text), "app_secret_env" .= ("" :: Text), "folder" .= w.folder ] ] <> params)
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

-- | Signed in, and open; closed after (nobody waits on the fake any more).
opened :: (World -> IO a) -> IO a
opened = openedAt ""

openedAt :: Text -> (World -> IO a) -> IO a
openedAt folder k = withWorld \w0 -> do
  let w = w0 { folder }
  _ <- ok w "target/open" [ "credential" .= object [ "refresh_token" .= ("r1" :: Text) ] ]
  k w <* request w "target/close" [] []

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

contents :: World -> Text -> IO (Maybe ByteString)
contents w p = (>>= snd) . Map.lookup (T.toLower p) <$> readTVarIO w.fake.files

waitFor :: IO Bool -> IO ()
waitFor done = go (100 :: Int)
  where go n = done >>= \yes -> unless yes (if n == 0 then fail "it never happened" else threadDelay 50000 >> go (n - 1))


main :: IO ()
main = hspec do
  describe "signing in" do
    it "is what a target needs first" do
      withWorld \w -> failsWith w "target/open" [] `shouldReturn` "sign_in"
    it "sends the browser to Dropbox, and trades what comes back for a credential the target opens with" do
      withWorld \w -> do
        begun <- ok w "auth/begin" [ "redirect" .= ("http://files.test/targets/t1/signed-in" :: Text) ]
        Just (String url) <- pure (field "url" begun)
        url `shouldSatisfy` T.isInfixOf "/oauth2/authorize?client_id=key&"
        url `shouldSatisfy` T.isInfixOf "token_access_type=offline"
        url `shouldSatisfy` T.isInfixOf "code_challenge_method=S256"
        let state = T.takeWhile (/= '&') (snd (T.breakOnEnd "state=" url))
        failsWith w "auth/finish" [ "query" .= object [ "code" .= ("wrong" :: Text), "state" .= state ] ] `shouldReturn` "denied"
        begun' <- ok w "auth/begin" [ "redirect" .= ("http://files.test/targets/t1/signed-in" :: Text) ]
        Just (String url') <- pure (field "url" begun')
        finished <- ok w "auth/finish" [ "query" .= object [ "code" .= ("c1" :: Text), "state" .= T.takeWhile (/= '&') (snd (T.breakOnEnd "state=" url')) ] ]
        Just credential <- pure (field "credential" finished)
        credential `shouldBe` object [ "refresh_token" .= ("r1" :: Text) ]
        opened' <- ok w "target/open" [ "credential" .= credential ]
        field "location" opened' `shouldBe` Just (String "dropbox://me@example.com")
        _ <- request w "target/close" [] []
        pure ()
    it "asks for a new sign-in when the one kept is no longer good" do
      withWorld \w -> failsWith w "target/open" [ "credential" .= object [ "refresh_token" .= ("revoked" :: Text) ] ] `shouldReturn` "sign_in"

  describe "a Dropbox as files" do
    it "does what every storage must: any run of writes, folders, renames, moves and deletes leaves what a map would hold" do
      withMaxSuccess 40 $ Contract.holds True \k -> withWorld \w -> do
        atomically (writeTVar w.fake.files Map.empty)
        _ <- ok w "target/open" [ "credential" .= object [ "refresh_token" .= ("r1" :: Text) ] ]
        k (Contract.viaPlugin (request w)) <* request w "target/close" [] []
    it "lists by folder, however many answers that takes; stats files, folders, and what isn't there" do
      opened \w -> do
        (paths <$> ok w "list" (path "/"))            `shouldReturn` ["/Photos", "/Top.txt"]
        (paths <$> ok w "list" (path "/Photos/2026")) `shouldReturn` ["/Photos/2026/a.jpg", "/Photos/2026/b.jpg", "/Photos/2026/c.jpg"]
        (field "type" <$> ok w "stat" (path "/Photos")) `shouldReturn` Just (String "dir")
        (field "type" <$> ok w "stat" (path "/"))       `shouldReturn` Just (String "dir")
        notes <- ok w "stat" (path "/Photos/notes.txt")
        (field "type" notes, field "size" notes) `shouldBe` (Just (String "file"), Just (Number 10))
        failsWith w "stat" (path "/nope.txt")     `shouldReturn` "not_found"
        failsWith w "list" (path "/nope")         `shouldReturn` "not_found"
        failsWith w "list" (path "/Top.txt")      `shouldReturn` "not_found"
        failsWith w "stat" (path "/Photos/../Top.txt") `shouldReturn` "invalid_path"
    it "serves a folder of the Dropbox as the whole target" do
      openedAt "Photos/" \w -> do
        (paths <$> ok w "list" (path "/")) `shouldReturn` ["/2026", "/notes.txt"]
        (snd <$> request w "read" (path "/notes.txt") []) `shouldReturn` "0123456789"
        failsWith w "stat" (path "/Top.txt") `shouldReturn` "not_found"
        failsWith w "delete" (path "/")      `shouldReturn` "denied"
    it "reads a file whole, and a range of it; from past its end, nothing" do
      opened \w -> do
        (snd <$> request w "read" (path "/Photos/notes.txt") []) `shouldReturn` "0123456789"
        (snd <$> request w "read" (path "/Photos/notes.txt" <> [ "offset" .= (3 :: Int), "length" .= (4 :: Int) ]) []) `shouldReturn` "3456"
        (snd <$> request w "read" (path "/Photos/notes.txt" <> [ "offset" .= (8 :: Int) ]) [])  `shouldReturn` "89"
        (request w "read" (path "/Photos/notes.txt" <> [ "offset" .= (99 :: Int) ]) []) >>= \(r, sent) -> (either (.kind) (const "ok") r, sent) `shouldBe` ("ok", "")
        failsWith w "read" (path "/nope.txt") `shouldReturn` "not_found"
        failsWith w "read" (path "/Photos")   `shouldReturn` "invalid_path"
    it "writes a file of any size, in one call or in chunks: what arrives is what was sent" do
      opened \w -> do
        let big = [ BS.replicate 100000 (fromIntegral n) | n <- [1 .. 7 :: Int] ]   -- more than two chunks
        (r, _) <- request w "write" (path "/Photos/big.bin") big
        either (fail . show) (const (pure ())) r
        contents w "/Photos/big.bin" `shouldReturn` Just (BS.concat big)
        _ <- request w "write" (path "/Top.txt") ["new"]
        contents w "/Top.txt" `shouldReturn` Just "new"
        _ <- request w "write" (path "/Ünï cödé 文件 😀.txt") ["x"]
        contents w "/Ünï cödé 文件 😀.txt" `shouldReturn` Just "x"
        (paths <$> ok w "list" (path "/")) `shouldReturn` ["/Photos", "/Top.txt", "/Ünï cödé 文件 😀.txt"]
    it "makes files and folders, but not where something is, whatever the case of its letters" do
      opened \w -> do
        made <- ok w "newFolder" (path "/New")
        (field "type" made, field "path" made) `shouldBe` (Just (String "dir"), Just (String "/New"))
        file <- ok w "newFile" (path "/New/empty.txt")
        field "size" file `shouldBe` Just (Number 0)
        failsWith w "newFile" (path "/top.TXT")   `shouldReturn` "exists"
        contents w "/Top.txt" `shouldReturn` Just "top"
        failsWith w "newFolder" (path "/photos")  `shouldReturn` "exists"
    it "renames and moves files and folders; a taken name is refused" do
      opened \w -> do
        _ <- ok w "rename" (path "/Top.txt" <> [ "name" .= ("First.txt" :: Text) ])
        contents w "/First.txt" `shouldReturn` Just "top"
        _ <- ok w "move" [ "moves" .= [ [ "/First.txt", "/Photos/First.txt" :: Text ], [ "/Photos/2026", "/Trip" ] ] ]
        (paths <$> ok w "list" (path "/Trip")) `shouldReturn` ["/Trip/a.jpg", "/Trip/b.jpg", "/Trip/c.jpg"]
        failsWith w "rename" (path "/Photos/First.txt" <> [ "name" .= ("notes.txt" :: Text) ]) `shouldReturn` "exists"
        failsWith w "rename" (path "/Photos/First.txt" <> [ "name" .= ("a/b" :: Text) ])       `shouldReturn` "invalid_path"
        failsWith w "rename" (path "/gone.txt" <> [ "name" .= ("x.txt" :: Text) ])              `shouldReturn` "not_found"
    it "deletes a file, and a folder with all that's in it" do
      opened \w -> do
        _ <- ok w "delete" (path "/Top.txt")
        _ <- ok w "delete" (path "/Photos")
        shown w.fake `shouldReturn` []
        failsWith w "delete" (path "/Photos") `shouldReturn` "not_found"
        failsWith w "delete" (path "/")       `shouldReturn` "denied"
    it "says how much is used, and how much there is" do
      opened \w -> do
        used <- ok w "usage" []
        (field "used" used, field "total" used) `shouldBe` (Just (Number 25), Just (Number 1000))

  describe "listings" do
    it "are kept a little while, and forgotten for the folder a change is in" do
      withWorld \w0 -> do
        let w = w0 { env = w0.env { cacheFor = 60 } }
        _ <- ok w "target/open" [ "credential" .= object [ "refresh_token" .= ("r1" :: Text) ] ]
        let listed = readTVarIO w.fake.listed
        _ <- ok w "list" (path "/Photos")
        asked <- listed
        _ <- ok w "list" (path "/photos")      -- the same folder, to Dropbox
        listed `shouldReturn` asked
        _ <- request w "write" (path "/Photos/x.txt") ["x"]
        (paths <$> ok w "list" (path "/Photos")) `shouldReturn` ["/Photos/2026", "/Photos/notes.txt", "/Photos/x.txt"]
        _ <- request w "target/close" [] []
        pure ()

  describe "what others do to the Dropbox" do
    it "is told as it happens: noodleOS is nudged, and handed the folders" do
      withWorld \w0 -> do
        let w = w0 { env = w0.env { cacheFor = 60 } }
        _ <- ok w "target/open" [ "credential" .= object [ "refresh_token" .= ("r1" :: Text) ] ]
        (field "cursor" <$> ok w "changes/since" []) `shouldReturn` Just (String "0")
        (paths <$> ok w "list" (path "/Photos/2026")) `shouldReturn` ["/Photos/2026/a.jpg", "/Photos/2026/b.jpg", "/Photos/2026/c.jpg"]
        elsewhere w.fake "/Photos/2026/d.jpg" (Just "d")
        elsewhere w.fake "/Photos/2026/a.jpg" Nothing
        elsewhere w.fake "/New.txt" (Just "n")
        let changedSince cursor = ok w "changes/since" [ "cursor" .= (cursor :: Text) ] >>= maybe (fail "no changes") (pure . paths) . field "changes"
        seen <- newIORef []
        waitFor do
          more <- changedSince "0"
          modifyIORef' seen (<> more)
          (== ["/", "/Photos/2026"]) . sort <$> readIORef seen
        readIORef w.nudges >>= (`shouldSatisfy` (not . null))
        -- The kept listing went with what was told.
        (paths <$> ok w "list" (path "/Photos/2026")) `shouldReturn` ["/Photos/2026/b.jpg", "/Photos/2026/c.jpg", "/Photos/2026/d.jpg"]
        _ <- request w "target/close" [] []
        pure ()
    it "is told only of what's in the target's folder" do
      openedAt "/Photos" \w -> do
        elsewhere w.fake "/Elsewhere.txt" (Just "e")
        elsewhere w.fake "/Photos/2026/d.jpg" (Just "d")
        let changedSince = ok w "changes/since" [ "cursor" .= ("0" :: Text) ] >>= maybe (fail "no changes") (pure . paths) . field "changes"
        seen <- newIORef []
        waitFor (changedSince >>= \more -> modifyIORef' seen (<> more) >> (not . null <$> readIORef seen))
        threadDelay 300000
        more <- changedSince
        ((<> more) <$> readIORef seen) `shouldReturn` ["/2026"]

    it "is waited for only while the target is open" do
      withWorld \w -> do
        _ <- ok w "target/open" [ "credential" .= object [ "refresh_token" .= ("r1" :: Text) ] ]
        waitFor ((> 1) <$> readTVarIO w.fake.waited)
        _ <- ok w "target/close" []
        threadDelay 700000      -- (longer than the fake keeps anyone waiting)
        after' <- readTVarIO w.fake.waited
        threadDelay 1200000
        readTVarIO w.fake.waited `shouldReturn` after'

  describe "the handshake" do
    it "says what the plugin is, and that it's signed in to" do
      withWorld \w -> do
        let m = (plugin w.env Host { changed = const (pure ()), renewed = \_ _ -> pure () }).manifest
        field "label" m `shouldBe` Just (String "Dropbox")
        (field "supports" m >>= field "signIn") `shouldBe` Just (Bool True)
