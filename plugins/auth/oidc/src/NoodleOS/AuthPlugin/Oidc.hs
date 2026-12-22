-- | Signing in through an OpenID Connect provider (Google, Microsoft,
-- Authelia, Keycloak, any that speaks it), for noodleOS: the browser is sent
-- to the provider, comes back with a code, and the code is traded for an ID
-- token that says who signed in.
--
-- noodleOS takes this plugin's word for who that is, so nothing leaves here
-- unchecked. An ID token counts only if
--
--   * the provider's own key signed it (its keys are fetched from where its
--     configuration says, and the token must be signed with RSA: one that
--     says it's signed another way, or not at all, is refused);
--   * it's the provider's (`iss`), made for this client (`aud`), and not past
--     its time (`exp`);
--   * it came for the sign-in that was started (`state`), by the one who
--     started it (PKCE: the code is no use without the verifier kept here);
--   * its email is one the provider checked (`email_verified`).
module NoodleOS.AuthPlugin.Oidc
  ( Provider(..)
  , google
  , microsoft
  , signIn
  ) where

import Control.Exception (SomeException, try)
import Control.Monad (unless, when)
import Crypto.Number.Serialize (os2ip)
import Crypto.PubKey.RSA qualified as RSA
import Data.Aeson (FromJSON, Value(..), object, withObject, (.:), (.:?), (.=))
import Data.Aeson qualified as Aeson
import Data.Aeson.Types (parseMaybe)
import Data.ByteString qualified as BS
import Data.ByteString.Base64.URL qualified as Base64.URL
import Data.IORef
import Data.Map.Strict (Map)
import Data.Map.Strict qualified as Map
import Data.Maybe (fromMaybe)
import Data.Text (Text)
import Data.Text qualified as T
import Data.Text.Encoding qualified as TE
import Data.Time.Clock.POSIX (getPOSIXTime)
import Network.HTTP.Client (Manager, httpLbs, parseRequest, responseBody, responseStatus)
import Network.HTTP.Types (statusCode)
import NoodleOS.OAuth.SignIn qualified as OAuth
import NoodleOS.Sidecar.Auth (SignIn(..))
import NoodleOS.Sidecar.Plugin (failWith)
import Web.JWT qualified as JWT


-- | A provider, and noodleOS as it's registered there.
data Provider = Provider
  { issuer       :: Text    -- ^ "https://accounts.google.com": where its configuration is found, and who its tokens must say they're from
  , clientId     :: Text
  , clientSecret :: Text
  , redirect     :: Text    -- ^ where it sends the browser back: noodleOS's "/login/oidc/callback", as the browser reaches it
    -- | Take an email the provider doesn't say it checked (it sends no
    -- `email_verified`). Only for a provider known to check its users'
    -- emails without saying so; one it says it didn't check is refused anyway.
  , unverifiedEmailOk :: Bool
  }


-- | Google accounts.
google :: Text
google = "https://accounts.google.com"

