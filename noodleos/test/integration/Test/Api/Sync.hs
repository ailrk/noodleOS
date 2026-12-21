{-# LANGUAGE NamedFieldPuns #-}
module Test.Api.Sync (spec) where

import NoodleOS.Prelude
import Data.Aeson (Value (..), decode, encode, object, (.=))
import Data.Aeson.KeyMap qualified as KeyMap
import Data.ByteString qualified as B
import Data.ByteString.Char8 qualified as BC
import Data.List (intercalate, sort)
import Data.ByteString.Lazy.Char8 qualified as LBC
import Control.Handle.Cache (Cache(..))
import NoodleOS.Env (Env(..))
import NoodleOS.Server qualified as NoodleOS
import Network.HTTP.Types (methodDelete, methodGet, methodPost, methodPut, urlEncode)
import NoodleOS.Access.Types (Grant(..), Right(..), User(..))
import NoodleOS.Users qualified as Users
import Test.QuickCheck (Gen, elements, frequency, generate, listOf1, vectorOf)
import Network.HTTP.Types.Header (hAuthorization, hContentType, hCookie, hSetCookie)
import Network.HTTP.Types.Status
import Network.Wai.Test (SResponse (..))
import System.Directory (createDirectoryIfMissing, doesDirectoryExist, doesFileExist, listDirectory, removePathForcibly, setModificationTime)
import System.FilePath ((</>))
import Test.Hspec
import Test.Hspec.Wai hiding (pending)
import Util.Env (defaultEnv, root, tid, withAdmins)


-- | Synced folders (NoodleOS.Sync, NoodleOS.Server.Sync): a device is made
-- by its user, and its token lets its program do, in its one folder, what
-- that user may.
spec :: Spec
spec = before_ setup . after_ teardown . withState ((\env -> (env, NoodleOS.application env)) <$> people) $ do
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

    it "says what's there in the words the program reads, to the byte (sync/tests/fixtures/tree.golden)" do
      token <- aDevice
      golden <- liftIO do
        createDirectoryIfMissing True (folder </> "sub") >> createDirectoryIfMissing True (folder </> "odd")
        let at = time_posixToUTC 1700000000.123
            file name bytes when = writeFile (folder </> name) bytes >> setModificationTime (folder </> name) when
        file "a.txt" "hello" at >> file "empty" "" at >> file ("sub" </> "b c.txt") "deep" (time_posixToUTC 1700000001)
        file ("odd" </> "back\\slash") "x" at >> file ("odd" </> "tab\tname") "x" at >> file ("odd" </> "new\nline") "xy" at
        B.writeFile (folder </> "odd" </> "ünï ☃") "xyz" >> setModificationTime (folder </> "odd" </> "ünï ☃") at
        inRepo <- doesFileExist "sync/tests/fixtures/tree.golden"
        B.readFile ((if inRepo then "" else "../") <> "sync/tests/fixtures/tree.golden")
      res <- as token methodGet "/sync/tree?fresh" ""
      liftIO (sort (BC.lines (LBC.toStrict (simpleBody res))) `shouldBe` BC.lines golden)

  describe "whatever path is asked for" do
    it "nothing beside the folder is read, written, made or removed" do
      token <- aDevice
      liftIO (writeFile (root </> "beside.txt") "not synced" >> writeFile (folder </> "inside.txt") "synced")
      paths <- liftIO (generate (vectorOf 150 hostilePath))
      for_ paths \path -> do
        let q = "?path=" <> urlEncode True (txt_encode (txt_pack path))
        got <- as token methodGet ("/sync/file" <> q) ""
        for_ [ (methodPut, "/sync/file", "written"), (methodPost, "/sync/dir", ""), (methodDelete, "/sync/file", "") ] \(method, what, body) ->
          void (as token method (what <> q) body)
        liftIO do
          -- What's beside it is as it was, nothing else has appeared there, and its bytes weren't handed out.
          readFile (root </> "beside.txt") `shouldReturn` "not synced"
          (sort <$> listDirectory root) `shouldReturn` ["beside.txt", "synced"]
          when (simpleStatus got == status200) (simpleBody got `shouldNotBe` "not synced")
        liftIO (createDirectoryIfMissing True folder)

  describe "writing over what's there" do
    it "is done exactly when what's believed is what's there, whatever is believed" do
      token <- aDevice
      -- What's really there is followed beside the server, from its own answers.
      steps <- liftIO (generate (vectorOf 60 ((,) <$> elements [ "right", "none", "dir", "7-7", "0-0" ] <*> elements [ methodPut, methodDelete ])))
      let step (actual :: ByteString, n :: Int) (belief, method) = do
            let said = if belief == "right" then actual else belief
                bytes = LBC.pack ("version " <> show n)
            res <- as token method ("/sync/file?path=f.txt&if=" <> said) bytes
            there <- liftIO (doesFileExist (folder </> "f.txt"))
            now <- if not there then pure "none" else do
              shown <- as token methodGet "/sync/file?path=f.txt" ""
              pure (maybe "?" (\l -> case BC.split '\t' l of { [_, size, time, _] -> size <> "-" <> time; _ -> "?" }) (lookup "X-Sync-Entry" (simpleHeaders shown)))
            liftIO do
              -- Done exactly when the belief was right; and not done, nothing is as it wasn't.
              (simpleStatus res, said == actual) `shouldSatisfy` \(status, right) -> if right then status == status200 else status == status409
              when (said /= actual) (now `shouldBe` actual)
              when (said == actual && method == methodDelete) (now `shouldBe` "none")
              when (said == actual && method == methodPut) (readFile (folder </> "f.txt") `shouldReturn` LBC.unpack bytes)
            pure (now, n + 1)
      void (foldM step ("none", 0) steps)

  describe "a device of someone who may do less" do
    it "may read and list, and nothing more, where its user may only read" do
      token <- deviceOf "reader" "synced"
      liftIO (writeFile (folder </> "a.txt") "v1")
      as token methodGet "/sync/tree?fresh" "" `shouldRespondWith` 200
      (simpleBody <$> as token methodGet "/sync/file?path=a.txt" "") `shouldReturnW` "v1"
      for_ [ (methodPut, "/sync/file?path=a.txt"), (methodPut, "/sync/file?path=new.txt"), (methodDelete, "/sync/file?path=a.txt"), (methodPost, "/sync/dir?path=d") ] \(method, path) -> do
        res <- as token method path "x"
        liftIO (simpleStatus res `shouldBe` status403)
      liftIO do
        readFile (folder </> "a.txt") `shouldReturn` "v1"
        (sort <$> listDirectory folder) `shouldReturn` ["a.txt"]

    it "may add, and not write over or remove, where its user may only add" do
      token <- deviceOf "adder" "synced"
      liftIO (writeFile (folder </> "a.txt") "v1")
      as token methodPut "/sync/file?path=new.txt" "added" `shouldRespondWith` 200
      (statusCode . simpleStatus <$> as token methodPut "/sync/file?path=a.txt" "v2") `shouldReturnW` 403
      (statusCode . simpleStatus <$> as token methodDelete "/sync/file?path=a.txt" "") `shouldReturnW` 403
      liftIO do
        readFile (folder </> "a.txt") `shouldReturn` "v1"
        readFile (folder </> "new.txt") `shouldReturn` "added"

    it "isn't made for a folder its user can't get at, and sees nothing of what they can't" do
      cookie <- loginAs "reader"
      liftIO (createDirectoryIfMissing True (root </> "private") >> writeFile (root </> "private" </> "secret.txt") "no")
      request methodPost "/synced" [(hCookie, cookie), (hContentType, "application/json")] (device "private") `shouldRespondWith` 400
      -- The whole storage, of which they may see one folder: what's listed is that folder's, and what's beside it isn't read.
      whole <- fromMaybe "" . field "token" <$> request methodPost "/synced" [(hCookie, cookie), (hContentType, "application/json")] (device "")
      listed <- LBC.toStrict . simpleBody <$> as whole methodGet "/sync/tree?fresh" ""
      liftIO (listed `shouldSatisfy` (not . ("secret" `BC.isInfixOf`)))
      (statusCode . simpleStatus <$> as whole methodGet "/sync/file?path=private/secret.txt" "") `shouldReturnW` 403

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

    login = loginAs "paul"
    loginAs name = do
      res <- request methodPost "/login" [(hContentType, "application/x-www-form-urlencoded")] ("username=" <> name <> "&password=123")
      pure (BC.intercalate "; " [ BC.takeWhile (/= ';') v | (h, v) <- simpleHeaders res, h == hSetCookie, "sessionId=" `BC.isPrefixOf` v || "authId=" `BC.isPrefixOf` v ])

    deviceOf name at = loginAs name >>= (`tokenFor` at)

    -- An admin, and two who may do less in the test's folder: one may see and read, one may also add.
    people = do
      env  <- defaultEnv >>= withAdmins [("paul", "123")]
      hash <- Users.hashPassword "123"
      let one name rights = (Users.passwordUserId name, User { name, email = Nothing, provider = Nothing, password = Just hash, admin = False, isRoot = False
                                                             , grants = [ Grant { target = tid, path = "synced", rights = set_fromList rights } ] })
      atomically (modifyTVar' env.users (map_union (map_fromList [ one "reader" [List, Read], one "adder" [List, Read, Write] ])))
      pure env

    -- Paths that try to get out: "..", ".", empty parts, a slash first, and what looks like them written otherwise.
    hostilePath :: Gen String
    hostilePath = do
      parts <- listOf1 (frequency [ (4, pure ".."), (2, pure "."), (1, pure ""), (3, elements [ "a", "inside.txt", "beside.txt", "synced" ])
                                  , (1, elements [ "%2e%2e", "..%2f", "..\\", "....", " ..", ".. ", "..\0" ]) ])
      lead  <- elements [ "", "/", "../", "//" ]
      pure (lead <> intercalate "/" parts)

    tokenFor cookie at = fromMaybe "" . field "token" <$> request methodPost "/synced" [(hCookie, cookie), (hContentType, "application/json")] (device at)

    -- A device for the test's folder: its token.
    aDevice = login >>= (`tokenFor` "synced")

    as token method path body = request method path [(hAuthorization, "Bearer " <> token)] body

    -- As if the ten seconds a storage remembers a folder's listing for had passed
    -- (NoodleOS.Storage.File): what's asked of it next is read from the disk.
    forgetListings = getState >>= \env -> liftIO env.cache.flush

    shouldReturnW action want = action >>= \got -> liftIO (got `shouldBe` want)
