{-# LANGUAGE LambdaCase #-}
-- | noodleOS's own storages held to what every storage must do
-- (NoodleOS.Sidecar.Contract, which the plugins' tests run too): a folder on
-- this machine, and a plugin's target reached the whole way, through the
-- protocol and noodleOS's checks of its answers (the example plugin).
module Test.Contract (spec) where

import NoodleOS.Prelude
import Conduit (runConduitRes, sinkLazy, yieldMany, (.|))
import Data.ByteString qualified as BS
import Data.ByteString.Lazy qualified as LBS
import Data.ClientPath (AbsPath(..), Root(..))
import Data.File (File(..), FileContent(..), FileType(..), defaultFileWithContent)
import Data.List (stripPrefix)
import Log (runLogT, LogLevel(..))
import NoodleOS.Backend (openTarget, targetStorage)
import NoodleOS.Error (NoodleOSError(..), Error'(..))
import NoodleOS.Monad (NoodleOS, runNoodleOS)
import NoodleOS.Sidecar.Client (PluginConfig(..), backendManifest, startPlugin, stopPlugin)
import NoodleOS.Sidecar.Contract (Subject(..))
import NoodleOS.Sidecar.Contract qualified as Contract
import NoodleOS.Storage (Storage(..))
import NoodleOS.Target.File (Target(..))
import NoodleOS.Target.Types (AnyTarget(..))
import NoodleOS.Types (Env(..))
import System.Directory (createDirectoryIfMissing, getTemporaryDirectory, removePathForcibly)
import System.FilePath ((</>))
import Test.Hspec
import UnliftIO.Exception (displayException, tryAny)
import Test.QuickCheck (withMaxSuccess)
import Text.Toml (TomlValue(..))
import Util.Env (defaultEnv, tid)


-- | A storage of noodleOS's as the contract's subject. Its paths are below
-- `top`: a folder's are whole paths on this machine; a plugin's start at its
-- root, and `top` is nothing.
subject :: Env -> FilePath -> Storage NoodleOS -> Subject
subject env top st = Subject
  { list      = \p -> asked (st.ls (at p)) <&> fmap (map \f -> (below f.path, f.content == Dir))
  , isFolder  = \p -> asked (st.get (at p)) <&> fmap \f -> f.content == Dir
  , read      = \p -> asked do
      f <- st.get (at p)
      st.readStream f Nothing Nothing >>= liftIO . fmap LBS.toStrict . runConduitRes . (.| sinkLazy)
  , write     = \p pieces -> asked (st.write defaultFileWithContent
      { path = at p, size = Just (fromIntegral (sum (map BS.length pieces))), content = FileContentConduit (yieldMany pieces) })
  , newFolder = \p -> asked (void (st.newFolder (at p)))
  , delete    = \p -> asked (st.delete (at p))
  , rename    = \p name -> asked (st.rename (at p) (txt_unpack name))
  , move      = \from to -> asked (st.mv [(at from, at to)])
  }
  where
    at p = AbsPath case dropWhile (== '/') (txt_unpack p) of
      ""   -> if null top then "/" else top
      rest -> top <> "/" <> rest
    below (AbsPath p) = txt_pack (fromMaybe p (stripPrefix top p))
    asked :: NoodleOS a -> IO (Either Text a)
    asked act = tryAny (runNoodleOS env act) <&> \case
      Left e          -> Left (txt_pack (displayException e))
      Right (Right a) -> Right a
      -- (What isn't there is an invalid path, to noodleOS.)
      Right (Left (NoodleOSError InvalidPath _)) -> Left "not_found"
      Right (Left (NoodleOSError FileExists _))  -> Left "exists"
      Right (Left e) -> Left (txt_pack (show e))


-- | An empty folder of this test's own.
withFolder :: (FilePath -> IO a) -> IO a
withFolder k = do
  tmp <- getTemporaryDirectory
  let dir = tmp </> "noodleos-contract-test"
  removePathForcibly dir
  createDirectoryIfMissing True dir
  k dir `finally` removePathForcibly dir


spec :: Spec
spec = describe "What every storage must do (NoodleOS.Sidecar.Contract)" do
  it "a folder on this machine does: any run of writes, folders, renames, moves and deletes leaves what a map would hold" $
    withMaxSuccess 200 $ Contract.holds True \k -> withFolder \dir -> do
      env <- defaultEnv
      Just st <- pure (targetStorage (AnyTarget FileBackend { targetId = tid, targetName = Nothing, root = Root (AbsPath dir) }))
      k (subject env dir st)

  -- (Found by the run above, once: what was cached of the folders under a folder outlived it.)
  it "a folder that takes the name of one just moved away doesn't show what was in that one" do
    withFolder \dir -> do
      env <- defaultEnv
      Just st <- pure (targetStorage (AnyTarget FileBackend { targetId = tid, targetName = Nothing, root = Root (AbsPath dir) }))
      let s = subject env dir st
          names p = fmap (map fst) <$> s.list p
      for_ ["/a", "/a/b"] \p -> s.newFolder p `shouldReturn` Right ()
      s.write "/a/b/old.txt" ["old"] `shouldReturn` Right ()
      names "/a/b" `shouldReturn` Right ["/a/b/old.txt"]
      s.rename "/a" "z" `shouldReturn` Right ()
      for_ ["/a", "/a/b"] \p -> s.newFolder p `shouldReturn` Right ()
      names "/a/b" `shouldReturn` Right []
      names "/z/b" `shouldReturn` Right ["/z/b/old.txt"]

  aroundAll withExamplePlugin $
    it "a plugin's target does, through the protocol (the example plugin)" \(env, p) ->
      withMaxSuccess 40 $ Contract.holds True \k -> withFolder \dir -> do
        Right t <- runLogT "test" env.logger LogAttention (openTarget [p] "folder" (map_singleton "root" (TString (txt_pack dir))))
        Just st <- pure (targetStorage t)
        k (subject env "" st)
  where
    withExamplePlugin k = do
      env <- defaultEnv
      Right p <- startPlugin backendManifest (\_ -> pure ()) PluginConfig { typeName = "folder", command = ["python3", "../examples/backend-plugin/folder.py"], env = [] }
      k (env, p) `finally` stopPlugin p
