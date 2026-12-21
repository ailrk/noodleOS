-- | OneNote as a tree of files, through Microsoft Graph. Notebooks are the
-- folders at the top; in a notebook are its sections and section groups,
-- folders too; in a section are its pages, each a file of HTML:
--
-- > /Work/Meetings/Monday.html      notebook / section / page
-- > /Work/2026/Plans/Budget.html    notebook / section group / section / page
--
-- OneNote knows all of these by id, and pages of one section may share a
-- title, so a listing names its entries the way a file system would: a "/"
-- in a name becomes "∕", a page with no title is "Untitled", and of entries
-- with one name the oldest keeps it and the others get a part of their id.
module NoodleOS.OneNote.Notes
  ( Node(..)
  , Entry(..)
  , isFolder
  , children
  , pageHtml
  , newPage
  , retitle
  , deletePage
  , copyPage
  , newNotebook
  , newSection
  , pageTitle
  ) where

import Control.Concurrent (threadDelay)
import Data.Aeson (FromJSON(..), object, toJSON, withObject, (.:), (.:?), (.=))
import Data.ByteString (ByteString)
import Data.ByteString.Char8 qualified as BC
import Data.ByteString.Lazy qualified as LBS
import Data.List (sortOn)
import Data.Map.Strict qualified as Map
import Data.Maybe (fromMaybe)
import Data.Text (Text)
import Data.Text qualified as T
import Data.Text.Encoding qualified as TE
import Data.Time.Clock (UTCTime)
import Network.HTTP.Client (responseHeaders)
import Network.HTTP.Types (urlEncode)
import NoodleOS.OAuth.Http
import NoodleOS.Sidecar.Plugin (failWith)
import Prelude hiding (id)


-- | What a path leads to, by OneNote's id for it.
data Node = Root | Notebook Text | Group Text | Section Text | Page Text
  deriving (Show, Eq, Ord)

data Entry = Entry
  { name     :: Text            -- ^ its name in the listing
  , node     :: Node
  , modified :: Maybe UTCTime
  , created  :: Maybe UTCTime
  } deriving (Show, Eq)


isFolder :: Node -> Bool
isFolder = \case
  Page _ -> False
  _      -> True


-- | A notebook, section group, section or page, as Graph lists it.
data Item = Item { id :: Text, name :: Text, modified :: Maybe UTCTime, created :: Maybe UTCTime }

instance FromJSON Item where
  parseJSON = withObject "item" \o -> do
    id       <- o .: "id"
    name     <- o .:? "displayName" >>= maybe (fromMaybe "" <$> o .:? "title") pure
    modified <- o .:? "lastModifiedDateTime"
    created  <- o .:? "createdDateTime"
    pure Item { id, name, modified, created }

data Listed = Listed [Item] (Maybe Text)

instance FromJSON Listed where
  parseJSON = withObject "list" \o -> Listed <$> (fromMaybe [] <$> o .:? "value") <*> o .:? "@odata.nextLink"


------------------------------------------------------------
-- Reading

-- | What's directly in a folder.
children :: Api -> Node -> IO [Entry]
children api = \case
  Root       -> entries <$> every Notebook "displayName" "/me/onenote/notebooks"
  Notebook i -> within ("/me/onenote/notebooks/" <> part i)
  Group i    -> within ("/me/onenote/sectionGroups/" <> part i)
  Section i  -> entries <$> every Page "title" ("/me/onenote/sections/" <> part i <> "/pages")
  Page _     -> failWith "not_found" "not a folder"
  where
    within at = entries <$> ((<>) <$> every Group "displayName" (at <> "/sectionGroups") <*> every Section "displayName" (at <> "/sections"))

    -- Every page of a list (Graph gives the address of the next). What a
    -- thing is called is a page's `title`, anything else's `displayName`:
    -- Graph refuses to be asked for the one a thing doesn't have.
    every :: (Text -> Node) -> ByteString -> String -> IO [(Node, Item)]
    every kind called at = go at [ ("$select", Just ("id," <> called <> ",createdDateTime,lastModifiedDateTime")), ("$top", Just "100") ]
      where
        go address query = do
          Listed items more <- callJSON api "GET" address query NoBody
          let here = [ (kind item.id, item) | item <- items ]
          maybe (pure here) (\next -> (here <>) <$> go (T.unpack next) []) more


