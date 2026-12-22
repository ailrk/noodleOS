{-# LANGUAGE LambdaCase #-}
{-# LANGUAGE NamedFieldPuns #-}
-- | A state file from before still holds what it held: test/golden/state-1.db
-- was written by noodleOS as it was on 2026-12-22 (by `filled`, below), and
-- everything in it must come back as it was put (`holds`), with nothing
-- skipped as unreadable.
--
-- People's state files were written by the noodleOS they ran then. A change
-- that fails this would lose something of theirs at their next upgrade: read
-- the old form as well as the new, or migrate it (NoodleOS.Store.SQLite).
--
-- When something new is kept, add it to `filled` and `holds`, and keep a new
-- file beside the old ones (which stay, and are held to what they had):
--
-- > NOODLEOS_GOLDEN_STATE=test/golden/state-2.db cabal test noodleos_test_integration --test-options='--match "state file from before"'
module Test.Stored (spec) where

import NoodleOS.Prelude
import Control.Monad (filterM, (>=>))
import Data.Aeson (Value(..), object, (.=))
import Data.ByteString qualified as BS
import Data.ClientPath (AbsPath(..), ClientPath(..))
import Data.File (File(..), FileType(..), defaultFileInfo)
import Data.Map.Strict qualified as Map
import NoodleOS.Access (Grant(..), Right(..), User(..))
import NoodleOS.ActiveUser (ActiveUser(..))
import NoodleOS.ActiveUser qualified as ActiveUser
import NoodleOS.Auth.Types (Auth(..), Username(..), authIdFromText)
import NoodleOS.Avatar qualified as Avatar
import NoodleOS.Avatar.Types (Avatar(..))
import NoodleOS.Config (TargetConfig(..))
import NoodleOS.History qualified as History
import NoodleOS.Locale (Locale(..))
import NoodleOS.Monad (NoodleOS, runNoodleOS)
import NoodleOS.Plugin (JsPluginSource(..))
import NoodleOS.Plugin.Versions (Version(..))
import NoodleOS.Plugin.Versions qualified as Versions
import NoodleOS.Room qualified as Room
import NoodleOS.Room.Types (Room(..))
import NoodleOS.Session qualified as Session
import NoodleOS.Session.Persist (StoredSession(..))
import NoodleOS.Session.Types (Session(..), Layout(..), TargetSessionData(..))
import NoodleOS.SharedLink (SharedLink(..), SharedLinkPasscode(..), SharedLinkType(..))
import NoodleOS.SharedLink qualified as SharedLink
import NoodleOS.State qualified as State
import NoodleOS.Store (Store(..), Collection(..), CollectionName(..), allDocs)
import NoodleOS.Store.SQLite qualified as SQLite
import NoodleOS.Sync qualified as Sync
import NoodleOS.Sync.Types (Device(..), Sync(..), newSync)
import NoodleOS.Types (Env(..))
import NoodleOS.Users qualified as Users
import NoodleOS.Workspace qualified as Workspace
import System.Directory (copyFile, createDirectoryIfMissing, doesFileExist, getTemporaryDirectory, removePathForcibly)
import System.Environment (lookupEnv)
import System.FilePath ((</>))
import Test.Hspec
import Text.Toml (TomlValue(..))
import Util.Env (defaultEnv, tid)


run :: Env -> NoodleOS a -> IO a
run env act = runNoodleOS env act >>= either (fail . show) pure


-- | noodleOS over this store, started as it starts: everything in memory
-- read from the store. With what was said of documents that couldn't be read.
startedOn :: Store -> IO (Env, IORef [Text])
startedOn store = do
  warned <- newIORef []
  let warn t = modifyIORef' warned (t :)
  env             <- defaultEnv
  sessionPool     <- Session.newPool (store.collection Sessions)
  activeUsers     <- ActiveUser.new (store.collection ActiveUsers)
  sharedLinkPool  <- SharedLink.newShareLinkPool warn (store.collection SharedLinks)
  history         <- History.newHistory store.history
  users           <- Users.loadUsers warn (store.collection Users) >>= newTVarIO
  workspaceStates <- Workspace.load warn (store.collection Workspaces) >>= newTVarIO
  rooms           <- Room.loadRooms (store.collection Rooms) >>= newTVarIO
  roomOccupants   <- Room.loadOccupants (store.collection RoomOccupants) >>= newTVarIO
  avatars         <- Avatar.load (store.collection Avatars) >>= newTVarIO
  sync            <- Sync.load (store.collection SyncDevices) >>= newSync
  pure (env { store, sessionPool, activeUsers, sharedLinkPool, history, users, workspaceStates, rooms, roomOccupants, avatars, sync }, warned)


ann, bo :: User
ann = User { name = "ann", email = Nothing, provider = Nothing, password = Nothing, admin = True, isRoot = True, grants = [] }
bo  = User { name = "Bo", email = Just "bo@example.com", provider = Just "idp", password = Nothing, admin = False, isRoot = False
           , grants = [Grant { target = tid, path = "docs", rights = set_fromList [List, Read, Share] }] }

-- | Their password is checked by an auth plugin.
cy :: User
cy = User { name = "cy", email = Nothing, provider = Just "ldap", password = Nothing, admin = False, isRoot = False, grants = [] }

picture :: ByteString
picture = BS.pack [0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3]

added :: (Text, TargetConfig)
added = ("7f3c9d0e-0000-4000-8000-00000000000a", TargetConfig { backend = "s3", settings = map_fromList [("bucket", TString "photos"), ("versions", TInt 3), ("public", TBool False)] })

script :: JsPluginSource
script = JsPluginSource { name = "My Plugin", source = "two()" }

desktop :: Value
desktop = object [ "windows" .= [ object [ "app" .= ("files" :: Text), "x" .= (10 :: Int) ] ], "wallpaper" .= ("dunes" :: Text) ]

-- | (Sessions and links from before are kept only until they end: these don't for a long while.)
farOff, when' :: UTCTime
farOff = read "2999-01-01 00:00:00 UTC"
when'  = read "2026-12-22 09:30:00 UTC"


-- | Everything noodleOS keeps, put there the way it's put.
filled :: Store -> IO ()
filled store = do
  (env, _) <- startedOn store
  let annId = Users.passwordUserId "ann"
  hash <- Users.hashPassword "pw-ann"
  run env do
    Users.putUser annId ann { password = Just hash }
    Users.putUser (Users.emailUserId "bo@example.com") bo
    Users.putUser (Users.passwordUserId "cy") cy

    s <- Session.newSession
    Session.modifySession s.sessionId \s' -> do
      for_ (Map.lookup tid s'.targets) \td -> writeTVar td.currentDir (AbsPath "/tmp/noodleos-test/docs")
      pure (s' :: Session) { authId = Just annId, layout = ListLayout, sidebarCollapsed = True, expireDate = farOff, userAgent = Just "Golden/1.0" }
    ActiveUser.add ActiveUser { authId = annId, loginAt = when', sessions = [s.sessionId], auth = Simple (Username "ann") }

    let file = defaultFileInfo { path = AbsPath "/tmp/noodleos-test/docs/a.txt", size = Just 5, mimetype = "text/plain", content = Regular }
    open   <- SharedLink.createSharedLink file tid Indefinite True Nothing
    locked <- SharedLink.createSharedLink file { path = AbsPath "/tmp/noodleos-test/docs/b.txt" } tid (Expiry farOff) False (Just (SharedLinkPasscode "open sesame"))
    SharedLink.addSharedLink open { creator = Just annId } env.sharedLinkPool
    SharedLink.addSharedLink locked env.sharedLinkPool
    SharedLink.consumeSharedLink locked.hash env.sharedLinkPool
    SharedLink.flushSharedLinks env.sharedLinkPool

    _ <- Versions.versionsOf script { source = "one()" }
    _ <- Versions.versionsOf script

    _ <- Workspace.change s.sessionId annId (const desktop)
    _ <- Workspace.change s.sessionId annId (const desktop)

    Room.saveRoom "Studio" [Grant { target = tid, path = "", rights = set_fromList [List, Read, Write] }]
    _ <- Room.add "Studio" annId
    Room.moveTo annId (Just "Studio")

    Avatar.set annId picture >>= either (liftIO . fail . txt_unpack) pure

    -- (A device's folder is opened as it's made: the test target's, which is this folder.)
    liftIO (createDirectoryIfMissing True "/tmp/noodleos-test")
    _ <- Sync.add "laptop" annId tid (ClientPath "/")
    pure ()
  Session.flushSessions env.sessionPool
  State.saveSettings store State.Stored { locale = Just JA, targets = [added], jsPlugins = [script] }
  (store.collection TargetCredentials).put (fst added) (object [ "token" .= ("t1" :: Text) ])
  for_ [1 .. 2 :: Int] \n -> do
    eid <- History.nextId env.history
    History.addEntry env.history History.HistoryEntry
      { entryId = eid, timestamp = when', session = "5e55", user = Just "ann", succeeded = n == 1
      , operation = History.OpRename tid (ClientPath "/docs/a.txt") (ClientPath ("/docs/a" <> show n <> ".txt")) }


-- | What `filled` put is what a noodleOS started on the store has.
holds :: Store -> Expectation
holds store = do
  (env, warned) <- startedOn store
  let annId = Users.passwordUserId "ann"

  users <- readTVarIO env.users
  Map.keys users `shouldMatchList` [annId, Users.emailUserId "bo@example.com", Users.passwordUserId "cy"]
  fmap (\u -> u { password = Nothing }) (Map.lookup annId users) `shouldBe` Just ann
  Users.checkPassword users "ann" "pw-ann" `shouldBe` True
  Users.checkPassword users "ann" "wrong"  `shouldBe` False
  Map.lookup (Users.emailUserId "bo@example.com") users `shouldBe` Just bo
  Map.lookup (Users.passwordUserId "cy") users `shouldBe` Just cy

  sessions <- allDocs (\t -> modifyIORef' warned (t :)) (store.collection Sessions)
  [ (s.authId, s.layout, s.sidebarCollapsed, s.expireDate, s.userAgent, [ (t, dir) | (t, dir, _) <- s.targets ]) | (_, s :: StoredSession) <- sessions ]
    `shouldBe` [(Just annId, ListLayout, True, farOff, Just "Golden/1.0", [(tid, AbsPath "/tmp/noodleos-test/docs")])]
  -- Who's logged in comes back with a session of theirs (Session.restoreSession), from what's kept of them.
  again  <- run env ((.sessionId) <$> Session.newSession)
  run env (ActiveUser.restoreSession annId again) `shouldReturn` True
  active <- run env (ActiveUser.lookupUser annId)
  fmap (\u -> (u.loginAt, case u.auth of { Simple (Username n) -> n; _ -> "?" })) active `shouldBe` Just (when', "ann")

  links <- SharedLink.getAllSharedLinks env.sharedLinkPool
  [ (l.file.path, l.file.size, l.file.mimetype, l.linkType, l.readonly, l.revoked, l.accessCount, l.targetId, l.creator) | l <- sortOn (.file.path) links ]
    `shouldBe`
    [ (AbsPath "/tmp/noodleos-test/docs/a.txt", Just 5, "text/plain", Indefinite,    True,  False, 0, tid, Just annId)
    , (AbsPath "/tmp/noodleos-test/docs/b.txt", Just 5, "text/plain", Expiry farOff, False, False, 1, tid, Nothing)
    ]
  [ SharedLink.checkPasscode h attempt | l <- links, Just h <- [l.passcode], attempt <- ["open sesame", "wrong"] ] `shouldBe` [True, False]

  settings <- State.loadSettings (\t -> modifyIORef' warned (t :)) store
  (settings.locale, settings.targets) `shouldBe` (Just JA, [added])
  [ (p.name, p.source) | p <- settings.jsPlugins ] `shouldBe` [("My Plugin", "two()")]
  versions <- run env (Versions.versionsOf script)
  [ (v.hash, v.source) | v <- versions ] `shouldBe` [(Versions.hashOf "two()", "two()"), (Versions.hashOf "one()", "one()")]

  run env (Workspace.get annId) `shouldReturn` (2, Just desktop)

  rooms <- readTVarIO env.rooms
  [ (name, r.grants, r.members) | (name, r) <- Map.toList rooms ]
    `shouldBe` [("Studio", [Grant { target = tid, path = "", rights = set_fromList [List, Read, Write] }], set_singleton annId)]
  readTVarIO env.roomOccupants `shouldReturn` Map.singleton annId "Studio"

  avatars <- readTVarIO env.avatars
  fmap (.jpeg) (Map.lookup annId avatars) `shouldBe` Just picture

  (store.collection TargetCredentials).list `shouldReturn` [(fst added, object [ "token" .= ("t1" :: Text) ])]

  devices <- readTVarIO env.sync.devices
  [ (d.name, d.user, d.target, d.folder) | d <- Map.elems devices ] `shouldBe` [("laptop", annId, tid, ClientPath "/")]

  entries <- History.getHistory env.history
  [ (e.entryId, e.timestamp, e.user, e.succeeded, e.operation) | e <- entries ] `shouldBe`
    [ (n - 1, when', Just "ann", n == 1, History.OpRename tid (ClientPath "/docs/a.txt") (ClientPath ("/docs/a" <> show n <> ".txt"))) | n <- [2, 1 :: Int] ]
  History.nextId env.history `shouldReturn` 2

  -- Every kind of thing kept is in the file, and none of it was passed over as unreadable.
  empty <- filterM (\c -> null <$> (store.collection c).list) [minBound .. maxBound]
  empty `shouldBe` []
  readIORef warned `shouldReturn` []


-- | A state file of its own to work on: nothing is written beside the one kept.
withStateFile :: Maybe FilePath -> (FilePath -> IO a) -> IO a
withStateFile from k = do
  tmp <- getTemporaryDirectory
  let path = tmp </> "noodleos-golden-state.db"
      clear = for_ ["", "-wal", "-shm"] (removePathForcibly . (path <>))
  clear
  -- (Its bytes, not the file: what's kept may not be writable, and SQLite writes as it opens.)
  for_ from (BS.readFile >=> BS.writeFile path)
  k path `finally` clear


spec :: Spec
spec = describe "A state file from before" do
  it "what noodleOS keeps now comes back as it was put (and that's how the files kept here were made)" do
    withStateFile Nothing \path -> do
      SQLite.open path >>= \store -> filled store >> store.close
      SQLite.open path >>= \store -> holds store >> store.close
      -- Kept as a golden file, when asked for one.
      lookupEnv "NOODLEOS_GOLDEN_STATE" >>= traverse_ \to -> do
        there <- doesFileExist to
        when there (fail (to <> " is there already: a state file kept isn't written over"))
        copyFile path to

  it "the one written on 2026-12-22 still holds what it held (test/golden/state-1.db)" do
    withStateFile (Just "test/golden/state-1.db") \path ->
      SQLite.open path >>= \store -> holds store >> store.close
