{-# LANGUAGE OverloadedStrings #-}
-- | The plugin store, asked over HTTP: what it lists, what it serves, and
-- what it won't (a way out of a plugin's folder).
module Main (main) where

import Data.Aeson (Value(..), decode)
import Data.Aeson.Key qualified as Key
import Data.Aeson.KeyMap qualified as KeyMap
import Data.ByteString qualified as BS
import Data.ByteString.Lazy qualified as LBS
import Data.Foldable (toList)
import Data.Text (Text)
import Network.HTTP.Types (methodPost, statusCode)
import Network.Wai (Application)
import Network.Wai.Test (SResponse(..), defaultRequest, request, runSession, setPath)
import Network.Wai qualified as Wai
import NoodleOS.Store (Store(..), app)
import System.Directory (createDirectoryIfMissing, getTemporaryDirectory, removePathForcibly)
import System.FilePath ((</>))
import Test.Hspec


get :: Application -> BS.ByteString -> IO SResponse
get application path = runSession (request (setPath defaultRequest path)) application

field :: Text -> Value -> Maybe Value
field k (Object o) = KeyMap.lookup (Key.fromText k) o
field _ _          = Nothing

texts :: Text -> Maybe Value -> [Text]
texts k (Just (Array xs)) = [ t | x <- toList xs, Just (String t) <- [field k x] ]
texts _ _                 = []


main :: IO ()
main = hspec $ describe "a plugin store" do
  let store = app Store { dir = "example", name = "Test store", about = "for tests" }

  it "lists its plugins, in order, in short" do
    res <- get store "/api/store"
    statusCode (simpleStatus res) `shouldBe` 200
    let Just v = decode (simpleBody res) :: Maybe Value
    field "name" v `shouldBe` Just (String "Test store")
    texts "id" (field "plugins" v) `shouldBe` ["dice", "folder-python"]
    texts "kind" (field "plugins" v) `shouldBe` ["js", "backend"]

  it "says everything of one: its files with their size and SHA-256, and its README" do
    res <- get store "/api/plugins/dice"
    let Just v = decode (simpleBody res) :: Maybe Value
    code <- BS.readFile "example/dice/dice.js"
    texts "role" (field "files" v) `shouldBe` ["entry"]
    texts "url" (field "files" v) `shouldBe` ["files/dice/dice.js"]
    [ n | Just (Array fs) <- [field "files" v], f <- toList fs, Just (Number n) <- [field "size" f] ] `shouldBe` [fromIntegral (BS.length code)]
    [ () | Just (Array fs) <- [field "files" v], f <- toList fs, Just (String h) <- [field "sha256" f], h /= "" ] `shouldBe` [()]
    (field "readme" v /= Just Null && field "readme" v /= Nothing) `shouldBe` True

  it "a backend plugin: its source, and what goes in the config" do
    res <- get store "/api/plugins/folder-python"
    let Just v = decode (simpleBody res) :: Maybe Value
    texts "role" (field "files" v) `shouldBe` ["source"]
    (field "setup" v /= Just Null) `shouldBe` True

  it "serves a plugin's files, to any site" do
    res <- get store "/files/dice/dice.js"
    code <- LBS.readFile "example/dice/dice.js"
    (statusCode (simpleStatus res), simpleBody res) `shouldBe` (200, code)
    lookup "Access-Control-Allow-Origin" (simpleHeaders res) `shouldBe` Just "*"
    lookup "X-Content-Type-Options" (simpleHeaders res) `shouldBe` Just "nosniff"

  it "serves nothing outside a plugin's folder, and nothing it doesn't have" do
    for_' [ "/files/dice/../folder-python/folder.py", "/files/dice/%2e%2e/folder-python/folder.py", "/files/../example/dice/dice.js"
          , "/files/Dice/dice.js", "/files/dice/nothing.js", "/files/dice", "/api/plugins/nothing", "/api/plugins/..", "/elsewhere" ] \path -> do
      res <- get store path
      (path, statusCode (simpleStatus res)) `shouldBe` (path, 404)

  it "is for reading only" do
    res <- runSession (request (setPath defaultRequest { Wai.requestMethod = methodPost } "/api/store")) store
    statusCode (simpleStatus res) `shouldBe` 405

  it "has a page of its own" do
    res <- get store "/"
    statusCode (simpleStatus res) `shouldBe` 200
    lookup "Content-Type" (simpleHeaders res) `shouldBe` Just "text/html; charset=utf-8"

  it "leaves out a folder whose plugin.json can't be read, and is empty without a folder" do
    tmp <- (</> "noodleos-plugin-store-test") <$> getTemporaryDirectory
    removePathForcibly tmp
    createDirectoryIfMissing True (tmp </> "broken")
    createDirectoryIfMissing True (tmp </> "good")
    writeFile (tmp </> "broken" </> "plugin.json") "{ not json"
    writeFile (tmp </> "good" </> "plugin.json") "{ \"name\": \"Good\", \"kind\": \"js\", \"entry\": \"missing.js\" }"
    res <- get (app Store { dir = tmp, name = "t", about = "" }) "/api/store"
    let Just v = decode (simpleBody res) :: Maybe Value
    texts "id" (field "plugins" v) `shouldBe` ["good"]
    -- (It names a file that isn't there: it's listed, without the file.)
    one <- get (app Store { dir = tmp, name = "t", about = "" }) "/api/plugins/good"
    let Just o = decode (simpleBody one) :: Maybe Value
    texts "role" (field "files" o) `shouldBe` []
    none <- get (app Store { dir = tmp </> "nowhere", name = "t", about = "" }) "/api/store"
    let Just e = decode (simpleBody none) :: Maybe Value
    texts "id" (field "plugins" e) `shouldBe` []
    removePathForcibly tmp
  where
    for_' xs f = mapM_ f xs
