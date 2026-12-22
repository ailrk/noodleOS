-- | What every storage must do, whatever it's made of: after any run of
-- writes, new folders, renames, moves and deletes, it holds exactly the files
-- and folders a plain map would, each file with the bytes last written to it.
--
-- A storage (a `Subject`) is given random runs of commands, each one checked
-- against the map (the model) by walking the whole storage after it. Three
-- things that must be refused are tried along the way: a file that isn't
-- there is `not_found` to ask about and to read, and a move onto a name
-- that's taken is refused and changes nothing (noodleOS gives the moved file
-- another name before it asks: a plugin never writes over on a move).
--
-- A backend plugin's tests hand it how they ask the plugin (`viaPlugin`);
-- noodleOS's own hand it a `Subject` made of a `Storage`.
--
-- Only what a person can do from noodleOS is tried, on what's there: a
-- command the model has no answer for (deleting what isn't there, a new
-- folder where one is) is never made, so a storage is free in those.
module NoodleOS.Sidecar.Contract
  ( Subject(..)
  , Ask
  , viaPlugin
  , holds
    -- * For the curious
  , Command(..)
  , Model
  , apply
  ) where

import Control.Exception (SomeException, displayException, fromException, try)
import Data.Aeson (Value(..), (.=))
import Data.Aeson.KeyMap qualified as KeyMap
import Data.Aeson.Types (Pair)
import Data.ByteString (ByteString)
import Data.ByteString qualified as BS
import Data.Foldable (toList)
import Data.List (inits, isPrefixOf)
import Data.Map.Strict (Map)
import Data.Map.Strict qualified as Map
import Data.Maybe (isJust, isNothing)
import Data.Text (Text)
import Data.Text qualified as T
import NoodleOS.Sidecar.Plugin (PluginError(..))
import Test.QuickCheck
import Test.QuickCheck.Monadic (assert, monadicIO, monitor, run)


-- | A storage, as the contract uses it. Paths are from its root ("/a/b");
-- a refusal is its kind (not_found, exists, ...) or whatever else was said.
data Subject = Subject
  { list      :: Text -> IO (Either Text [(Text, Bool)])   -- ^ what's in a folder: each path, and whether it's a folder
  , isFolder  :: Text -> IO (Either Text Bool)             -- ^ stat
  , read      :: Text -> IO (Either Text ByteString)
  , write     :: Text -> [ByteString] -> IO (Either Text ())
  , newFolder :: Text -> IO (Either Text ())
  , delete    :: Text -> IO (Either Text ())
  , rename    :: Text -> Text -> IO (Either Text ())       -- ^ a path, and its new name
  , move      :: Text -> Text -> IO (Either Text ())       -- ^ from a path to a path
  }


-- | A request to a plugin's handler, as its tests make it: the method, its
-- params (the target aside), the pieces of a file written; the answer, and
-- the bytes sent back.
type Ask = Text -> [Pair] -> [ByteString] -> IO (Either PluginError Value, ByteString)


-- | A plugin's target as a storage, through the plugin's own methods.
viaPlugin :: Ask -> Subject
viaPlugin ask = Subject
  { list      = \p -> answered (ask "list" (at p) []) \v _ -> case v of
      Array files -> [ (p, kind == String "dir") | Object f <- toList files
                                                    , Just (String p) <- [KeyMap.lookup "path" f], Just kind <- [KeyMap.lookup "type" f] ]
      _           -> []
  , isFolder  = \p -> answered (ask "stat" (at p) []) \v _ -> case v of
      Object f -> KeyMap.lookup "type" f == Just (String "dir")
      _        -> False
  , read      = \p -> answered (ask "read" (("stream" .= (1 :: Int)) : at p) []) \_ bytes -> bytes
  , write     = \p pieces -> done (ask "write" ([ "stream" .= (1 :: Int), "size" .= sum (map BS.length pieces) ] <> at p) pieces)
  , newFolder = \p -> done (ask "newFolder" (at p) [])
  , delete    = \p -> done (ask "delete" (at p) [])
  , rename    = \p name -> done (ask "rename" (("name" .= name) : at p) [])
  , move      = \from to -> done (ask "move" [ "moves" .= [[from, to]] ] [])
  }
  where
    at p = [ "path" .= p ]
    done asked = answered asked \_ _ -> ()
    answered asked from = try asked >>= \case
      Right (Right v, bytes) -> pure (Right (from v bytes))
      Right (Left e, _)      -> pure (Left e.kind)
      -- (A handler refuses by throwing.)
      Left e                 -> pure (Left (maybe (T.pack (displayException e)) (\(PluginError kind _) -> kind) (fromException (e :: SomeException))))