-- | A folder's entries, each with a name of its own.
entries :: [(Node, Item)] -> [Entry]
entries items = concatMap apart (Map.elems byName)
  where
    byName = Map.fromListWith (flip (<>)) [ (e.name, [(item.id, e)]) | (node, item) <- items, let e = entryOf node item ]
    apart sharing = case sortOn (\(id, e) -> (e.created, id)) sharing of
      (first : rest) -> snd first : [ Entry { name = marked id e, node = e.node, modified = e.modified, created = e.created } | (id, e) <- rest ]
      []             -> []
    marked id e = let mark = " (~" <> T.takeEnd 8 (T.filter (/= '!') id) <> ")"
                  in if isFolder e.node then e.name <> mark else T.dropEnd 5 e.name <> mark <> ".html"


entryOf :: Node -> Item -> Entry
entryOf node item = Entry { name, node, modified = item.modified, created = item.created }
  where
    plain = T.replace "/" "∕" (T.filter (/= '\0') (T.strip item.name))
    name = case node of
      Page _ -> (if T.null plain then "Untitled" else plain) <> ".html"
      _      -> if plain `elem` ["", ".", ".."] then plain <> "_" else plain


-- | The title of the page a file's name is for; Nothing if it isn't a
-- page's name (pages are ".html").
pageTitle :: Text -> Maybe Text
pageTitle name = case T.stripSuffix ".html" name of
  Just stem | not (T.null (T.strip stem)) -> Just (T.replace "∕" "/" stem)
  _ -> Nothing


-- | A page, as HTML.
pageHtml :: Api -> Text -> IO LBS.ByteString
pageHtml api page = call api "GET" ("/me/onenote/pages/" <> part page <> "/content") [] NoBody


------------------------------------------------------------
-- Changing

-- | A new page in a section, from HTML; its id. OneNote takes its title from
-- the HTML's own <title>, so it's set after to the one wanted.
newPage :: Api -> Text -> Text -> ByteString -> IO Text
newPage api section title html = do
  item <- callJSON api "POST" ("/me/onenote/sections/" <> part section <> "/pages") [] (RawBody "text/html" html) :: IO Item
  item.id <$ if item.name == title then pure () else retitle api item.id title


retitle :: Api -> Text -> Text -> IO ()
retitle api page title = () <$ call api "PATCH" ("/me/onenote/pages/" <> part page <> "/content") []
  (JsonBody (toJSON [ object [ "target" .= ("title" :: Text), "action" .= ("replace" :: Text), "content" .= title ] ]))


deletePage :: Api -> Text -> IO ()
deletePage api page = () <$ call api "DELETE" ("/me/onenote/pages/" <> part page) [] NoBody


-- | Copy a page to another section; the copy's id. OneNote copies in its own
-- time and says where to ask how it's going: asked until it's done.
copyPage :: Api -> Text -> Text -> IO Text
copyPage api page section = do
  asking <- callStream api "POST" ("/me/onenote/pages/" <> part page <> "/copyToSection") [] (JsonBody (object [ "id" .= section ])) [] \resp ->
    maybe (failWith "internal" "OneNote didn't say where to ask about the copy") (pure . BC.unpack) (lookup "Operation-Location" (responseHeaders resp))
  wait asking (50 :: Int)
  where
    wait asking left = do
      Operation status copy <- callJSON api "GET" asking [] NoBody
      case T.toLower status of
        "completed" -> maybe (failWith "internal" "OneNote copied the page but won't say where to") (pure . T.takeWhileEnd (/= '/')) copy
        "failed"    -> failWith "internal" "OneNote couldn't copy the page"
        _ | left == 0 -> failWith "unavailable" "OneNote is still copying the page: look again in a while"
          | otherwise -> threadDelay 1000000 >> wait asking (left - 1)

data Operation = Operation Text (Maybe Text)

instance FromJSON Operation where
  parseJSON = withObject "operation" \o -> Operation <$> o .: "status" <*> o .:? "resourceLocation"


newNotebook :: Api -> Text -> IO ()
newNotebook api name = made <$> callJSON api "POST" "/me/onenote/notebooks" [] (JsonBody (object [ "displayName" .= name ]))

-- | A new section, in a notebook or a section group.
newSection :: Api -> Node -> Text -> IO ()
newSection api parent name = case parent of
  Notebook i -> at ("/me/onenote/notebooks/" <> part i)
  Group i    -> at ("/me/onenote/sectionGroups/" <> part i)
  _          -> failWith "unsupported" "a section goes in a notebook or a section group"
  where at folder = made <$> callJSON api "POST" (folder <> "/sections") [] (JsonBody (object [ "displayName" .= name ]))

made :: Item -> ()
made _ = ()


-- | An id as one part of an address.
part :: Text -> String
part = BC.unpack . urlEncode False . TE.encodeUtf8
