{-# LANGUAGE LambdaCase #-}
-- | noodleOS held to the plugin protocol as it's written down: the
-- conversations in noodleos-sidecar/test/golden. The plugin here is a program
-- that speaks the plugin's lines and takes nothing but noodleOS's
-- (replay.py), so a request that isn't what it was, to the letter, fails
-- with both; and what noodleOS makes of each answer is checked here.
--
-- A plugin someone else wrote was written to those messages. A change that
-- fails this changes the protocol for them.
module Test.Golden (spec) where

import NoodleOS.Prelude
import Conduit (runConduitRes, sinkLazy, yieldMany, (.|))
import Control.Concurrent (forkIO, threadDelay)
import Data.Aeson qualified as Aeson
import Data.ClientPath (AbsPath(..))
import Data.DiskUsage (DiskUsage(..))
import Data.File (File(..), FileContent(..), FileType(..), IsLink(..), defaultFileWithContent)
import Log (runLogT, LogLevel(..))
import NoodleOS.Access (User(..))
import NoodleOS.Auth.Plugin (AuthManifest(..), Flow(..), Verdict(..), authManifest, verify)
import NoodleOS.Server.Login qualified as Login
import NoodleOS.Users qualified as Users
import NoodleOS.Backend (openTarget, openTargetAtStartup, targetChanges, targetDisplay, targetStorage, targetUsage, TargetDisplay(..))
import NoodleOS.Error (NoodleOSError(..), Error'(..))
import NoodleOS.Monad (NoodleOS, runNoodleOS)
import NoodleOS.Server.Handler (ConfirmLogin(..), ConfirmRateLimitLogin(..), RequestScheme(..))
import NoodleOS.Server.TargetSignIn qualified as TargetSignIn
import NoodleOS.Session qualified as Session
import NoodleOS.Session.Types (Session(..))
import NoodleOS.Sidecar.Client (Plugin(..), PluginConfig(..), Manifest(..), ManifestField(..), backendManifest, startPlugin, stopPlugin)
import NoodleOS.Storage (Storage(..))
import NoodleOS.Storage.Changes (Change(..), ChangeSource(..))
import NoodleOS.Store (Collection(..), Store(..), CollectionName(TargetCredentials))
import NoodleOS.Target.Types (getTargetId, toText)
import NoodleOS.Targets qualified as Targets
import NoodleOS.Types (Env(..))
import Servant (ServerError(..))
import System.Timeout (timeout)
import Test.Hspec
import Text.Toml (TomlValue(..))
import Util.Env (defaultEnv)


-- | The plugin's side of a conversation, as the plugin of this type.
speaking :: String -> PluginConfig
speaking conversation = PluginConfig
  { typeName = "golden", command = ["python3", "../noodleos-sidecar/test/golden/replay.py", "../noodleos-sidecar/test/golden/" <> conversation], env = [] }


run :: Env -> NoodleOS a -> IO a
run env act = runNoodleOS env act >>= either (fail . show) pure


spec :: Spec
spec = describe "The plugin protocol, as written down (noodleos-sidecar/test/golden)" do
  it "noodleOS says a backend plugin's conversation to the letter, and reads every answer" do
    env <- defaultEnv
    Right p <- startPlugin backendManifest (\_ -> pure ()) (speaking "backend-plugin.txt")
    flip finally (stopPlugin p) do
      _ <- forkIO (Targets.keepRenewed env.store p)
      (p.manifest.label, p.manifest.icon) `shouldBe` ("Golden", "bx-star")
      [ (f.key, f.label, f.placeholder, f.required) | f <- p.manifest.fields ]
        `shouldBe` [("root", "Folder", "/srv/files", True), ("depth", "Depth", "", False)]

      let settings = map_fromList
            [ ("root", TString "/files"), ("depth", TInt 3), ("hidden", TBool False), ("tags", TArray [TString "a", TString "b"]) ]
      Right t <- runLogT "test" env.logger LogAttention (openTarget [p] "golden" settings)
      fmap (\d -> (d.name, d.location)) (targetDisplay t) `shouldBe` Just ("files", "/files on golden")
      Just st <- pure (targetStorage t)
      let tid = getTargetId t
          at  = Just . read @UTCTime

      a <- run env (st.get (AbsPath "/docs/a.txt"))
      (a.size, a.mtime, a.atime, a.mimetype, a.isLink, a.content)
        `shouldBe` (Just 5, at "2026-12-16 10:00:00 UTC", at "2026-12-17 11:30:00 UTC", "text/plain", NotLink, Regular)
      run env (st.doesExist (AbsPath "/missing")) `shouldReturn` False

      listed <- run env (st.ls (AbsPath "/docs"))
      [ (f.path, f.content, f.isLink, f.size, f.mimetype) | f <- listed ] `shouldBe`
        [ (AbsPath "/docs/a.txt",   Regular, NotLink,    Just 5,  "text/plain")
        , (AbsPath "/docs/sub",     Dir,     NotLink,    Nothing, "inode/directory")
        , (AbsPath "/docs/to-a",    Regular, Link,       Nothing, "application/octet-stream")
        , (AbsPath "/docs/nowhere", Regular, BrokenLink, Nothing, "application/octet-stream")
        ]

      part <- run env (st.readStream a (Just 2) (Just 3) >>= liftIO . runConduitRes . (.| sinkLazy))
      part `shouldBe` "llo"

      -- The plugin says, while it's written to, that the target changed: noodleOS has heard.
      Since changesSince changed <- pure (targetChanges t :: ChangeSource NoodleOS)
      run env (st.write defaultFileWithContent { path = AbsPath "/docs/b.txt", size = Just 11, content = FileContentConduit (yieldMany ["hello ", "world"]) })
      timeout 5000000 (run env changed) `shouldReturn` Just ()

      run env do
        st.mv [(AbsPath "/docs/a.txt", AbsPath "/archive/a.txt"), (AbsPath "/docs/sub", AbsPath "/archive/sub")]
        st.copyLink (AbsPath "/docs/to-a") (AbsPath "/archive/to-a")
        st.rename (AbsPath "/docs/b.txt") "c.txt"
        st.delete (AbsPath "/docs/c.txt")
      runNoodleOS env (st.delete (AbsPath "/locked")) >>= \case
        Left (NoodleOSError TargetError why) -> why `shouldBe` "The plugin \"golden\" says: it's locked"
        other -> expectationFailure (show other)

      new <- run env (st.new (AbsPath "/docs/new.txt"))
      (new.path, new.content, new.size) `shouldBe` (AbsPath "/docs/new.txt", Regular, Just 0)
      folder <- run env (st.newFolder (AbsPath "/docs/more"))
      (folder.path, folder.content) `shouldBe` (AbsPath "/docs/more", Dir)

      run env (targetUsage t) `shouldReturn` Just DiskUsage { used = 1024, total = 4096 }

      run env (changesSince Nothing) `shouldReturn` ("c1", [])
      run env (changesSince (Just "c1")) `shouldReturn` ("c2", [Dirty (AbsPath "/docs"), Below (AbsPath "/archive")])

      zipped <- run env (st.download (AbsPath "/docs") >>= liftIO . runConduitRes . (.| sinkLazy))
      zipped `shouldBe` "PK-not-really"

      atomically (writeTVar env.targets [(tid, t)])
      let status = \case
            Left (HTTPError e) -> (errHTTPCode e, lookup "Location" (errHeaders e))
            Left _             -> (0, Nothing)
            Right _            -> (200, Nothing)
          hook auth = fst . status <$> runNoodleOS env (TargetSignIn.targetWebhook tid auth (Aeson.object [ ("hello", Aeson.Number 1) ]))
      hook (Just "Bearer right") `shouldReturn` 200
      hook Nothing               `shouldReturn` 403

      -- Signed in to from the browser; what that made is sent when the target's opened, and what the plugin renews it to is kept.
      sid <- run env ((.sessionId) <$> Session.newSession)
      start <- runNoodleOS env (TargetSignIn.targetSignIn tid sid ConfirmLogin Http (Just "files.test:5000"))
      status start `shouldBe` (303, Just "https://signin.example/auth?state=s1")
      back <- runNoodleOS env (TargetSignIn.targetSignedIn tid sid ConfirmLogin (Just "c1") (Just "s1") Nothing)
      status back `shouldBe` (303, Just ("/?target=" <> txt_encode (toText tid)))
      let renewed = Aeson.object [ ("token", Aeson.String "t2") ]
          kept    = (env.store.collection TargetCredentials).get (toText tid)
          wait n  = kept >>= \has -> unless (has == Just renewed || n == (0 :: Int)) (threadDelay 50000 >> wait (n - 1))
      wait 100
      kept `shouldReturn` Just renewed

      -- The conversation's last words: a target nobody is signed in to is kept, saying so.
      Right other <- runLogT "test" env.logger LogAttention (openTargetAtStartup [p] "golden" (map_singleton "root" (TString "/private")))
      Just private <- pure (targetStorage other)
      runNoodleOS env (private.ls (AbsPath "/")) >>= \case
        Left (NoodleOSError SignInNeeded why) -> why `shouldBe` "Sign in to use this folder"
        wrong -> expectationFailure (show (void wrong))

  it "noodleOS says an auth plugin's conversation to the letter, and reads every answer" do
    Right p <- startPlugin authManifest (\_ -> pure ()) (speaking "auth-plugin.txt")
    flip finally (stopPlugin p) do
      (p.manifest.label, p.manifest.icon) `shouldBe` ("Company directory", "bx-buildings")
      let verdict = \case
            Accepted        -> "accepted"
            Refused         -> "refused"
            Unavailable why -> "unavailable: " <> why
      verdict <$> verify p "ann" "pw-ann" `shouldReturn` "accepted"
      verdict <$> verify p "ann" "wrong"  `shouldReturn` "refused"
      verdict <$> verify p "ann" "pw-ann" `shouldReturn` "unavailable: the directory is away"

  it "noodleOS says the conversation of an auth plugin people sign in through elsewhere, and takes its word for who came back" do
    Right p <- startPlugin authManifest (\_ -> pure ()) (speaking "auth-redirect-plugin.txt")
    flip finally (stopPlugin p) do
      (p.manifest.label, p.manifest.flow) `shouldBe` ("Work account", Redirect)
      env0 <- defaultEnv
      let env = env0 { authPlugins = [p] }
          ann = Users.emailUserId "ann@example.com"
          sentTo = \case
            Left (HTTPError e) -> (errHTTPCode e, lookup "Location" (errHeaders e), isJust (lookup "Set-Cookie" (errHeaders e)))
            _                  -> (0, Nothing, False)
      atomically (writeTVar env.users (map_fromList
        [(ann, User { name = "Ann", email = Just "ann@example.com", provider = Just "golden", password = Nothing, admin = False, isRoot = False, grants = [] })]))
      sid <- run env ((.sessionId) <$> Session.newSession)
      let through = sentTo <$> runNoodleOS env (Login.loginThrough sid ConfirmRateLimitLogin "golden")
          cameBack code state problem description =
            sentTo <$> runNoodleOS env (Login.loginBack sid ConfirmRateLimitLogin Http code state problem description Nothing Nothing)
          whoIs = run env (Session.withSession sid (pure . (.authId)))
      -- Back with nothing begun: the plugin isn't even asked.
      cameBack (Just "c1") (Just "s1") Nothing Nothing >>= \(status, to, cookie) -> (status, fmap (bs_take 13) to, cookie) `shouldBe` (303, Just "/login?error=", False)
      through `shouldReturn` (303, Just "https://signin.example/authorize?state=s1", False)
      cameBack (Just "c1") (Just "s1") Nothing Nothing `shouldReturn` (303, Just "/", True)
      whoIs `shouldReturn` Just ann
      -- What was kept for that sign-in is no good for another: the plugin isn't asked again.
      cameBack (Just "c1") (Just "s1") Nothing Nothing >>= \(_, to, cookie) -> (fmap (bs_take 13) to, cookie) `shouldBe` (Just "/login?error=", False)
      -- The conversation's last words: a sign-in the provider refused signs nobody in, and says why.
      through `shouldReturn` (303, Just "https://signin.example/authorize?state=s2", False)
      cameBack Nothing Nothing (Just "access_denied") (Just "She said no")
        `shouldReturn` (303, Just "/login?error=the%20provider%20said%3A%20access_denied", False)