------------------------------------------------------------
-- The model

-- | A storage as a map: what's at each path, a file's bytes or a folder (Nothing).
-- The root is there without being in it.
type Model = Map [Text] (Maybe ByteString)


data Command
  = Write [Text] [ByteString]     -- ^ a new file, or new contents for one that's there
  | NewFolder [Text]
  | Delete [Text]                 -- ^ a file, or a folder and all that's in it
  | Rename [Text] Text
  | Move [Text] [Text]            -- ^ to a free name, in a folder that's there
  | MoveOnto [Text] [Text]        -- ^ onto a name that's taken: refused
  | AskMissing [Text]             -- ^ of a path nothing is at: not_found
  deriving (Show, Eq)


-- | The model after a command; Nothing if the command isn't one to make of it.
--
-- With folders of their own (the Bool), a folder is made, stays when it's
-- emptied, and must be there before anything goes in it. Without (S3: a
-- folder is only the files under a prefix), a file can be written anywhere,
-- and a folder is there for as long as a file is under it.
apply :: Bool -> Command -> Model -> Maybe Model
apply folders command m = settled <$> case command of
  Write p pieces | parentThere p, not (folder p) -> Just (Map.insert p (Just (mconcat pieces)) m)
  NewFolder p    | folders, parentThere p, free p -> Just (Map.insert p Nothing m)
  Delete p       | there p                       -> Just (Map.filterWithKey (\k _ -> not (p `isPrefixOf` k)) m)
  Rename p name  | there p, free (init p <> [name]) -> Just (moved p (init p <> [name]))
  Move p to      | there p, parentThere to, free to, not (p `isPrefixOf` to) -> Just (moved p to)
  MoveOnto p to  | there p, there to, p /= to, not (p `isPrefixOf` to), not (to `isPrefixOf` p) -> Just m
  AskMissing p   | not (null p), free p          -> Just m
  _                                              -> Nothing
  where
    there p        = Map.member p m
    free p         = not (null p) && not (there p)
    folder p       = Map.lookup p m == Just Nothing
    file p         = maybe False isJust (Map.lookup p m)
    parentThere p
      | null p     = False
      | folders    = null (init p) || folder (init p)
      | otherwise  = not (any file (inits (init p)))
    moved from to  = Map.mapKeys (\k -> if from `isPrefixOf` k then to <> drop (length from) k else k) m
    -- Without folders of their own, the folders are those the files are in.
    settled after
      | folders    = after
      | otherwise  = let files = Map.filter isJust after
                     in files <> Map.fromList [ (dir, Nothing) | p <- Map.keys files, dir <- drop 1 (inits (init p)) ]


