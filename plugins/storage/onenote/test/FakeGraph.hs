-- | Enough of Microsoft to test against: a sign-in whose refresh tokens are
-- replaced as they're used, and Graph's OneNote: notebooks, section groups,
-- sections and pages in memory, listed two at a time, with pages copied in
-- their own time.
module FakeGraph
  ( Fake(..)
  , Thing(..)
  , newFake
  , app
  , pagesIn
  ) where

import Control.Concurrent.STM
import Data.Aeson (Value, object, (.=))
import Data.Aeson qualified as Aeson
import Data.Aeson.Types (parseMaybe, withObject, (.:))
import Data.ByteString (ByteString)
import Data.ByteString qualified as BS
import Data.ByteString.Char8 qualified as BC
import Data.ByteString.Lazy qualified as LBS
import Data.Map.Strict (Map)
import Data.Map.Strict qualified as Map
import Data.Maybe (fromMaybe)
import Data.Text (Text)
import Data.Text qualified as T
import Data.Text.Encoding qualified as TE
import Network.HTTP.Types
import Network.Wai


-- | A notebook, section group, section or page: what it's in, what it's called.
data Thing = Thing { kind :: Text, parent :: Text, name :: Text, html :: ByteString, made :: Int }

data Fake = Fake
  { things   :: TVar (Map Text Thing)     -- ^ by id
  , made     :: TVar Int                  -- ^ how many were ever made: the next one's age, and id
  , refresh  :: TVar Int                  -- ^ the refresh token that's good now is "r<n>"
  , copying  :: TVar (Map Text (Int, Text))   -- ^ copies under way: times asked, and the copy's id
  , port     :: TVar Int
  }


-- | Work (Meetings: Monday, Monday again, an untitled page; the group 2026 with Plans: Budget) and Home (empty).
newFake :: IO Fake
newFake = Fake
  <$> newTVarIO (Map.fromList
        [ ("nb-work", Thing "notebooks" "" "Work" "" 1), ("nb-home", Thing "notebooks" "" "Home" "" 2), ("nb-misc", Thing "notebooks" "" "Misc" "" 3)
        , ("sec-meet", Thing "sections" "nb-work" "Meetings" "" 4), ("grp-2026", Thing "sectionGroups" "nb-work" "2026" "" 5)
        , ("sec-plans", Thing "sections" "grp-2026" "Plans" "" 6)
        , ("1-p1!aaaa1111", Thing "pages" "sec-meet" "Monday" "<html><head><title>Monday</title></head><body><p>0123456789</p></body></html>" 7)
        , ("1-p2!bbbb2222", Thing "pages" "sec-meet" "Monday" "<html><body>second</body></html>" 8)
        , ("1-p3!cccc3333", Thing "pages" "sec-meet" "" "<html><body>untitled</body></html>" 9)
        , ("1-p4!dddd4444", Thing "pages" "sec-plans" "Budget / Q1" "<html><body>budget</body></html>" 10)
        ])
  <*> newTVarIO 10 <*> newTVarIO 1 <*> newTVarIO Map.empty <*> newTVarIO 0


