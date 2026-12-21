{-# LANGUAGE TupleSections #-}
-- | The OneNote plugin, against a fake Microsoft (FakeGraph): signing in,
-- the naming of notebooks, sections and pages as paths, every request of
-- the protocol, and what OneNote's API can't do said as such.
module Main (main) where

import Control.Concurrent.STM
import Control.Exception (try)
import Data.Aeson (Value(..), object, (.=))
import Data.Aeson.Key qualified as Key
import Data.Aeson.KeyMap qualified as KeyMap
import Data.Aeson.Types (Pair)
import Data.ByteString (ByteString)
import Data.IORef
import Data.List (sort)
import Data.Map.Strict qualified as Map
import Data.Text (Text)
import Data.Text qualified as T
import FakeGraph
import Network.HTTP.Client (defaultManagerSettings, newManager)
import Network.Wai.Handler.Warp (testWithApplication)
import NoodleOS.OneNote.Plugin (Env(..), newEnv, plugin)
import NoodleOS.Sidecar.Plugin (Call(..), Host(..), Plugin(..), PluginError(..))
import System.Environment (setEnv)
import Test.Hspec


data World = World { fake :: Fake, env :: Env, renewals :: IORef [(Text, Value)] }


withWorld :: (World -> IO a) -> IO a
withWorld k = do
  fake <- newFake
  testWithApplication (pure (app fake)) \port -> do
    atomically (writeTVar fake.port port)
    setEnv "NOODLEOS_TEST_ONENOTE_SECRET" "hush"
    manager <- newManager defaultManagerSettings
    env0 <- newEnv manager
    let here = "http://127.0.0.1:" <> show port
    renewals <- newIORef []
    k World { fake, env = env0 { graph = here <> "/v1.0", signInAt = here, cacheFor = 0 }, renewals }


settings :: Value
settings = object [ "client_id" .= ("app" :: Text), "tenant" .= ("" :: Text), "client_secret_env" .= ("NOODLEOS_TEST_ONENOTE_SECRET" :: Text) ]


-- | A request, as noodleOS would send it; what was sent back as bytes, and its answer.
request :: World -> Text -> [Pair] -> [ByteString] -> IO (Either PluginError Value, ByteString)
request w method params upload = do
  sent   <- newIORef ""
  chunks <- newIORef upload
  let call = Call
        { method
        , params  = object ([ "target" .= ("t1" :: Text), "config" .= settings ] <> params)
        , send    = \b -> modifyIORef' sent (<> b)
        , receive = atomicModifyIORef' chunks \case
            (c : cs) -> (cs, Just c)
            []       -> ([], Nothing)
        }
      host = Host { changed = const (pure ()), renewed = \t c -> modifyIORef' w.renewals ((t, c) :) }
  r <- try ((plugin w.env host).handle call)
  (r,) <$> readIORef sent

ok :: World -> Text -> [Pair] -> IO Value
ok w m ps = request w m ps [] >>= either (fail . show) pure . fst

failsWith :: World -> Text -> [Pair] -> IO Text
failsWith w m ps = request w m ps [] >>= either (pure . (.kind)) (fail . ("expected an error, got " <>) . show) . fst

-- | Signed in: opened with the refresh token that's good at the start.
opened :: (World -> IO a) -> IO a
opened k = withWorld \w -> ok w "target/open" [ "credential" .= object [ "refresh_token" .= ("r1" :: Text) ] ] >> k w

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

named :: World -> Text -> IO [Text]
named w kind = sort . map (.name) . filter ((== kind) . (.kind)) . Map.elems <$> readTVarIO w.fake.things


main :: IO ()
main = hspec do
  describe "signing in" do
    it "is what a target needs first" do
      withWorld \w -> failsWith w "target/open" [] `shouldReturn` "sign_in"
    it "sends the browser to Microsoft, and trades what comes back for a credential the target opens with" do
      withWorld \w -> do
        begun <- ok w "auth/begin" [ "redirect" .= ("http://files.test/targets/t1/signed-in" :: Text) ]
        Just (String url) <- pure (field "url" begun)
        url `shouldSatisfy` T.isInfixOf "/common/oauth2/v2.0/authorize?client_id=app&"
        url `shouldSatisfy` T.isInfixOf "scope=Notes.ReadWrite%20offline_access"
        url `shouldSatisfy` T.isInfixOf "code_challenge_method=S256"
        let state = T.takeWhile (/= '&') (snd (T.breakOnEnd "state=" url))
        -- An answer that isn't this sign-in's is refused, and ends it.
        failsWith w "auth/finish" [ "query" .= object [ "code" .= ("c1" :: Text), "state" .= ("someone-else" :: Text) ] ] `shouldReturn` "denied"
        failsWith w "auth/finish" [ "query" .= object [ "code" .= ("c1" :: Text), "state" .= state ] ] `shouldReturn` "denied"
        begun' <- ok w "auth/begin" [ "redirect" .= ("http://files.test/targets/t1/signed-in" :: Text) ]
        Just (String url') <- pure (field "url" begun')
        let state' = T.takeWhile (/= '&') (snd (T.breakOnEnd "state=" url'))
        finished <- ok w "auth/finish" [ "query" .= object [ "code" .= ("c1" :: Text), "state" .= state' ] ]
        Just credential <- pure (field "credential" finished)
        credential `shouldBe` object [ "refresh_token" .= ("r2" :: Text) ]
        _ <- ok w "target/open" [ "credential" .= credential ]
        (paths <$> ok w "list" (path "/")) `shouldReturn` ["/Home", "/Misc", "/Work"]
    it "hands noodleOS the refresh token Microsoft replaced the old one with" do
      opened \w -> readIORef w.renewals `shouldReturn` [("t1", object [ "refresh_token" .= ("r2" :: Text) ])]
    it "asks for a new sign-in when the one kept is no longer good" do
      withWorld \w -> failsWith w "target/open" [ "credential" .= object [ "refresh_token" .= ("r0" :: Text) ] ] `shouldReturn` "sign_in"

  describe "notebooks as files" do
    it "lists notebooks, their sections and groups, and a section's pages, however many pages Graph answers in" do
      opened \w -> do
        (paths <$> ok w "list" (path "/"))                `shouldReturn` ["/Home", "/Misc", "/Work"]
        (paths <$> ok w "list" (path "/Work"))            `shouldReturn` ["/Work/2026", "/Work/Meetings"]
        (paths <$> ok w "list" (path "/Work/2026"))       `shouldReturn` ["/Work/2026/Plans"]
        (paths <$> ok w "list" (path "/Home"))            `shouldReturn` []
        (field "type" <$> ok w "stat" (path "/Work/2026")) `shouldReturn` Just (String "dir")
        (field "type" <$> ok w "stat" (path "/"))          `shouldReturn` Just (String "dir")
    it "names pages as files: two of one title apart, one without a title, a slash in one" do
      opened \w -> do
        (paths <$> ok w "list" (path "/Work/Meetings")) `shouldReturn`
          ["/Work/Meetings/Monday (~bbbb2222).html", "/Work/Meetings/Monday.html", "/Work/Meetings/Untitled.html"]
        (paths <$> ok w "list" (path "/Work/2026/Plans")) `shouldReturn` ["/Work/2026/Plans/Budget ∕ Q1.html"]
        page <- ok w "stat" (path "/Work/Meetings/Monday.html")
        (field "type" page, field "mime" page) `shouldBe` (Just (String "file"), Just (String "text/html"))
        failsWith w "stat" (path "/Work/Meetings/Tuesday.html") `shouldReturn` "not_found"
        failsWith w "list" (path "/Work/Meetings/Monday.html")  `shouldReturn` "not_found"
    it "reads a page as HTML, and a range of it" do
      opened \w -> do
        (snd <$> request w "read" (path "/Work/Meetings/Monday (~bbbb2222).html") []) `shouldReturn` "<html><body>second</body></html>"
        (snd <$> request w "read" (path "/Work/Meetings/Monday (~bbbb2222).html" <> [ "offset" .= (12 :: Int), "length" .= (6 :: Int) ]) []) `shouldReturn` "second"
        failsWith w "read" (path "/Work/Meetings") `shouldReturn` "unsupported"

  describe "changing pages" do
    it "writes a new page under the name given, whatever title its HTML has; written again, it takes the old one's place" do
      opened \w -> do
        (r, _) <- request w "write" (path "/Work/Meetings/Notes.html") ["<html><head><title>Something else</title>", "</head><body>one</body></html>"]
        either (fail . show) (const (pure ())) r
        pagesIn w.fake "sec-meet" `shouldReturn` ["Monday", "Monday", "", "Notes"]
        _ <- request w "write" (path "/Work/Meetings/Notes.html") ["<html><body>two</body></html>"]
        pagesIn w.fake "sec-meet" `shouldReturn` ["Monday", "Monday", "", "Notes"]
        (snd <$> request w "read" (path "/Work/Meetings/Notes.html") []) `shouldReturn` "<html><body>two</body></html>"
    it "keeps only pages, and only in sections" do
      opened \w -> do
        (fst <$> request w "write" (path "/Work/Meetings/photo.jpg") ["x"]) >>= either (\e -> e.kind `shouldBe` "unsupported") (const (fail "took a photo"))
        (fst <$> request w "write" (path "/Work/Notes.html") ["x"])         >>= either (\e -> e.kind `shouldBe` "unsupported") (const (fail "took a page in a notebook"))
        failsWith w "newFile" (path "/Notes.html") `shouldReturn` "unsupported"
    it "makes an empty page; a taken name is refused" do
      opened \w -> do
        failsWith w "newFile" (path "/Home/../Work/Meetings/Sneaky.html") `shouldReturn` "invalid_path"
        made <- ok w "newFile" (path "/Work/Meetings/A <new> page.html")
        field "path" made `shouldBe` Just (String "/Work/Meetings/A <new> page.html")
        pagesIn w.fake "sec-meet" `shouldReturn` ["Monday", "Monday", "", "A <new> page"]
        failsWith w "newFile" (path "/Work/Meetings/Monday.html") `shouldReturn` "exists"
    it "renames a page, by its title; one of two with a title, the right one" do
      opened \w -> do
        _ <- ok w "rename" (path "/Work/Meetings/Monday (~bbbb2222).html" <> [ "name" .= ("Tuesday.html" :: Text) ])
        pagesIn w.fake "sec-meet" `shouldReturn` ["Monday", "Tuesday", ""]
        failsWith w "rename" (path "/Work/Meetings/Tuesday.html" <> [ "name" .= ("Monday.html" :: Text) ]) `shouldReturn` "exists"
        failsWith w "rename" (path "/Work/Meetings/Tuesday.html" <> [ "name" .= ("Tuesday.txt" :: Text) ]) `shouldReturn` "invalid_path"
    it "moves a page to another section: copied there in OneNote's time, then gone from here" do
      opened \w -> do
        _ <- ok w "move" [ "moves" .= [ [ "/Work/Meetings/Monday.html", "/Work/2026/Plans/Kickoff.html" :: Text ] ] ]
        pagesIn w.fake "sec-meet"  `shouldReturn` ["Monday", ""]
        pagesIn w.fake "sec-plans" `shouldReturn` ["Budget / Q1", "Kickoff"]
        (snd <$> request w "read" (path "/Work/2026/Plans/Kickoff.html" <> [ "offset" .= (49 :: Int), "length" .= (10 :: Int) ]) []) `shouldReturn` "0123456789"
        failsWith w "move" [ "moves" .= [ [ "/Work/Meetings/Untitled.html", "/Work/2026/Plans/Kickoff.html" :: Text ] ] ] `shouldReturn` "exists"
    it "deletes a page" do
      opened \w -> do
        _ <- ok w "delete" (path "/Work/Meetings/Untitled.html")
        pagesIn w.fake "sec-meet" `shouldReturn` ["Monday", "Monday"]

  describe "notebooks and sections" do
    it "are made as folders: a notebook at the top, a section in a notebook or a group" do
      opened \w -> do
        made <- ok w "newFolder" (path "/Travel")
        (field "type" made, field "path" made) `shouldBe` (Just (String "dir"), Just (String "/Travel"))
        _ <- ok w "newFolder" (path "/Travel/Japan")
        _ <- ok w "newFolder" (path "/Work/2026/Reviews")
        named w "notebooks" `shouldReturn` ["Home", "Misc", "Travel", "Work"]
        named w "sections"  `shouldReturn` ["Japan", "Meetings", "Plans", "Reviews"]
        failsWith w "newFolder" (path "/Work/Meetings")        `shouldReturn` "exists"
        failsWith w "newFolder" (path "/Work/Meetings/Nested") `shouldReturn` "unsupported"
        -- What OneNote won't have as a name is said in its words.
        failsWith w "newFolder" (path "/Work/What?")           `shouldReturn` "invalid_path"
    it "can't be renamed, moved or deleted here: OneNote's API can't" do
      opened \w -> do
        failsWith w "delete" (path "/Work/Meetings")                                   `shouldReturn` "unsupported"
        failsWith w "delete" (path "/Home")                                            `shouldReturn` "unsupported"
        failsWith w "rename" (path "/Home" <> [ "name" .= ("House" :: Text) ])          `shouldReturn` "unsupported"
        failsWith w "move" [ "moves" .= [ [ "/Work/Meetings", "/Home/Meetings" :: Text ] ] ] `shouldReturn` "unsupported"
        named w "sections" `shouldReturn` ["Meetings", "Plans"]

  describe "the handshake" do
    it "says what the plugin is, and that it's signed in to" do
      withWorld \w -> do
        let m = (plugin w.env Host { changed = const (pure ()), renewed = \_ _ -> pure () }).manifest
        field "label" m `shouldBe` Just (String "OneNote")
        (field "supports" m >>= field "signIn") `shouldBe` Just (Bool True)
