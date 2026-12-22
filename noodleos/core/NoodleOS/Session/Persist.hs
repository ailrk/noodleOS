{-# LANGUAGE LambdaCase #-}
{-# LANGUAGE TupleSections #-}
{-# LANGUAGE NamedFieldPuns #-}
-- | Sessions and active users in the state file (NoodleOS.Store), so a restart
-- doesn't log everyone out.
--
-- A session is kept under a hash of its id (Session.Types.sessionKey): the id
-- is the cookie, a secret, and the file never holds it. What's kept is what
-- a person would miss: who's logged in, where each target was, the layout,
-- theme and locale. Not kept: selections, copy and paste, a sign-in elsewhere
-- in progress, notifications, share link permits (a passcode is asked again).
--
-- An active user is kept as who and since when; of someone who signed in
-- elsewhere, what the auth plugin said of them (their claims). No token of
-- their provider's ever reaches noodleOS.
module NoodleOS.Session.Persist
  ( StoredSession(..)
  , snapshot
  , restore
  , StoredUser(..)
  , storedUser
  , userAuth
  ) where

import NoodleOS.Prelude
import Data.Aeson (FromJSON(..), ToJSON(..), Value, object, withObject, (.:), (.:?), (.=))
import Data.Aeson qualified as Aeson
import Data.ClientPath (AbsPath(..))
import Data.Map.Strict qualified as Map
import Data.Time.Clock.POSIX (posixSecondsToUTCTime, utcTimeToPOSIXSeconds)
import NoodleOS.Auth.Types (Auth(..), AuthId, Username(..), Vouched(..), authIdFromKey, authIdKey)
import NoodleOS.Display (DeviceType(..), Resolution(..))
import NoodleOS.Session.Types (Session(..), TargetSessionData(..), Layout(..))
import NoodleOS.Sort (SortFileBy)
import Servant (FromHttpApiData(..), ToHttpApiData(..))
import NoodleOS.Target.Types (TargetId, toText)


------------------------------------------------------------
-- Sessions

-- | What lasts of a session.
data StoredSession = StoredSession
  { authId           :: Maybe AuthId
  , deviceType       :: DeviceType
  , resolution       :: Maybe Resolution
  , expireDate       :: UTCTime
  , lastSeen         :: UTCTime
  , sidebarCollapsed :: Bool
  , layout           :: Layout
  , locale           :: Text            -- ^ as in URLs (Locale's ToHttpApiData)
  , userAgent        :: Maybe Text
  , clientAddress    :: Maybe Text
  , targets          :: [(TargetId, AbsPath, SortFileBy)]   -- ^ where each target was, how sorted
  }


-- | A session as it would be kept. Times are to the minute: a request that
-- only moves them on doesn't make the session worth writing again.
snapshot :: Session -> STM Value
snapshot s = do
  targets <- for (Map.toList s.targets) \(tid, td) ->
    (tid,,) <$> readTVar td.currentDir <*> readTVar td.sortedFileBy
  pure $ toJSON StoredSession
    { authId = s.authId, deviceType = s.deviceType, resolution = s.resolution
    , expireDate = minute s.expireDate, lastSeen = minute s.lastSeen
    , sidebarCollapsed = s.sidebarCollapsed, layout = s.layout
    , locale = toUrlPiece s.locale, userAgent = s.userAgent, clientAddress = s.clientAddress
    , targets }
  where minute t = posixSecondsToUTCTime (fromIntegral (floor (utcTimeToPOSIXSeconds t) `div` 60 * 60 :: Integer))


-- | A fresh session, made as the stored one was (for targets that still exist).
restore :: StoredSession -> Session -> STM Session
restore st s = do
  for_ st.targets \(tid, dir, sortBy) -> for_ (Map.lookup tid s.targets) \td -> do
    writeTVar td.currentDir dir
    writeTVar td.sortedFileBy sortBy
  -- Built whole: Session and StoredSession share field names.
  pure Session
    { sessionId = s.sessionId, sharedLinkPermit = s.sharedLinkPermit, targets = s.targets
    , copyState = s.copyState, signingIn = s.signingIn, notifications = s.notifications
    , pendingTasks = s.pendingTasks
    , authId = st.authId, deviceType = st.deviceType, resolution = st.resolution
    , expireDate = st.expireDate, lastSeen = st.lastSeen
    , sidebarCollapsed = st.sidebarCollapsed, layout = st.layout
    , locale = either (const s.locale) id (parseUrlPiece st.locale)
    , userAgent = st.userAgent, clientAddress = st.clientAddress }


instance ToJSON StoredSession where
  toJSON s = object
    [ "authId" .= fmap authIdKey s.authId
    , "device" .= deviceName s.deviceType
    , "resolution" .= fmap (\r -> [r.width, r.height]) s.resolution
    , "expires" .= s.expireDate, "lastSeen" .= s.lastSeen
    , "sidebarCollapsed" .= s.sidebarCollapsed
    , "layout" .= toUrlPiece s.layout
    , "locale" .= s.locale
    , "userAgent" .= s.userAgent, "address" .= s.clientAddress
    , "targets" .= [ object [ "id" .= toText tid, "dir" .= dir.unAbsPath, "sort" .= toUrlPiece sortBy ] | (tid, dir, sortBy) <- s.targets ]
    ]

instance FromJSON StoredSession where
  parseJSON = withObject "session" \o -> do
    authId           <- (>>= authIdFromKey) <$> o .:? "authId"
    deviceType       <- deviceFromName <$> o .: "device"
    resolution       <- fmap (\case { [w, h] -> Just Resolution { width = w, height = h }; _ -> Nothing }) <$> o .:? "resolution"
    expireDate       <- o .: "expires"
    lastSeen         <- o .: "lastSeen"
    sidebarCollapsed <- o .: "sidebarCollapsed"
    layout           <- o .: "layout" >>= either (fail . txt_unpack) pure . parseUrlPiece
    locale           <- o .: "locale"
    userAgent        <- o .:? "userAgent"
    clientAddress    <- o .:? "address"
    targets          <- o .: "targets" >>= traverse (withObject "target" \t -> do
                          tid    <- t .: "id" >>= either (fail . txt_unpack) pure . parseUrlPiece
                          dir    <- AbsPath <$> t .: "dir"
                          sortBy <- t .: "sort" >>= either (fail . txt_unpack) pure . parseUrlPiece
                          pure (tid, dir, sortBy))
    pure StoredSession { authId, deviceType, resolution = join resolution, expireDate, lastSeen
                       , sidebarCollapsed, layout, locale, userAgent, clientAddress, targets }


deviceName :: DeviceType -> Text
deviceName = \case
  DeviceMobile  -> "mobile"
  DeviceTablet  -> "tablet"
  DeviceBot     -> "bot"
  DeviceDesktop -> "desktop"
  DeviceUnknown -> "unknown"

deviceFromName :: Text -> DeviceType
deviceFromName = \case
  "mobile"  -> DeviceMobile
  "tablet"  -> DeviceTablet
  "bot"     -> DeviceBot
  "desktop" -> DeviceDesktop
  _         -> DeviceUnknown


------------------------------------------------------------
-- Active users

data StoredUser = StoredUser
  { loginAt :: UTCTime
  , auth    :: StoredAuth
  }

-- | Who: a username; or what an auth plugin said of someone who signed in
-- elsewhere (their claims), and which plugin.
data StoredAuth = StoredSimple Text | StoredVouched Vouched


storedUser :: UTCTime -> Auth -> StoredUser
storedUser loginAt = \case
  Simple (Username u) -> StoredUser { loginAt, auth = StoredSimple u }
  Elsewhere vouched   -> StoredUser { loginAt, auth = StoredVouched vouched }


userAuth :: StoredUser -> Auth
userAuth u = case u.auth of
  StoredSimple name     -> Simple (Username name)
  StoredVouched vouched -> Elsewhere vouched


instance ToJSON StoredUser where
  toJSON u = object $ ("loginAt" .= u.loginAt) : case u.auth of
    StoredSimple name -> [ "username" .= name ]
    -- (Under "oidc", as they always were: OpenID Connect claims are what they are.)
    StoredVouched v   -> [ "oidc" .= v.claims, "by" .= v.by ]

instance FromJSON StoredUser where
  parseJSON = withObject "user" \o -> do
    loginAt <- o .: "loginAt"
    name    <- o .:? "username"
    claims  <- o .:? "oidc"
    by      <- fromMaybe "" <$> o .:? "by"
    auth <- case (name, claims) of
      (Just n, _) -> pure (StoredSimple n)
      (_, Just c) -> pure (StoredVouched Vouched { by, claims = c })
      _           -> fail "neither a username nor claims"
    pure StoredUser { loginAt, auth }