-- | The titles of a section's pages, oldest first.
pagesIn :: Fake -> Text -> IO [Text]
pagesIn f section = do
  all' <- readTVarIO f.things
  pure [ t.name | t <- Map.elems (Map.fromList [ (t.made, t) | t <- Map.elems all', t.kind == "pages", t.parent == section ]) ]


app :: Fake -> Application
app f req respond = do
  body <- LBS.toStrict <$> strictRequestBody req
  port <- readTVarIO f.port
  let here       = "http://127.0.0.1:" <> T.pack (show port)
      form       = parseQuery body
      sent k     = lookup k form >>= id
      q k        = lookup k (queryString req) >>= id
      json s v   = respond (responseLBS s [(hContentType, "application/json")] (Aeson.encode (v :: Value)))
      refuse s m = json s (object [ "error" .= object [ "code" .= ("x" :: Text), "message" .= (m :: Text) ] ])
      authed     = lookup hAuthorization (requestHeaders req) == Just "Bearer tok"
      shown i t  = object [ "id" .= i, (if t.kind == "pages" then "title" else "displayName") .= t.name
                          , "createdDateTime" .= ("2026-01-" <> T.justifyRight 2 '0' (T.pack (show t.made)) <> "T00:00:00Z") ]
      wrongName kind = maybe False (BS.isInfixOf (if kind == ("pages" :: Text) then "displayName" else "title")) (q "$select")
      field k    = Aeson.decodeStrict body >>= parseMaybe (withObject "body" (.: k)) :: Maybe Text
      make kind parent name html = atomically do
        n <- stateTVar f.made (\n -> (n + 1, n + 1))
        let i = T.take 3 kind <> "-new" <> T.pack (show n)
        modifyTVar' f.things (Map.insert i (Thing kind parent name html n))
        pure (i, Thing kind parent name html n)
      -- What's in something, of a kind: two at a time.
      -- (Asked for a property the kind doesn't have, Graph refuses, and so does this.)
      list kind _ | wrongName kind = refuse status400 "Could not find a property named that on the type."
      list kind parent = do
        all' <- readTVarIO f.things
        let found = [ shown i t | (i, t) <- Map.toList all', t.kind == kind, t.parent == parent ]
            from  = maybe 0 (read . BC.unpack) (q "$skip") :: Int
            more  = from + 2 < length found
        json status200 $ object $ [ "value" .= take 2 (drop from found) ]
          <> [ "@odata.nextLink" .= (here <> TE.decodeUtf8 (rawPathInfo req) <> "?$skip=" <> T.pack (show (from + 2))) | more ]
  case (requestMethod req, pathInfo req) of
    -- A code, or the refresh token that's good now, for an access token and the next refresh token.
    ("POST", [_tenant, "oauth2", "v2.0", "token"]) -> do
      now <- readTVarIO f.refresh
      let good = case sent "grant_type" of
            Just "authorization_code" -> sent "code" == Just "c1" && sent "client_id" == Just "app" && sent "client_secret" == Just "hush"
            Just "refresh_token"      -> sent "refresh_token" == Just (BC.pack ("r" <> show now))
            _                         -> False
      if not good
        then json status400 (object [ "error" .= ("invalid_grant" :: Text), "error_description" .= ("The refresh token has expired." :: Text) ])
        else do
          next <- atomically (stateTVar f.refresh (\n -> (n + 1, n + 1)))
          json status200 (object [ "access_token" .= ("tok" :: Text), "expires_in" .= (3600 :: Int), "refresh_token" .= ("r" <> show next) ])
    _ | not authed -> refuse status401 "Access token is empty."

    ("GET", ["v1.0", "me", "onenote", "notebooks"]) -> list "notebooks" ""
    ("GET", ["v1.0", "me", "onenote", _, parent, kind]) | kind `elem` ["sections", "sectionGroups", "pages"] -> list kind parent
    ("GET", ["v1.0", "me", "onenote", "pages", page, "content"]) -> Map.lookup page <$> readTVarIO f.things >>= \case
      Just t  -> respond (responseLBS status200 [(hContentType, "text/html")] (LBS.fromStrict t.html))
      Nothing -> refuse status404 "The specified page doesn't exist."

    ("POST", ["v1.0", "me", "onenote", "notebooks"]) -> case field "displayName" of
      Just name -> make "notebooks" "" name "" >>= json status201 . uncurry shown
      Nothing   -> refuse status400 "no name"
    ("POST", ["v1.0", "me", "onenote", _, parent, "sections"]) -> case field "displayName" of
      Just name | T.any (== '?') name -> refuse status400 "The section name contains invalid characters."
                | otherwise          -> make "sections" parent name "" >>= json status201 . uncurry shown
      Nothing -> refuse status400 "no name"
    -- A page takes its title from its HTML's <title>, as OneNote does.
    ("POST", ["v1.0", "me", "onenote", "sections", section, "pages"]) -> do
      let title = TE.decodeUtf8 (fst (BS.breakSubstring "</title>" (BS.drop 7 (snd (BS.breakSubstring "<title>" body)))))
      make "pages" section title body >>= json status201 . uncurry shown

    ("PATCH", ["v1.0", "me", "onenote", "pages", page, "content"]) -> do
      let title = Aeson.decodeStrict body >>= \case
            [change] -> parseMaybe (withObject "change" \o -> (,) <$> o .: "target" <*> o .: "content") change
            _        -> Nothing
      case title :: Maybe (Text, Text) of
        Just ("title", new) -> do
          atomically (modifyTVar' f.things (Map.adjust (\t -> t { name = new }) page))
          respond (responseLBS status204 [] "")
        _ -> refuse status400 "only titles here"
    ("DELETE", ["v1.0", "me", "onenote", "pages", page]) -> do
      was <- atomically (stateTVar f.things (\m -> (Map.member page m, Map.delete page m)))
      if was then respond (responseLBS status204 [] "") else refuse status404 "The specified page doesn't exist."

    -- A copy is done the second time it's asked about.
    ("POST", ["v1.0", "me", "onenote", "pages", page, "copyToSection"]) -> Map.lookup page <$> readTVarIO f.things >>= \case
      Nothing -> refuse status404 "The specified page doesn't exist."
      Just t  -> do
        (i, _) <- make "pages" (fromMaybe "" (field "id")) t.name t.html
        atomically (modifyTVar' f.copying (Map.insert ("op-" <> i) (0, i)))
        respond (responseLBS status202 [("Operation-Location", TE.encodeUtf8 (here <> "/v1.0/me/onenote/operations/op-" <> i))] "")
    ("GET", ["v1.0", "me", "onenote", "operations", op]) -> do
      state <- atomically (stateTVar f.copying (\m -> (Map.lookup op m, Map.adjust (\(n, i) -> (n + 1, i)) op m)))
      case state of
        Just (0, _) -> json status200 (object [ "status" .= ("Running" :: Text) ])
        Just (_, i) -> json status200 (object [ "status" .= ("Completed" :: Text), "resourceLocation" .= (here <> "/v1.0/me/onenote/pages/" <> i) ])
        Nothing     -> refuse status404 "no such operation"

    _ -> refuse status404 "no such thing here"
