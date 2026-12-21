module Test.Api.Sync (spec) where

import NoodleOS.Prelude
import Data.Aeson (Value (..), decode, encode, object, (.=))
import Data.Aeson.KeyMap qualified as KeyMap
import Data.ByteString.Char8 qualified as BC
import Data.ByteString.Lazy.Char8 qualified as LBC
import Control.Handle.Cache (Cache(..))
import NoodleOS.Env (Env(..))
import NoodleOS.Server qualified as NoodleOS
import Network.HTTP.Types (methodDelete, methodGet, methodPost, methodPut)
import Network.HTTP.Types.Header (hAuthorization, hContentType, hCookie, hSetCookie)
import Network.HTTP.Types.Status
import Network.Wai.Test (SResponse (..))
import System.Directory (createDirectoryIfMissing, doesDirectoryExist, doesFileExist, removePathForcibly)
import System.FilePath ((</>))
import Test.Hspec
import Test.Hspec.Wai hiding (pending)
import Util.Env (defaultEnv, root, withAdmins)


-- | Synced folders (NoodleOS.Sync, NoodleOS.Server.Sync): a device is made
-- by its user, and its token lets its program do, in its one folder, what
-- that user may.
spec :: Spec
spec = before_ setup . after_ teardown . withState ((\env -> (env, NoodleOS.application env)) <$> (defaultEnv >>= withAdmins [("paul", "123")])) $ do
  describe "a device" do
    it "is made for a folder that's there, by someone logged in, and listed" do
      request methodPost "/synced" [(hContentType, "application/json"), ("HX-Request", "true")] (device "synced") `shouldRespondWith` 401
      cookie <- login
      made <- request methodPost "/synced" [(hCookie, cookie), (hContentType, "application/json")] (device "synced")
      liftIO (simpleStatus made `shouldBe` status200)
      liftIO (fmap BC.length (field "token" made) `shouldBe` Just 64)
      listed <- request methodGet "/synced" [(hCookie, cookie)] ""
      liftIO (LBC.toStrict (simpleBody listed) `shouldSatisfy` ("laptop" `BC.isInfixOf`))
      -- (The token is told once: what's listed after doesn't have it.)
      liftIO (LBC.toStrict (simpleBody listed) `shouldSatisfy` (not . (fromMaybe "?" (field "token" made) `BC.isInfixOf`)))

    it "isn't made for a folder that isn't there" do
      cookie <- login
      request methodPost "/synced" [(hCookie, cookie), (hContentType, "application/json")] (device "no-such-folder") `shouldRespondWith` 400

    it "taken away, its token lets nothing in" do
      cookie <- login
      made   <- request methodPost "/synced" [(hCookie, cookie), (hContentType, "application/json")] (device "synced")
      let token = fromMaybe "" (field "token" made)
      as token methodGet "/sync/tree" "" `shouldRespondWith` 200
      request methodDelete ("/synced/" <> fromMaybe "" (field "id" made)) [(hCookie, cookie)] "" `shouldRespondWith` 200
      as token methodGet "/sync/tree" "" `shouldRespondWith` 401

  describe "what its program asks" do
    it "is refused without the token, and is given no session" do
      get "/sync/tree" `shouldRespondWith` 401
      as "not-a-token" methodGet "/sync/tree" "" `shouldRespondWith` 401
      token <- aDevice
      res   <- as token methodGet "/sync/tree" ""
      liftIO (lookup hSetCookie (simpleHeaders res) `shouldBe` Nothing)

    it "lists what's under the folder, and nothing beside it" do
      token <- aDevice
      liftIO do
        createDirectoryIfMissing True (folder </> "sub")
        writeFile (folder </> "a.txt") "hello"
        writeFile (folder </> "sub" </> "b c.txt") "deep"
        writeFile (root </> "beside.txt") "not synced"
      res <- as token methodGet "/sync/tree?fresh" ""
      let ls = map (BC.split '\t') (BC.lines (LBC.toStrict (simpleBody res)))
      liftIO do
        [ (k, size, path) | [k, size, _, path] <- ls ] `shouldMatchList` [ ("F", "5", "a.txt"), ("D", "0", "sub"), ("F", "4", "sub/b c.txt") ]

    it "writes, reads, makes folders and removes, only inside the folder" do
      token <- aDevice
      put' <- as token methodPut "/sync/file?path=new/deeper/c.txt&if=none" "from the client"
      liftIO do
        simpleStatus put' `shouldBe` status200
        simpleBody put' `shouldSatisfy` (LBC.pack "F\t15\t" `LBC.isPrefixOf`)
        readFile (folder </> "new" </> "deeper" </> "c.txt") `shouldReturn` "from the client"
      got <- as token methodGet "/sync/file?path=new/deeper/c.txt" ""
      liftIO do
        simpleBody got `shouldBe` "from the client"
        lookup "X-Sync-Entry" (simpleHeaders got) `shouldSatisfy` maybe False ("new/deeper/c.txt" `BC.isSuffixOf`)
      as token methodPost "/sync/dir?path=x/y" "" `shouldRespondWith` 200
      liftIO (doesDirectoryExist (folder </> "x" </> "y") `shouldReturn` True)
      as token methodDelete "/sync/file?path=new" "" `shouldRespondWith` 200
      liftIO (doesDirectoryExist (folder </> "new") `shouldReturn` False)
      -- Out of the folder: not by "..", and what's beside it stays.
      liftIO (writeFile (root </> "beside.txt") "not synced")
      as token methodGet "/sync/file?path=../beside.txt" "" `shouldRespondWith` 400
      as token methodDelete "/sync/file?path=../beside.txt" "" `shouldRespondWith` 400
      as token methodPut "/sync/file?path=a/../../beside.txt" "x" `shouldRespondWith` 400
      liftIO (readFile (root </> "beside.txt") `shouldReturn` "not synced")

    it "doesn't write over, or remove, what isn't what the program believes is there" do
      token <- aDevice
      first <- as token methodPut "/sync/file?path=a.txt&if=none" "v1"
      let believed = case BC.split '\t' (LBC.toStrict (simpleBody first)) of
            [_, size, time, _] -> size <> "-" <> time
            _                  -> "?"
      -- It's there now: "none" is no longer so.
      as token methodPut "/sync/file?path=a.txt&if=none" "v2" `shouldRespondWith` 409
      as token methodDelete "/sync/file?path=a.txt&if=1-1" "" `shouldRespondWith` 409
      liftIO (readFile (folder </> "a.txt") `shouldReturn` "v1")
      as token methodPut ("/sync/file?path=a.txt&if=" <> believed) "v2, longer" `shouldRespondWith` 200
      liftIO (readFile (folder </> "a.txt") `shouldReturn` "v2, longer")
      as token methodDelete "/sync/file?path=a.txt&if=dir" "" `shouldRespondWith` 409
      liftIO (doesFileExist (folder </> "a.txt") `shouldReturn` True)

  describe "the listing that's kept" do
    it "is answered with until something under the folder changes, or a fresh one is asked for" do
      token <- aDevice
      let listed how = BC.lines . LBC.toStrict . simpleBody <$> as token methodGet ("/sync/tree" <> how) ""
          names = map (BC.takeWhileEnd (/= '\t'))
      void (as token methodPut "/sync/file?path=one.txt" "1")
      first <- listed ""
      liftIO (names first `shouldBe` ["one.txt"])
      -- Written behind the server's back (nothing here is watching): what's kept doesn't have it,
      -- also once the storage's own short memory of the folder has run out.
      liftIO (writeFile (folder </> "behind.txt") "unseen")
      forgetListings
      kept <- listed ""
      liftIO (kept `shouldBe` first)
      -- Asked to look, it does.
      fresh <- listed "?fresh"
      liftIO (names fresh `shouldMatchList` ["one.txt", "behind.txt"])
      -- A change made through the server is one it knows of: what's kept is let go.
      liftIO (writeFile (folder </> "behind-too.txt") "unseen")
      forgetListings
      void (as token methodPut "/sync/file?path=two.txt" "2")
      then' <- listed ""
      liftIO (names then' `shouldMatchList` ["one.txt", "behind.txt", "behind-too.txt", "two.txt"])
      -- So is a removal.
      void (as token methodDelete "/sync/file?path=one.txt" "")
      gone <- listed ""
      liftIO (names gone `shouldMatchList` ["behind.txt", "behind-too.txt", "two.txt"])

    it "is one device's folder's: another folder's change leaves it" do
      cookie <- login
      liftIO (createDirectoryIfMissing True (root </> "synced" </> "inner") >> createDirectoryIfMissing True (root </> "elsewhere"))
      whole <- tokenFor cookie "synced"
      other <- tokenFor cookie "elsewhere"
      let listed token = LBC.toStrict . simpleBody <$> as token methodGet "/sync/tree" ""
      was <- listed whole
      liftIO (writeFile (folder </> "behind.txt") "unseen")
      forgetListings
      void (as other methodPut "/sync/file?path=theirs.txt" "x")
      listed whole `shouldReturnW` was
      -- (A change under it, however deep, does let it go.)
      void (as whole methodPut "/sync/file?path=inner/mine.txt" "x")
      now <- listed whole
      liftIO (now `shouldSatisfy` ("behind.txt" `BC.isInfixOf`))
  where
    folder = root </> "synced"
    setup = removePathForcibly root >> createDirectoryIfMissing True folder
    teardown = removePathForcibly root

    device :: Text -> LBC.ByteString
    device at = encode (object [ "name" .= ("laptop" :: Text), "target" .= ("11111111-35ad-49bb-b118-8e8fc24abf80" :: Text), "folder" .= at ])

    field key res = do
      Object o <- decode (simpleBody res)
      String v <- KeyMap.lookup key o
      pure (txt_encode v)

    login = do
      res <- request methodPost "/login" [(hContentType, "application/x-www-form-urlencoded")] "username=paul&password=123"
      pure (BC.intercalate "; " [ BC.takeWhile (/= ';') v | (h, v) <- simpleHeaders res, h == hSetCookie ])

    tokenFor cookie at = fromMaybe "" . field "token" <$> request methodPost "/synced" [(hCookie, cookie), (hContentType, "application/json")] (device at)

    -- A device for the test's folder: its token.
    aDevice = login >>= (`tokenFor` "synced")

    as token method path body = request method path [(hAuthorization, "Bearer " <> token)] body

    -- As if the ten seconds a storage remembers a folder's listing for had passed
    -- (NoodleOS.Storage.File): what's asked of it next is read from the disk.
    forgetListings = getState >>= \env -> liftIO env.cache.flush

    shouldReturnW action want = action >>= \got -> liftIO (got `shouldBe` want)