-- | A run of commands, each one to make of the model as the ones before left it.
commands :: Bool -> Gen [Command]
commands folders = sized \n -> go (max 4 n `div` 2) Map.empty
  where
    go 0 _ = pure []
    go n m = do
      command <- oneof (candidates m) `suchThat` (isJust . (\c -> apply folders c m))
      (command :) <$> go (n - 1 :: Int) (maybe m id (apply folders command m))

    -- Few names, so that they meet: the same one written twice, moved onto, made again after it's gone.
    name     = elements ["a", "b", "c.txt", "d e", "é", "f.tar.gz"]
    -- (No piece is empty: on the wire an empty piece is the file's end. A file can be, with no pieces.)
    contents = listOf (BS.pack <$> listOf1 (choose (0, 255)))
    candidates m =
      let dirs     = [] : [ p | (p, Nothing) <- Map.toList m ]
          -- (Where there are no folders to make, a file makes the ones it's in.)
          anywhere = (\dir below n -> dir <> below <> [n]) <$> elements dirs <*> (if folders then pure [] else resize 2 (listOf name)) <*> name
          existing = elements (Map.keys m)
      in [ Write <$> anywhere <*> contents
         , Write <$> anywhere <*> contents
         , NewFolder <$> anywhere
         , AskMissing <$> anywhere
         ] <> concat [ [ Delete <$> existing
                       , Rename <$> existing <*> name
                       , Move <$> existing <*> anywhere
                       , MoveOnto <$> existing <*> existing
                       ] | not (Map.null m) ]


-- | A run with something left out, where what's left is still a run.
shorter :: Bool -> [Command] -> [[Command]]
shorter folders = filter valid . shrinkList (const [])
  where valid = isJust . foldl (\m c -> m >>= apply folders c) (Just Map.empty)


------------------------------------------------------------
-- The property

-- | The contract, of storages that start empty: `fresh` gives each run its own.
--
-- The Bool is whether they have folders of their own (a plugin's
-- `supports.folders`): see `apply`.
holds :: Bool -> (forall a. (Subject -> IO a) -> IO a) -> Property
holds folders fresh = forAllShrink (commands folders) (shorter folders) \run' -> monadicIO do
  problem <- run (fresh \subject -> go subject Map.empty run')
  monitor (counterexample (maybe "" T.unpack problem))
  assert (isNothing problem)
  where
    go _ _ [] = pure Nothing
    go subject m (command : rest) = do
      let after = maybe m id (apply folders command m)
      said <- carryOut subject command
      seen <- walk subject
      case (said, seen) of
        (Just problem, _) -> pure (Just (T.pack (show command) <> ": " <> problem))
        (_, Left problem) -> pure (Just ("after " <> T.pack (show command) <> ", looking at what's there: " <> problem))
        (_, Right tree) | tree /= after ->
          pure (Just ("after " <> T.pack (show command) <> " the storage has\n  " <> T.pack (show tree) <> "\nwhere it should have\n  " <> T.pack (show after)))
        _ -> go subject after rest


-- | Do what a command says; Just what went wrong, if it didn't go as it must.
carryOut :: Subject -> Command -> IO (Maybe Text)
carryOut s = \case
  Write p pieces -> must (s.write (path p) pieces)
  NewFolder p    -> must (s.newFolder (path p))
  Delete p       -> must (s.delete (path p))
  Rename p name  -> must (s.rename (path p) name)
  Move p to      -> must (s.move (path p) (path to))
  MoveOnto p to  -> s.move (path p) (path to) <&> either (const Nothing) (const (Just "it was done, onto what was there: it must be refused"))
  AskMissing p   -> do
    asked <- s.isFolder (path p)
    read' <- s.read (path p)
    pure case (asked, () <$ read') of
      (Left "not_found", Left "not_found") -> Nothing
      other -> Just ("nothing is there, so asking about it and reading it must both be not_found; they were " <> T.pack (show other))
  where
    must act = either (Just . ("it was refused: " <>)) (const Nothing) <$> act
    (<&>) = flip fmap


-- | Everything in a storage, found by listing from the root down and reading every file.
walk :: Subject -> IO (Either Text Model)
walk s = fmap Map.fromList <$> below []
  where
    below dir = s.list (path dir) >>= \case
      Left e        -> pure (Left ("listing " <> path dir <> ": " <> e))
      Right entries -> fmap concat . sequence <$> traverse entry entries
    entry (p, True)  = fmap ((segments p, Nothing) :) <$> below (segments p)
    entry (p, False) = s.read p >>= \case
      Left e      -> pure (Left ("reading " <> p <> ": " <> e))
      Right bytes -> pure (Right [(segments p, Just bytes)])
    segments = filter (not . T.null) . T.splitOn "/"


path :: [Text] -> Text
path = ("/" <>) . T.intercalate "/"
