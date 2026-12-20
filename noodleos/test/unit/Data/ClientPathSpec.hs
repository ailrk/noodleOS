module Data.ClientPathSpec (spec) where

import NoodleOS.Prelude
import Data.Char (isPrint)
import Data.ClientPath qualified as ClientPath
import Data.ClientPath (AbsPath(..), Root(..), newAbsPath, (<./>))
import NoodleOS.Types (ClientPath(..), RawClientPath(..))
import Network.URI.Encode qualified as URI
import System.FilePath ((</>), normalise)
import Test.Hspec
import Test.QuickCheck


spec :: Spec
spec = do
  resolveDotsSpec
  packedSpec
  describe "ClientPath (property-based)" do
    it "fromClientPath . toClientPath = id" do
      property $ \(RelPath p) -> do
        let absPath = mkAbsPath p
        ClientPath.fromClientPath (Root (AbsPath rootPath)) (ClientPath.toClientPath (Root (AbsPath rootPath)) (AbsPath absPath)) === AbsPath absPath

    it "fromRawClientPath . toRawClientPath = id" do
      property $ \(RelPath p) -> do
        let absPath = mkAbsPath p
        ClientPath.fromRawClientPath rootPath (ClientPath.toRawClientPath rootPath absPath) === absPath

    it "ClientPath must be percent encoded" do
      property $ \(RelPath p) -> do
        let absPath = mkAbsPath p
        let ClientPath s = ClientPath.toClientPath (Root (AbsPath rootPath)) (AbsPath absPath)
        URI.encode (URI.decode s) == s

    it "RawClientPath should not start with /" do
      property $ \(RelPath p) -> do
        let absPath = mkAbsPath p
        let RawClientPath s = ClientPath.toRawClientPath rootPath absPath
        case s of
          '/':_ -> False
          _ -> True

    it "toClientPath . fromClientPath = id" do
      property $ \(RelPath p) ->
        let absPath    = mkAbsPath p
            root'      = Root (AbsPath rootPath)
            clientPath = ClientPath.toClientPath root' (AbsPath absPath)
        in ClientPath.toClientPath root' (ClientPath.fromClientPath root' clientPath) === clientPath

    it "distinct abs paths produce distinct ClientPaths" do
      property $ \(RelPath p1) (RelPath p2) ->
        let abs1  = mkAbsPath p1
            abs2  = mkAbsPath p2
            root' = Root (AbsPath rootPath)
        in abs1 /= abs2 ==>
           ClientPath.toClientPath root' (AbsPath abs1) /= ClientPath.toClientPath root' (AbsPath abs2)

    it "newAbsPath accepts absolute paths" do
      newAbsPath "/root/file" `shouldBe` Just (AbsPath "/root/file")

    it "newAbsPath rejects relative paths" do
      newAbsPath "relative/path" `shouldBe` Nothing
      newAbsPath "file.txt" `shouldBe` Nothing

    it "(<./>) appends paths like </> on the underlying FilePath" do
      AbsPath "/root" <./> AbsPath "sub/file" `shouldBe` AbsPath "/root/sub/file"
  where
    mkAbsPath p = (normalise $ coerce rootPath </> dropWhile (== '/') p)
    rootPath = "/root"


-- | Relative, printable paths
newtype RelPath = RelPath FilePath
  deriving (Show, Eq)


instance Arbitrary RelPath where
  arbitrary = RelPath <$> genSafePath


-- Generate relative, printable paths with slashes. No "." or ".." segments:
-- those aren't names, client paths resolve them (see resolveDotsSpec), so a
-- path with them doesn't round-trip to itself.
genSafePath :: Gen FilePath
genSafePath = do
  segments <- listOf1 genSegment
  return $ foldr1 (\a b -> a ++ "/" ++ b) segments
  where
    genSegment = listOf1 (suchThat arbitrary (\c -> isPrint c && c /= '/')) `suchThat` (`notElem` [".", ".."])


resolveDotsSpec :: Spec
resolveDotsSpec = describe "resolveDots" do
  it "resolves . and .." do
    ClientPath.resolveDots "/a/./b/../c" `shouldBe` "/a/c"
    ClientPath.resolveDots "a/b/../../c" `shouldBe` "c"

  it "never climbs above the top" do
    ClientPath.resolveDots "/.." `shouldBe` "/"
    ClientPath.resolveDots "/a/../../etc" `shouldBe` "/etc"

  it "leaves a path without . or .. alone" do
    ClientPath.resolveDots "/srv/files/a b.txt" `shouldBe` "/srv/files/a b.txt"

  it "a client path with .. lands outside the root, where withinRoot catches it" do
    let root = Root (AbsPath "/srv/files")
        path = ClientPath.fromClientPath root (ClientPath "..%2Fetc%2Fpasswd")
    path `shouldBe` AbsPath "/srv/etc/passwd"
    ClientPath.withinRoot root path `shouldBe` False


-- | A path is kept packed (as bytes): whatever it's made from is what's read
-- back, and nothing about it shows.
packedSpec :: Spec
packedSpec = describe "AbsPath, kept packed" do
  -- Any characters at all: also those that aren't text (the system gives a
  -- name's odd bytes as characters of their own, U+DC80 and up).
  let anyPath = listOf (toEnum <$> frequency [(6, choose (0x20, 0x7E)), (2, choose (0, 0x10FFFF)), (1, choose (0xDC80, 0xDCFF))]) :: Gen String

  it "gives back the path it was made from, whatever is in it" do
    forAll anyPath \path -> (AbsPath path).unAbsPath === path

  it "matches as the path it was made from" do
    forAll anyPath \path -> let AbsPath got = AbsPath path in got === path

  it "is in the order, and the same, as the paths themselves" do
    forAll ((,) <$> anyPath <*> anyPath) \(a, b) ->
      (compare (AbsPath a) (AbsPath b), AbsPath a == AbsPath b) === (compare a b, a == b)

  it "shows as it always did" do
    show (AbsPath "/srv/a b") `shouldBe` "AbsPath {unAbsPath = \"/srv/a b\"}"
    show (Just (AbsPath "/")) `shouldBe` "Just (AbsPath {unAbsPath = \"/\"})"

