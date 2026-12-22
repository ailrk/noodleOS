{-# LANGUAGE LambdaCase #-}
{-# LANGUAGE NamedFieldPuns #-}
{-# LANGUAGE CPP #-}
module NoodleOS.Server.Login where

import NoodleOS.Prelude
import Data.Time (UTCTime (..))
import Data.UUID qualified as UUID
import NoodleOS.ActiveUser (ActiveUser(..))
import NoodleOS.ActiveUser qualified as ActiveUser
import NoodleOS.Auth.Plugin (AuthManifest(..), AuthPlugin, Flow(..))
import NoodleOS.Auth.Plugin qualified as Auth.Plugin
import NoodleOS.Auth.Simple qualified as Auth.Simple
import NoodleOS.Auth.Types (Auth(..), AuthId(..), Vouched(..))
import NoodleOS.Server.Cookie qualified as Cookies
import NoodleOS.Error ( NoodleOSError(..) )
import NoodleOS.Server.Handler (ConfirmLogin, ConfirmRateLimitLogin(..), RequestScheme(..))
import NoodleOS.Monad
import NoodleOS.Session (SessionId(..), Session(..), withSession, modifySession, firstTargetId, getSession)
import NoodleOS.Template (runTemplate, TemplateContext(..), makeTemplateContext)
import NoodleOS.Template.Login qualified as Template.Login
import NoodleOS.Types (LoginForm(..), SetupForm(..))
import NoodleOS.Access (User(..))
import NoodleOS.Users qualified as Users
import NoodleOS.Setup qualified as Setup
import Log (logInfo_, logAttention_)
import Lucid hiding (for_)
import Network.HTTP.Types.Header (hLocation)
import Network.URI.Encode qualified as URI.Encode
import NoodleOS.Sidecar.Client (Plugin(..), PluginConfig(..))
import NoodleOS.Types (Env(..))
import Control.Monad.Reader (ask)
import Prelude hiding (init, readFile)
import Servant (Header , Headers , NoContent (..) , addHeader , err301 , err303    , errHeaders , noHeader, FromHttpApiData (..)  )
import Web.Cookie (SetCookie (..), defaultSetCookie, sameSiteStrict)


-- | Return the login page
loginPage :: SessionId -> Maybe Text -> Maybe Text -> NoodleOS (Html ())
loginPage sessionId cookie Nothing = do
  targetId <- firstTargetId sessionId
  ctx@TemplateContext { noLogin } <- makeTemplateContext sessionId targetId
  if noLogin
     then go
     else do
       case fmap txt_encode cookie >>= parseHeader' >>= Cookies.fromCookies of
         Just authId' -> do
           authId <- withSession sessionId (pure . (.authId))
           if authId == Just authId'
              then go
              else pure $ runTemplate ctx (Template.Login.login Nothing)
         Nothing -> pure $ runTemplate ctx (Template.Login.login Nothing)
  where
    go = throwIO do HTTPError (err301 { errHeaders = [(hLocation, "/")] })
    parseHeader' x = either (const Nothing) Just (parseHeader x)

-- (Back from a sign-in elsewhere that let nobody in: the page says why.)
loginPage sessionId _ (Just problem) = do
  targetId <- firstTargetId sessionId
  ctx <- makeTemplateContext sessionId targetId
  pure $ runTemplate ctx (Template.Login.login (Just (txt_take 300 problem)))


-- | The login form: a name and a password.
loginAuthSimple :: SessionId -> ConfirmRateLimitLogin -> RequestScheme -> LoginForm
                -> NoodleOS (Headers '[ Header "Set-Cookie" SetCookie
                                     , Header "HX-Redirect" Text
                                     ] (Html ()))
loginAuthSimple sessionId _ scheme form@(LoginForm username _) =  do
  targetId <- firstTargetId sessionId
  ctx <- makeTemplateContext sessionId targetId
  let failed why = noHeader . noHeader <$> pure (runTemplate ctx (Template.Login.loginFailed why))
  Auth.Simple.authenticateSession sessionId form >>= \case
    Right session | Just authId <- session.authId -> do
      let setCookie = authIdCookie scheme session.expireDate authId
      logInfo_ [i|[2445sz] User #{username} logged in|]
      addHeader setCookie . addHeader "/" <$> pure mempty
    Right _  -> failed Nothing
    -- Wrong (Nothing: the usual message), or it couldn't be checked, and why.
    Left why -> failed why


-- | The setup page's form: make the first admin (or one more, when
-- recovering), and log them in if they have a password. An admin who signs
-- in through OIDC is sent to the login page to do that.
setup :: SessionId -> ConfirmRateLimitLogin -> RequestScheme -> SetupForm
      -> NoodleOS (Headers '[ Header "Set-Cookie" SetCookie, Header "HX-Redirect" Text ] (Html ()))
setup sessionId confirm scheme form = do
  targetId <- firstTargetId sessionId
  ctx      <- makeTemplateContext sessionId targetId
  let refused why = noHeader . noHeader <$> pure (runTemplate ctx (Template.Login.loginFailed (Just (txt_pack why))))
      name = txt_strip form.name
  -- An email makes an admin who signs in through OIDC; else a password one.
  password <- if isJust form.email then pure Nothing else traverse Users.hashPassword form.password
  made <- Setup.setUp form.secret User
    { name, email = txt_toLower . txt_strip <$> form.email, provider = Nothing, password, admin = True, isRoot = True, grants = [] }
  case (made, form.password) of
    (Left why, _) -> refused why
    (Right _, Just p) | isNothing form.email -> do
      logInfo_ [i|[st7up1] Admin #{name} made with the setup secret|]
      loginAuthSimple sessionId confirm scheme (LoginForm name p)
    (Right _, _) -> do
      logInfo_ [i|[st7up1] Admin #{name} made with the setup secret|]
      noHeader . addHeader "/login" <$> pure mempty


-- | Sign in elsewhere: the browser is sent where the auth plugin of this
-- name says (an OpenID Connect provider's sign-in page). What the plugin
-- wants back when the browser returns is kept with the session meanwhile.
loginThrough :: SessionId -> ConfirmRateLimitLogin -> Text -> NoodleOS NoContent
loginThrough sessionId _ name = do
  plugin <- redirecting name >>= maybe (backToLogin "There's no such way to sign in") pure
  (url, keep) <- liftIO (Auth.Plugin.begin plugin) >>= either backToLogin pure
  modifySession sessionId \s -> pure s { signingIn = Just (name, keep) }
  throwIO (HTTPError err303 { errHeaders = [("Location", txt_encode url)] })


-- | The browser is back from signing in elsewhere, with what it was sent
-- back with. The plugin that sent it says who signed in (`finish`, with what
-- it had kept: only the browser the sign-in was started in has that); who
-- that is here, if anyone, is noodleOS's to say (Users.vouchedSignIn).
loginBack :: SessionId
          -> ConfirmRateLimitLogin
          -> RequestScheme
          -> Maybe Text
          -> Maybe Text
          -> Maybe Text
          -> Maybe Text
          -> Maybe Text
          -> Maybe Text
          -> NoodleOS NoContent
loginBack sessionId _ scheme code state problem description _ _ = do
  env     <- ask
  started <- withSession sessionId (pure . (.signingIn))
  -- (Once: what was kept for a sign-in is no good for another.)
  modifySession sessionId \s -> pure s { signingIn = Nothing }
  (name, keep) <- maybe (backToLogin "That sign-in wasn't started in this browser: try again") pure started
  plugin  <- redirecting name >>= maybe (backToLogin "There's no such way to sign in") pure
  let query = map_fromList [ (k, v) | (k, Just v) <- [ ("code" :: Text, code), ("state", state), ("error", problem), ("error_description", description) ] ]
  claims  <- liftIO (Auth.Plugin.finish plugin keep query) >>= either backToLogin pure
  users   <- readTVarIO env.users
  let vouched = Vouched { by = name, claims }
  authId  <- either (backToLogin . txt_pack) pure (Users.vouchedSignIn users vouched)
  now     <- liftIO time_now
  modifySession sessionId \s -> pure (s :: Session) { authId = Just authId }
  ActiveUser.add ActiveUser { authId, loginAt = now, sessions = [sessionId], auth = Elsewhere vouched }
  let who = fromMaybe "?" vouched.email
  logInfo_ [i|[2445sz] User #{who} signed in through #{name}|]
  session <- getSession sessionId >>= atomically
  throwIO (HTTPError err303 { errHeaders = [ ("Location", "/"), ("Set-Cookie", Cookies.renderSetCookie (authIdCookie scheme session.expireDate authId)) ] })


-- | The auth plugin of this name that signs people in elsewhere, if there is one.
redirecting :: Text -> NoodleOS (Maybe AuthPlugin)
redirecting name = do
  env <- ask
  pure (find (\p -> p.config.typeName == name && p.manifest.flow == Redirect) env.authPlugins)


-- | Nobody was signed in: back to the login page, which says why.
backToLogin :: Text -> NoodleOS a
backToLogin why = do
  logAttention_ [i|[s9vf9d] A sign-in elsewhere came to nothing: #{why}|]
  throwIO (HTTPError err303 { errHeaders = [ ("Location", "/login?error=" <> URI.Encode.encodeTextToBS why) ] })


logout :: SessionId -> ConfirmLogin -> RequestScheme -> NoodleOS (Headers '[ Header "Set-Cookie" SetCookie
                                                         , Header "HX-Redirect" Text
                                                         ] NoContent)
logout sessionId _ scheme = do
  session <- getSession sessionId >>= atomically
  let mSetCookie = authIdCookie scheme session.expireDate <$> session.authId

  case (,) <$> mSetCookie  <*> session.authId of
    Just (setCookie, authId) -> do
      modifySession sessionId \s -> pure do
        s { authId = Nothing
          , signingIn = Nothing
          }
      ActiveUser.removeSession authId sessionId
      addHeader
        (setCookie
          { setCookieExpires = Just (UTCTime (time_fromGregorian 1970 1 1) 0) })
        . addHeader "/login"
        <$> pure NoContent
    Nothing -> noHeader . noHeader <$> pure NoContent


-- | The `authId` cookie, used both to log in and (with a past expiry) to log out.
-- `Secure` only over HTTPS: browsers refuse a Secure cookie set over plain http
-- (except on localhost), so on http://<lan-ip> the login would never stick.
authIdCookie :: RequestScheme -> UTCTime -> AuthId -> SetCookie
authIdCookie scheme expires (AuthId authId) = defaultSetCookie
  { setCookieName     = "authId"
  , setCookieValue    = UUID.toASCIIBytes authId
  , setCookieExpires  = Just expires
#ifdef DEBUG
  , setCookieHttpOnly = False
#else
  , setCookieHttpOnly = True
#endif
  , setCookiePath     = Just "/"
  , setCookieSecure   = scheme == Https
  , setCookieSameSite = Just sameSiteStrict
  }