-- | Microsoft accounts of one tenant (a directory's id, or its domain).
microsoft :: Text -> Text
microsoft tenant = "https://login.microsoftonline.com/" <> tenant <> "/v2.0"


-- | What a provider says of itself (/.well-known/openid-configuration).
data Configuration = Configuration
  { issuer :: Text, authorizationEndpoint :: Text, tokenEndpoint :: Text, jwksUri :: Text }

instance FromJSON Configuration where
  parseJSON = withObject "configuration" \o ->
    Configuration <$> o .: "issuer" <*> o .: "authorization_endpoint" <*> o .: "token_endpoint" <*> o .: "jwks_uri"


-- | What a sign-in is traded for.
newtype Answer = Answer Text

instance FromJSON Answer where
  parseJSON = withObject "tokens" \o -> Answer <$> o .: "id_token"


-- | One of the provider's keys (RFC 7517).
data Key = Key { kid :: Maybe Text, kty :: Text, n :: Text, e :: Text }

instance FromJSON Key where
  parseJSON = withObject "key" \o -> Key <$> o .:? "kid" <*> o .: "kty" <*> (fromMaybe "" <$> o .:? "n") <*> (fromMaybe "" <$> o .:? "e")


-- | The sign-in, for NoodleOS.Sidecar.Auth to serve.
signIn :: Manager -> Provider -> IO SignIn
signIn manager provider = do
  known <- newIORef (Nothing :: Maybe Configuration)
  -- (Asked once: a provider's endpoints don't move while it runs. Its keys do, and are asked for each time.)
  let configuration = readIORef known >>= \case
        Just c  -> pure c
        Nothing -> do
          c <- fetched manager (T.dropWhileEnd (== '/') provider.issuer <> "/.well-known/openid-configuration")
          when (trimmed c.issuer /= trimmed provider.issuer) $
            failWith "unavailable" ("the provider at " <> provider.issuer <> " says it's " <> c.issuer <> ": the issuer must be given as the provider gives it")
          c <$ writeIORef known (Just c)
  pure SignIn
    { begin = do
        c <- configuration
        s <- OAuth.newSignIn
        let url = OAuth.authorizeUrl (T.unpack c.authorizationEndpoint) (TE.encodeUtf8 provider.clientId) (TE.encodeUtf8 provider.redirect) s
                    [("scope", "openid profile email")]
        pure (TE.decodeUtf8 url, object [ "state" .= TE.decodeUtf8 s.state, "verifier" .= TE.decodeUtf8 s.verifier ])
    , finish = \keep query -> do
        s <- maybe (failWith "denied" "This sign-in wasn't started here: try again") pure
               (parseMaybe (withObject "kept" \o -> (\state verifier -> OAuth.SignIn { state = TE.encodeUtf8 state, verifier = TE.encodeUtf8 verifier }) <$> o .: "state" <*> o .: "verifier") keep)
        c <- configuration
        Answer idToken <- OAuth.exchangeFor manager "the provider" (T.unpack c.tokenEndpoint)
            [ ("client_id", TE.encodeUtf8 provider.clientId), ("client_secret", TE.encodeUtf8 provider.clientSecret) ]
            (TE.encodeUtf8 provider.redirect) s [ (TE.encodeUtf8 k, Just (TE.encodeUtf8 v)) | (k, v) <- Map.toList query ]
          >>= either (failWith "denied" . T.pack) pure
        keys   <- fromMaybe [] . parseMaybe (withObject "keys" (.: "keys")) <$> fetched manager c.jwksUri
        now    <- getPOSIXTime
        either (failWith "denied") pure (claimsOf provider c.issuer keys (realToFrac now) idToken)
    }
  where
    trimmed = T.dropWhileEnd (== '/')


-- | Who an ID token says signed in, if it's to be believed: Left why not.
-- `now` in seconds since 1970.
claimsOf :: Provider -> Text -> [Key] -> Double -> Text -> Either Text (Map Text Value)
claimsOf provider issuer keys now idToken = do
  unverified <- maybe (Left "The provider's answer isn't an ID token") Right (JWT.decode idToken)
  let wanted = (JWT.header unverified).kid
      -- The key the token names; where it names none and the provider has one, that one.
      mine = [ k | k <- keys, k.kty == "RSA", maybe (length keys == 1) (\w -> k.kid == Just w) wanted ]
  key <- case mine of
    k : _ -> maybe (Left "The provider's key can't be read") Right (public k)
    []    -> Left "The ID token is signed with a key the provider doesn't have"
  -- (With an RSA key the library takes only a token that says RS256 and is signed so.)
  token <- maybe (Left "The ID token isn't signed by the provider") Right (JWT.verify (JWT.VerifyRSAPublicKey key) unverified)
  let claims = JWT.claims token
      audience = case claims.aud of
        Nothing         -> []
        Just (Left a)   -> [JWT.stringOrURIToText a]
        Just (Right as) -> map JWT.stringOrURIToText as
      said = JWT.unClaimsMap claims.unregisteredClaims
      text k = case Map.lookup k said of { Just (String t) | not (T.null t) -> Just t; _ -> Nothing }
  unless (fmap JWT.stringOrURIToText claims.iss == Just issuer) (Left "The ID token is another provider's")
  unless (provider.clientId `elem` audience) (Left "The sign-in wasn't made for noodleOS")
  case claims.exp of
    Just at | realToFrac (JWT.secondsSinceEpoch at) > now -> Right ()
    _ -> Left "The sign-in has expired: try again"
  email <- maybe (Left "Your sign-in gave no email address") Right (text "email")
  case Map.lookup "email_verified" said of
    Just (Bool True)                          -> Right ()
    Just (String t) | T.toLower t == "true"   -> Right ()
    Nothing | provider.unverifiedEmailOk      -> Right ()
    _ -> Left ("Your provider hasn't verified " <> email)
  pure (Map.insert "iss" (String issuer) (maybe id (Map.insert "sub" . String . JWT.stringOrURIToText) claims.sub said))
  where
    public k = do
      modulus  <- either (const Nothing) Just (Base64.URL.decodeUnpadded (TE.encodeUtf8 k.n))
      exponent' <- either (const Nothing) Just (Base64.URL.decodeUnpadded (TE.encodeUtf8 k.e))
      if BS.null modulus || BS.null exponent' then Nothing else
        Just RSA.PublicKey { public_size = BS.length modulus, public_n = os2ip modulus, public_e = os2ip exponent' }


-- | JSON from the provider; that it can't be had is a fault to say, not a sign-in refused.
fetched :: FromJSON a => Manager -> Text -> IO a
fetched manager url = do
  answer <- try (parseRequest (T.unpack url) >>= (`httpLbs` manager))
  case answer of
    Left (_ :: SomeException) -> failWith "unavailable" ("the provider can't be reached at " <> url)
    Right response
      | statusCode (responseStatus response) /= 200 -> failWith "unavailable" ("the provider answered " <> T.pack (show (statusCode (responseStatus response))) <> " at " <> url)
      | otherwise -> maybe (failWith "unavailable" ("the provider's answer at " <> url <> " can't be read")) pure (Aeson.decode (responseBody response))
