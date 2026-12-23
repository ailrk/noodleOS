{-# LANGUAGE LambdaCase #-}
{-# LANGUAGE NamedFieldPuns #-}
-- | The laws instances are trusted to keep, checked: what's written is read
-- back as it was (in URLs, in the state file, in a config file), and what
-- combines does so the way `<>` promises.
--
-- Left out on purpose: instances with no law to break (Debug, FromForm, the
-- htmx ones), and Eq/Ord pairs made from one projection, which agree by
-- construction (Location, SomeCacheKey).
module LawsSpec (spec) where

import NoodleOS.Prelude
import Data.Aeson (FromJSON, ToJSON)
import Data.Aeson qualified as Aeson
import Data.ClientPath (AbsPath(..), ClientPath(..))
import Data.Time.Clock.POSIX (posixSecondsToUTCTime)
import Data.UUID qualified as UUID
import NoodleOS.Access (Grant(..), Right(..), User(..))
import NoodleOS.Auth.Types (PasswordHash(..), authIdFromText)
import NoodleOS.Config (Config(..), TargetConfig(..), Targets(..))
import NoodleOS.Config.Toml (parseConfigFile, serializeConfig)
import NoodleOS.Display (Display(..), DeviceType(..), Resolution(..))
import NoodleOS.Locale (Locale)
import NoodleOS.Session.Persist (StoredSession(..))
import NoodleOS.Session.Types (Layout(..), Selected(..))
import NoodleOS.SharedLink (SharedLinkHash(..))
import NoodleOS.Sort (SortFileBy(..))
import NoodleOS.Target.Types (TargetId(..))
import NoodleOS.Theme (Theme(..))
import System.Directory (getTemporaryDirectory, removeFile)
import System.FilePath ((</>))
import Test.Hspec
import Test.QuickCheck
import Text.Toml (TomlValue(..))
import Web.HttpApiData (FromHttpApiData(..), ToHttpApiData(..))


-- | What's put in a URL is what's taken out of it.
urlRoundTrip :: (Eq a, Show a, ToHttpApiData a, FromHttpApiData a) => Gen a -> Property
urlRoundTrip gen = forAll gen \a -> parseUrlPiece (toUrlPiece a) === Right a


-- | What's stored reads back as what was stored.
jsonRoundTrip :: (Eq a, Show a, ToJSON a, FromJSON a) => Gen a -> Property
jsonRoundTrip gen = forAll gen \a -> Aeson.fromJSON (Aeson.toJSON a) === Aeson.Success a


-- | `<>` groups either way, and `mempty` changes nothing; `shown` is what two values are compared by.
monoid :: (Monoid a, Eq b, Show b) => (a -> b) -> Gen a -> Property
monoid shown gen = forAllShow ((,,) <$> gen <*> gen <*> gen) (\(a, b, c) -> show (shown a, shown b, shown c)) (\(a, b, c) ->
  shown ((a <> b) <> c) === shown (a <> (b <> c)) .&&. shown (a <> mempty) === shown a .&&. shown (mempty <> a) === shown a)


spec :: Spec
spec = describe "Laws" do
  describe "what's written into a URL is read back as it was" do
    it "a path"          (urlRoundTrip (ClientPath <$> name))
    it "a target's id"   (urlRoundTrip targetId)
    it "a sort order"    (urlRoundTrip (elements [ByNameUp, ByNameDown, ByModifiedUp, ByModifiedDown, BySizeUp, BySizeDown]))
    it "a layout"        (urlRoundTrip (elements [ThumbnailLayout, ListLayout]))
    it "a language"      (urlRoundTrip (Shown <$> locale))
    it "a resolution"    (urlRoundTrip (Resolution <$> choose (0, 20000) <*> choose (0, 20000)))
    it "a display"       (urlRoundTrip (elements [Mobile, Desktop, NoDisplay]))
    it "a share link"    (urlRoundTrip (SharedLinkHash . txt_pack <$> listOf1 (elements (['a' .. 'z'] <> ['0' .. '9']))))

  describe "what's kept in the state file is read back as it was" do
    it "a grant" (jsonRoundTrip grant)
    it "a user"  (jsonRoundTrip user)
    -- (No Eq of its own: it's the same when it's written the same again.)
    it "a session" $ forAllShow session (show . Aeson.toJSON) \s ->
      (Aeson.toJSON <$> (Aeson.fromJSON (Aeson.toJSON s) :: Aeson.Result StoredSession)) === Aeson.Success (Aeson.toJSON s)

  describe "what's shown is read back" do
    it "a theme"    (forAll (elements [Dark, Light]) \t -> show (read (show t) :: Theme) === show t)
    it "a language" (forAll locale \l -> (read (show l) :: Locale) === l & counterexample (show l))

  describe "what combines, combines as a monoid" do
    it "a selection" (monoid id selection)
    it "a config"    (monoid seen config)

    it "of two configs the later one's settings win, and their lists follow one another" do
      forAllShow ((,) <$> config <*> config) (\(a, b) -> show (seen a, seen b)) \(a, b) ->
        let both' = a <> b
        in both'.port === (b.port <|> a.port)
           .&&. both'.stateFile === (b.stateFile <|> a.stateFile)
           .&&. both'.targets.unTargets === a.targets.unTargets <> b.targets.unTargets
           .&&. both'.pluginJsFiles === a.pluginJsFiles <> b.pluginJsFiles

  -- (It's written to be downloaded from Settings: the secret that makes the first admin has no place in that.)
  it "a config written as a file reads back as it was, but for the setup secret, which is never written" do
    forAllShow config (show . seen) \c -> ioProperty do
      tmp <- getTemporaryDirectory
      let path = tmp </> "noodleos-laws-config.toml"
      writeFile path (txt_unpack (serializeConfig c))
      back <- parseConfigFile (Just path) `finally` removeFile path
      pure (seen back === seen (c :: Config Maybe) { setupSecret = Nothing })


-- | A language, shown by its code (Locale's own Show).
newtype Shown = Shown Locale deriving Eq
instance Show Shown where show (Shown l) = show l
instance ToHttpApiData Shown where toUrlPiece (Shown l) = toUrlPiece l
instance FromHttpApiData Shown where parseUrlPiece = fmap Shown . parseUrlPiece


-- | What a config says, for comparing two (Config has no Eq).
seen :: Config Maybe -> (Maybe Int, Maybe String, Maybe Bool, Maybe String, [TargetConfig], [FilePath], [Text], (Maybe FilePath, Maybe Bool, Maybe Text))
seen c = (c.port, show <$> c.theme, c.readOnly, show <$> c.locale, c.targets.unTargets, c.pluginJsFiles, c.pluginStores, (c.stateFile, c.trustProxy, c.setupSecret))


name :: Gen String
name = listOf1 (elements ("abcXYZ019 ._-é字" :: String))

word :: Gen Text
word = txt_pack <$> listOf1 (elements (['a' .. 'z'] <> ['0' .. '9']))

locale :: Gen Locale
locale = elements [minBound .. maxBound]

targetId :: Gen TargetId
targetId = TargetId <$> (UUID.fromWords <$> arbitrary <*> arbitrary <*> arbitrary <*> arbitrary)

grant :: Gen Grant
grant = Grant <$> targetId <*> (intercalate "/" <$> listOf name) <*> (set_fromList <$> sublistOf [List, Read, Write, Delete, Share])

user :: Gen User
user = do
  password <- maybe' (PasswordHash . txt_encode <$> word)
  User <$> word <*> maybe' ((<> "@example.com") <$> word) <*> maybe' word <*> pure password <*> arbitrary <*> arbitrary <*> listOf grant

maybe' :: Gen a -> Gen (Maybe a)
maybe' g = oneof [pure Nothing, Just <$> g]

session :: Gen StoredSession
session = do
  authId     <- maybe' (authIdFromText <$> word)
  deviceType <- elements [DeviceMobile, DeviceTablet, DeviceBot, DeviceDesktop, DeviceUnknown]
  resolution <- maybe' (Resolution <$> choose (1, 9000) <*> choose (1, 9000))
  let time = posixSecondsToUTCTime . fromIntegral <$> choose (0, 4000000000 :: Int)
  expireDate <- time
  lastSeen   <- time
  sidebarCollapsed <- arbitrary
  layout     <- elements [ThumbnailLayout, ListLayout]
  locale'    <- toUrlPiece <$> locale
  userAgent  <- maybe' word
  clientAddress <- maybe' word
  targets    <- listOf ((,,) <$> targetId <*> (AbsPath . ("/" <>) <$> name) <*> elements [ByNameUp, ByModifiedDown, BySizeUp])
  pure StoredSession { authId, deviceType, resolution, expireDate, lastSeen, sidebarCollapsed, layout, locale = locale', userAgent, clientAddress, targets }

selection :: Gen Selected
selection = listOf (ClientPath <$> elements ["/a", "/b", "/c", "/d"]) <&> \case
  []     -> NoSelection
  x : xs -> Selected x xs

config :: Gen (Config Maybe)
config = do
  port      <- maybe' (choose (1, 65535))
  theme     <- maybe' (elements [Dark, Light])
  readOnly  <- maybe' arbitrary
  locale'   <- maybe' locale
  -- (Of a plugin's type, never a built-in one's: a folder's table is checked as it's read, and must have its `root`.)
  targets   <- listOf (TargetConfig . ("plugin-" <>) <$> word <*> (map_fromList <$> listOf ((,) <$> word <*> oneof [TString <$> word, TInt <$> choose (0, 1000), TBool <$> arbitrary])))
  jsFiles   <- listOf (("/" <>) <$> name)
  stores    <- listOf (("https://" <>) <$> word)
  stateFile <- maybe' (("/" <>) . txt_unpack <$> word)
  trust     <- maybe' arbitrary
  secret    <- maybe' word
  pure (mempty :: Config Maybe)
    { port, theme, readOnly, locale = locale', targets = Targets targets, pluginJsFiles = jsFiles, pluginStores = stores
    , stateFile, trustProxy = trust, setupSecret = secret }
