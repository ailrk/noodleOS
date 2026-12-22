-- | noodleOS writes zip files itself (Data.Zip: a folder downloaded). What
-- it writes is read back here by a zip reader that isn't noodleOS's
-- (Python's), which also checks every file's checksum.
module Test.Zip (spec) where

import NoodleOS.Prelude
import Data.Aeson qualified as Aeson
import Data.ByteString qualified as BS
import Data.ByteString.Base64 qualified as Base64
import Data.ByteString.Lazy.Char8 qualified as LBC
import Data.Map.Strict qualified as Map
import Data.Zip (Entry(..), packDir, writeZip)
import System.Directory (createDirectoryIfMissing, getTemporaryDirectory, removePathForcibly)
import System.FilePath (takeDirectory, (</>))
import System.Process (readProcess)
import Test.Hspec
import Test.QuickCheck


-- | What another reader finds in a zip: each file's name and bytes. It fails
-- if a checksum is wrong (`testzip`).
readBack :: FilePath -> IO (Map String ByteString)
readBack zipPath = do
  out <- readProcess "python3" ["-c", unlines
    [ "import base64, json, sys, zipfile"
    , "z = zipfile.ZipFile(sys.argv[1])"
    , "assert z.testzip() is None, 'a checksum is wrong'"
    , "print(json.dumps({i.filename: base64.b64encode(z.read(i)).decode() for i in z.infolist() if not i.is_dir()}))"
    ], zipPath] ""
  case Aeson.decode (LBC.pack out) of
    Just files -> pure (Map.map (either (const "") id . Base64.decode . txt_encode) files)
    Nothing    -> fail ("unreadable: " <> out)


-- | Files as a zip holds them: by name, a few of them in folders.
newtype Files = Files (Map String ByteString) deriving Show

instance Arbitrary Files where
  arbitrary = Files . Map.fromList <$> listOf ((,) <$> name <*> contents)
    where
      part = listOf1 (elements ("abc XYZ019._-é字" :: String)) `suchThat` (`notElem` [".", ".."])
      name = intercalate "/" <$> resize 3 (listOf1 part)
      -- Nothing, a little, or a good deal that squeezes well and some that doesn't.
      contents = oneof
        [ pure ""
        , BS.pack <$> listOf arbitrary
        , (\n b -> BS.replicate n b) <$> choose (1, 200000) <*> arbitrary
        , BS.pack <$> vectorOf 70000 arbitrary
        ]
  shrink (Files m) = [ Files (Map.fromList kept) | kept <- shrinkList (const []) (Map.toList m) ]


-- | No name is another's folder: a zip, like a folder, can't hold both.
consistent :: Map String ByteString -> Bool
consistent m = and [ not ((a <> "/") `isPrefixOf` b) | a <- Map.keys m, b <- Map.keys m ]


spec :: Spec
spec = describe "Data.Zip" do
  it "what it writes, another zip reader reads back: every name, every byte, every checksum" $
    withMaxSuccess 25 $ property \(Files files) -> consistent files ==> ioProperty do
      tmp <- getTemporaryDirectory
      let zipPath = tmp </> "noodleos-zip-test.zip"
      writeZip zipPath [ Entry { entryName = n, entryBytes = b } | (n, b) <- Map.toList files ]
      back <- readBack zipPath `finally` removePathForcibly zipPath
      pure (Map.map BS.length back === Map.map BS.length files .&&. back === files)

  it "a folder packed is its files, by their paths in it" do
    tmp <- getTemporaryDirectory
    let dir = tmp </> "noodleos-zip-test-dir"
        zipPath = tmp </> "noodleos-zip-test-dir.zip"
        files = [("a.txt", "aaa"), ("sub/b.txt", "bbb"), ("sub/deep/c é.txt", ""), ("z.bin", BS.replicate 100000 7)]
    removePathForcibly dir
    for_ files \(p, b) -> createDirectoryIfMissing True (takeDirectory (dir </> p)) >> BS.writeFile (dir </> p) b
    (packDir zipPath dir >> readBack zipPath) `finally` (removePathForcibly dir >> removePathForcibly zipPath)
      >>= (`shouldBe` Map.fromList files)
