{-# LANGUAGE NamedFieldPuns #-}
-- | The state as a file, and a file taken in: the rooms (what each grants,
-- who's in it, its desktop) and, when asked for, everyone's own desktop. One
-- room, or all there is. A workspace by itself is the browser's doing
-- (js/src/sync/transfer.ts): it's part of a desktop the browser has.
--
-- What's taken in is added, never put over what's there: a room whose name
-- is taken comes in under another. And what a file names that isn't here is
-- left out: members who aren't users here, grants in storage that isn't
-- here, the desktops of people who aren't here. The answer says what was
-- kept and what was left out, and is the same whether asked to do it
-- (`apply`) or only to say what it would do.
module NoodleOS.Server.Transfer
  ( adminExportState
  , adminImportState
    -- * What a file comes to here (tested by itself: Test.Invariants)
  , RoomIn(..)
  , Taken(..)
  , takeIn
  ) where

import NoodleOS.Prelude
import Control.Monad.Reader (ask)
import Data.Aeson (Value(..), object, parseJSON, (.=), (.:), (.:?), withObject)
import Data.Aeson.Types (Parser, parseEither, parseMaybe)
import NoodleOS.Access (Grant(..), User(..))
import NoodleOS.Auth.Types (AuthId, authIdFromKey, authIdKey)
import NoodleOS.Error (NoodleOSError(..))
import NoodleOS.Monad (NoodleOS)
import NoodleOS.Room (roomNameAtMost, roomName, saveRoom)
import NoodleOS.Room qualified as Room
import NoodleOS.Room.Types (Room(..))
import NoodleOS.Server.Handler (ConfirmLogin)
import NoodleOS.Server.Util (badRequest)
import NoodleOS.Server.WorkspaceDoc (mergeStored)
import NoodleOS.Session (requireAdmin)
import NoodleOS.Target.Types (TargetId)
import NoodleOS.Types (Env(..), SessionId)
import NoodleOS.Workspace qualified as Workspace
import Servant (err404, errBody)


-- | The format's version: what a file says it is, under "noodleos".
format :: Int
format = 1


-- | One room (`room`), or everything: every room and, if `personal`, everyone's own desktop.
adminExportState :: Maybe Text -> Maybe Bool -> SessionId -> ConfirmLogin -> NoodleOS Value
adminExportState mRoom personal sessionId _ = do
  requireAdmin sessionId
  env   <- ask
  rooms <- readTVarIO env.rooms
  users <- readTVarIO env.users
  docs  <- readTVarIO env.workspaceStates
  let document aid = snd <$> map_lookup aid docs
      who aid = object [ "id" .= authIdKey aid, "name" .= maybe "" (.name) (map_lookup aid users) ]
      room (name, r) = object
        [ "name" .= name, "grants" .= r.grants, "members" .= map who (set_toList r.members)
        , "document" .= document (Workspace.roomDocument name) ]
      desktops = [ object [ "user" .= who aid, "document" .= doc ] | aid <- map_keys users, Just doc <- [document aid] ]
  case mRoom of
    Just name -> do
      r <- maybe (throwIO (HTTPError err404 { errBody = "There's no such room" })) pure (map_lookup name rooms)
      pure (object [ "noodleos" .= format, "level" .= ("room" :: Text), "rooms" .= [room (name, r)] ])
    Nothing -> pure $ object
      [ "noodleos" .= format, "level" .= ("project" :: Text), "rooms" .= map room (map_toList rooms)
      , "desktops" .= (if personal == Just True then desktops else []) ]


-- | A room as a file has it.
data RoomIn = RoomIn
  { name     :: Text
  , grants   :: [Maybe Grant]     -- ^ Nothing: one that can't be read here (storage of another kind, a right this version doesn't have)
  , members  :: [(Text, Text)]    -- ^ each one's id, and their name where they came from
  , document :: Maybe Value
  }


-- | What a file comes to here.
data Taken = Taken
  { rooms    :: [(RoomIn, Text, [Grant], [AuthId])]   -- ^ a room and what's kept of it: the name it gets, its grants in storage that's here, its members who are here
  , report   :: [Value]                      -- ^ a room each: what's kept and what's left out
  , desktops :: [(AuthId, Value)]            -- ^ the desktops of those who are here
  , unknown  :: [Text]                       -- ^ whose desktops are left out: they're not here
  }


-- | Go through a file: `isUser` and `isTarget` say what's here, `taken` the room names there are.
takeIn :: (AuthId -> Bool) -> (TargetId -> Bool) -> Set Text -> [RoomIn] -> [((Text, Text), Value)] -> Taken
takeIn isUser isTarget taken roomsIn desktopsIn = Taken
  { rooms    = [ (r, as, kept r, here r) | (r, as) <- named ]
  , report   = [ object [ "name" .= r.name, "as" .= as
                        , "members" .= length (here r), "membersLeftOut" .= [ n | (k, n) <- r.members, not (known k) ]
                        , "grants" .= length (kept r), "grantsLeftOut" .= (length r.grants - length (kept r)) ]
               | (r, as) <- named ]
  , desktops = [ (aid, doc) | ((k, _), doc) <- desktopsIn, Just aid <- [authIdFromKey k], isUser aid ]
  , unknown  = [ n | ((k, n), _) <- desktopsIn, not (known k) ]
  }
  where
    known k = maybe False isUser (authIdFromKey k)
    kept r  = [ g | Just g <- r.grants, isTarget g.target ]
    here r  = [ aid | (k, _) <- r.members, Just aid <- [authIdFromKey k], isUser aid ]
    named   = snd (foldl' name1 (taken, []) roomsIn)
    name1 (used, done) r =
      -- (A name that's taken, here or by a room before it in the file: the next one free. A long
      -- name gives way to the number after it: a name has only so much room, and there's always one free.)
      let numbered n = let mark = " (" <> txt_show n <> ")" in txt_stripEnd (txt_take (roomNameAtMost - txt_length mark) r.name) <> mark
          as = fromMaybe r.name (find (not . (`set_member` used)) (r.name : map numbered [2 :: Int ..]))
      in (set_insert as used, done <> [(r, as)])


-- | Take a file in, or (without `apply`) say what taking it in would do.
adminImportState :: Maybe Bool -> SessionId -> ConfirmLogin -> Value -> NoodleOS Value
adminImportState apply sessionId _ body = do
  requireAdmin sessionId
  (roomsIn, desktopsIn) <- either (const (badRequest "This isn't a noodleOS state file")) pure (parseEither file body)
  env     <- ask
  users   <- readTVarIO env.users
  targets <- readTVarIO env.targets
  rooms   <- readTVarIO env.rooms
  let t = takeIn (`map_member` users) (`elem` map fst targets) (set_fromList (map_keys rooms)) roomsIn desktopsIn
  when (apply == Just True) do
    for_ t.rooms \(r, as, grants, members) -> do
      saveRoom as grants
      for_ members (Room.add as)
      for_ r.document \doc -> Workspace.change sessionId (Workspace.roomDocument as) (const doc)
    -- (Someone's own desktop isn't put over what they have: it's merged into it.)
    for_ t.desktops \(aid, doc) -> Workspace.change sessionId aid (`mergeStored` doc)
  pure $ object
    [ "applied" .= (apply == Just True), "rooms" .= t.report
    , "desktops" .= length t.desktops, "desktopsLeftOut" .= t.unknown ]
  where
    file = withObject "state" \o -> do
      version <- o .: "noodleos"
      when (version /= format) (fail "another version")
      rooms    <- fromMaybe [] <$> o .:? "rooms"
      desktops <- fromMaybe [] <$> o .:? "desktops"
      (,) <$> traverse room rooms <*> traverse desktop desktops
    room = withObject "room" \o -> do
      name     <- o .: "name" >>= maybe (fail "a room's name") pure . roomName
      grants   <- fromMaybe [] <$> o .:? "grants"
      members  <- fromMaybe [] <$> o .:? "members" >>= traverse who
      document <- o .:? "document"
      pure RoomIn { name, grants = map (parseMaybe parseJSON) grants, members, document }
    desktop = withObject "desktop" \o -> (,) <$> (o .: "user" >>= who) <*> o .: "document"
    who :: Value -> Parser (Text, Text)
    who = withObject "user" \o -> (,) <$> o .: "id" <*> (fromMaybe "" <$> o .:? "name")
