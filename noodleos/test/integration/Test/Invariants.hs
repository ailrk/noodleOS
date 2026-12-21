{-# LANGUAGE NamedFieldPuns #-}
{-# OPTIONS_GHC -Wno-orphans #-}
-- | What must hold whatever is put in: of a state file taken in
-- (NoodleOS.Server.Transfer), of the names things have in every language
-- (NoodleOS.Locale), of the listings kept for synced folders
-- (NoodleOS.Sync.Types), and of what the page is made of
-- (NoodleOS.Server.Static).
module Test.Invariants (spec) where

import NoodleOS.Prelude
import Data.Aeson (Value (..))
import Data.Aeson.KeyMap qualified as KeyMap
import Data.ClientPath (AbsPath(..))
import Data.List (nub)
import Data.Maybe (fromJust)
import NoodleOS.Access.Types (Grant(..), Right(..))
import NoodleOS.Auth.Types (AuthId, authIdKey)
import NoodleOS.Locale (Locale)
import NoodleOS.Locale qualified as Locale
import NoodleOS.Location qualified as Location
import NoodleOS.Room (roomName)
import NoodleOS.Server qualified as NoodleOS
import NoodleOS.Server.Transfer (RoomIn(..), Taken(..), takeIn)
import NoodleOS.Sync.Types (Sync(..), changedAt, newSync)
import NoodleOS.Target.Types (TargetId(..))
import NoodleOS.Users qualified as Users
import Data.UUID qualified as UUID
import Network.Wai.Test (SResponse (..))
import Data.Aeson qualified as Aeson
import Data.ByteString.Char8 qualified as BC
import Network.HTTP.Types.Header (hContentType)
import Test.Hspec
import Test.Hspec.QuickCheck (prop)
import Test.Hspec.Wai (get, liftIO, with)
import Test.QuickCheck
import UnliftIO.STM (dupTChan, tryReadTChan)
import Util.Env (defaultEnv, root, target, tid)


spec :: Spec
spec = do
  describe "a state file taken in" do
    prop "never takes a name that's there, or the same name twice" \(File taken rooms) ->
      let names = [ as | (_, as, _, _) <- (run taken rooms).rooms ]
      in conjoin
           [ counterexample "a name that's taken" (all (`set_notMember` taken) names)
           , counterexample "a name twice" (nub names === names)
           , counterexample "a room missing, or one too many" (length names === length rooms)
           , counterexample "a name that isn't one a room may have" (all ((== Just True) . fmap (const True) . roomName) names)
           ]

    prop "keeps a room's own name whenever it's free: not there, and not given to a room before it" \(File taken rooms) ->
      let given = [ (r.name, as) | (r, as, _, _) <- (run taken rooms).rooms ]
      in conjoin
           [ counterexample (show name <> " was free, and became " <> show as) (as === name)
           | (n, (name, as)) <- zip [0 :: Int ..] given, name `set_notMember` taken, name `notElem` map snd (take n given) ]

    prop "lets in only who's a user here, and what's granted in storage that's here; says how many of each it left out" \(File taken rooms) ->
      let t = run taken rooms
      in conjoin
           [ conjoin
               [ counterexample "someone who isn't a user here" (all (`elem` known) members)
               , counterexample "a member nobody put in the file" (all ((`elem` map fst r.members) . authIdKey) members)
               , counterexample "a grant in storage that isn't here" (all ((== tid) . (.target)) grants)
               , counterexample "members kept and left out aren't all there were" (length members + count "membersLeftOut" said === length r.members)
               , counterexample "grants kept and left out aren't all there were" (length grants + number "grantsLeftOut" said === length r.grants)
               , number "members" said === length members
               , number "grants" said === length grants
               ]
           | ((r, _, grants, members), said) <- zip t.rooms t.report ]

    prop "takes a desktop in only for someone who's here, and names the others" \(File _ _) (people :: [Person]) ->
      let t = takeIn (`elem` known) (== tid) set_empty [] [ ((p.key, p.name), Null) | p <- people ]
      in conjoin
           [ counterexample "a desktop for someone who isn't here" (all ((`elem` known) . fst) t.desktops)
           , length t.desktops + length t.unknown === length people
           ]

  describe "the names things have in every language" do
    it "a phrase is found by any of its names, and a name leads to the others" do
      for_ [ minBound .. maxBound :: Locale ] \locale ->
        for_ (map_toList (Locale.messages locale)) \(english, translated) -> do
          let ways = Locale.ways english
          (english, translated, ways) `shouldSatisfy` \_ -> english `elem` ways && translated `elem` ways
          -- (Typed in the language, it's found too: what's found says it that way.)
          (translated, Locale.ways translated) `shouldSatisfy` \(t, found) -> t `elem` found
          nub ways `shouldBe` ways

    prop "a name the interface doesn't have has no other" \(s :: String) ->
      let made = txt_pack ("\1962 made up: " <> s)
      in Locale.ways made === []

  describe "the listings kept for synced folders" do
    prop "a change lets go of exactly those whose folder it's in" \(tops :: [Path]) (Path changed) -> ioProperty do
      sync <- newSync map_empty
      now  <- time_now
      let key (Path p) = (tid, AbsPath (root <> p))
          Just at = Location.inside target (AbsPath (root <> changed))
      heard <- atomically (dupTChan sync.changes)
      atomically (writeTVar sync.trees (map_fromList [ (key t, (now, "kept")) | t <- tops ]))
      atomically (changedAt sync at)
      left  <- map_keys <$> readTVarIO sync.trees
      told  <- atomically (tryReadTChan heard)
      count' <- readTVarIO sync.changed
      -- (By the paths' parts, not their letters: "a/b" is in "a", "ab" isn't.)
      let parts p = filter (not . null) (splitOn '/' p)
          holds (Path top) = parts top `isPrefixOf` parts changed
      pure $ conjoin
        [ counterexample ("kept: " <> show left) (set_fromList left === set_fromList [ key t | t <- tops, not (holds t) ])
        , counterexample "those listening weren't told" (fmap Location.pathOf told === Just (Location.pathOf at))
        , count' === 1
        ]

  describe "what the page is made of" $ with (NoodleOS.application <$> defaultEnv) do
    it "is all there to be fetched, and the service worker isn't among it" do
      res <- get "/shell"
      let Just (Object listed) = Aeson.decode (simpleBody res)
          Just (Array files)   = KeyMap.lookup "files" listed
          paths = [ txt_encode p | String p <- foldr (:) [] files ]
      liftIO (length paths `shouldSatisfy` (> 20))
      liftIO (paths `shouldSatisfy` all ("/static/" `BC.isPrefixOf`))
      liftIO (paths `shouldSatisfy` notElem "/static/serviceWorker.js")
      for_ paths \path -> get path >>= \got -> liftIO ((path, simpleStatus got) `shouldSatisfy` ((== 200) . fromEnum . snd))
      worker <- get "/sw.js"
      liftIO (lookup hContentType (simpleHeaders worker) `shouldSatisfy` maybe False ("javascript" `BC.isInfixOf`))
      -- (The version is what tells a browser to fetch it all again: the same while nothing changed.)
      again <- get "/shell"
      liftIO (simpleBody again `shouldBe` simpleBody res)
  where
    run taken rooms = takeIn (`elem` known) (== tid) taken rooms []
    number k (Object o) = case KeyMap.lookup k o of { Just (Number n) -> round n; _ -> -1 :: Int }
    number _ _ = -1
    count k (Object o) = case KeyMap.lookup k o of { Just (Array a) -> length a; _ -> -1 }
    count _ _ = -1
    splitOn c s = case break (== c) s of { (a, []) -> [a]; (a, _ : rest) -> a : splitOn c rest }


-- | The users there are here, in these tests.
known :: [AuthId]
known = map Users.passwordUserId [ "ann", "bob", "cy" ]


-- | Someone a file names: a user here, a user from elsewhere, or a key that's no user's at all.
data Person = Person { key :: Text, name :: Text } deriving Show

instance Arbitrary Person where
  arbitrary = oneof
    [ (\who -> Person (authIdKey (Users.passwordUserId who)) who) <$> elements [ "ann", "bob", "cy", "from-elsewhere", "another" ]
    , Person <$> elements [ "", "not a key", "930a68a5" ] <*> pure "nobody"
    ]


-- | A state file's rooms, and the room names there are here. Few names, so they clash.
data File = File (Set Text) [RoomIn]

instance Show File where
  show (File taken rooms) = "taken " <> show (set_toList taken) <> ", rooms " <> show [ (r.name, length r.members, length r.grants) | r <- rooms ]

instance Arbitrary File where
  arbitrary = File <$> (set_fromList <$> listOf aName) <*> listOf room
    where
      aName = elements [ "den", "den (2)", "den (3)", "lab", "x", txt_replicate 64 "n", txt_replicate 61 "m" ]
      room = do
        name    <- aName
        members <- listOf ((\(p :: Person) -> (p.key, p.name)) <$> arbitrary)
        grants  <- listOf (frequency [ (3, Just <$> grant tid), (2, Just <$> grant elsewhere), (1, pure Nothing) ])
        pure RoomIn { name, grants, members, document = Nothing }
      grant t = (\path -> Grant { target = t, path, rights = set_fromList [List, Read] }) <$> elements [ "", "docs", "a/b" ]
      elsewhere = TargetId (fromJust (UUID.fromString "22222222-35ad-49bb-b118-8e8fc24abf80"))


-- | A path under the test's root, of few parts: so one is often in another, or only looks it ("ab" beside "a").
newtype Path = Path FilePath deriving Show

instance Arbitrary Path where
  arbitrary = Path . intercalate "/" <$> resize 4 (listOf (elements [ "a", "ab", "b", "a b" ]))
