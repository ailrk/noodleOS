{-# LANGUAGE LambdaCase #-}
{-# LANGUAGE NamedFieldPuns #-}
-- | Signing in through an OIDC provider (NoodleOS.Auth.OIDC), the whole way,
-- against a provider that stands here: it has a key, says where its
-- endpoints are, and gives a token for the right code, secret and PKCE
-- verifier. What's trusted of the flow is that only that provider's word
-- logs anyone in: a token it didn't sign, or didn't make for noodleOS, or an
-- answer to a sign-in nobody here started, does not.
--
-- (Who a verified sign-in is allowed to be is Users.oidcSignIn's: OidcSignInSpec.)
module Test.Oidc (spec) where

import NoodleOS.Prelude
import Crypto.Hash.SHA256 qualified as SHA256
import Crypto.Number.Serialize (i2osp)
import Crypto.PubKey.RSA qualified as RSA
import Data.Aeson (Value(..), object, (.=))
import Data.Aeson qualified as Aeson
import Data.ByteString.Base64.URL qualified as Base64.URL
import Data.ByteString.Lazy qualified as LBS
import Data.Maybe (fromJust)
import Data.Time.Clock.POSIX (utcTimeToPOSIXSeconds)
import Network.HTTP.Types (parseSimpleQuery, status200, status400, status404)
import Network.URI (URI(..), parseURI)
import Network.Wai (Application, pathInfo, responseLBS, strictRequestBody)
import Network.Wai.Handler.Warp (testWithApplication)
import NoodleOS.Access (User(..))
import NoodleOS.Auth.OIDC qualified as OIDC
import NoodleOS.Auth.Types (AuthUrl(..), OIDCAuthProviders(..), OIDCFlow(..), Provider(..))
import NoodleOS.Error (NoodleOSError(..), Error'(..))
import NoodleOS.Monad (runNoodleOS)
import NoodleOS.Session qualified as Session
import NoodleOS.Session.Types (Session(..))
import NoodleOS.Types (Env(..))
import NoodleOS.Users qualified as Users
import System.IO.Unsafe (unsafePerformIO)
import Test.Hspec
import Util.Env (defaultEnv)
import Web.JWT qualified as JWT


-- | The provider's key, and one that isn't its. (Made once: making a key takes a while.)
itsKey, anotherKey :: (RSA.PublicKey, RSA.PrivateKey)
itsKey     = unsafePerformIO (RSA.generate 256 65537)
{-# NOINLINE itsKey #-}
anotherKey = unsafePerformIO (RSA.generate 256 65537)
{-# NOINLINE anotherKey #-}


-- | What the provider is asked to do differently, for a test.
data Provided = Provided
  { challenge :: IORef ByteString                  -- ^ the PKCE challenge the sign-in was started with
  , token     :: IORef (JWT.JWTClaimsSet -> Text)     -- ^ how it makes an ID token of the claims
  }


signedWith :: (RSA.PublicKey, RSA.PrivateKey) -> JWT.JWTClaimsSet -> Text
signedWith (_, private) = JWT.encodeSigned (JWT.EncodeRSAPrivateKey private) mempty { JWT.kid = Just "k1" }


-- | An OIDC provider: its configuration, its key, and tokens for the code "code-1"
-- from the client that knows the secret and the verifier of the challenge.
provider :: Provided -> Int -> Application
provider provided port request respond = case pathInfo request of
  [".well-known", "openid-configuration"] -> json $ object
    [ "issuer" .= here, "authorization_endpoint" .= (here <> "/authorize"), "token_endpoint" .= (here <> "/token"), "jwks_uri" .= (here <> "/jwks")
    , "response_types_supported" .= ["code" :: Text], "subject_types_supported" .= ["public" :: Text], "id_token_signing_alg_values_supported" .= ["RS256" :: Text] ]
  ["jwks"] -> json $ object
    [ "keys" .= [ object [ "use" .= ("sig" :: Text), "kty" .= ("RSA" :: Text), "kid" .= ("k1" :: Text), "alg" .= ("RS256" :: Text)
                         , "n" .= b64 (i2osp (RSA.public_n (fst itsKey))), "e" .= b64 (i2osp (RSA.public_e (fst itsKey))) ] ] ]
  ["token"] -> do
    form     <- parseSimpleQuery . LBS.toStrict <$> strictRequestBody request
    expected <- readIORef provided.challenge
    make     <- readIORef provided.token
    now      <- time_now
    let said k = fromMaybe "" (lookup k form)
        right  = said "code" == "code-1" && said "client_secret" == "s3cret" && said "client_id" == "noodleos"
              && Base64.URL.encodeUnpadded (SHA256.hash (said "code_verifier")) == expected
        claims = mempty
          { JWT.iss = JWT.stringOrURI here, JWT.aud = Left <$> JWT.stringOrURI "noodleos"
          , JWT.exp = JWT.numericDate (utcTimeToPOSIXSeconds now + 3600)
          , JWT.unregisteredClaims = JWT.ClaimsMap (map_fromList [("email", String "ann@example.com"), ("email_verified", Bool True)]) }
    if right
      then json (object [ "id_token" .= make claims, "access_token" .= ("at" :: Text), "token_type" .= ("Bearer" :: Text), "expires_in" .= (3600 :: Int) ])
      else respond (responseLBS status400 [] "invalid_grant")
  _ -> respond (responseLBS status404 [] "")
  where
    here = "http://127.0.0.1:" <> txt_show port :: Text
    json = respond . responseLBS status200 [("Content-Type", "application/json")] . Aeson.encode
    b64  = txt_decode . Base64.URL.encodeUnpadded


-- | Sign in, as far as it goes: the browser is sent to the provider, comes
-- back with the code and `state` (the one it was sent with, unless another
-- is given), and the token is got and checked. Who the session is then.
signInWith :: Maybe Text -> (JWT.JWTClaimsSet -> Text) -> IO (Either NoodleOSError (Maybe Text))
signInWith stateBack makeToken = do
  provided <- Provided <$> newIORef "" <*> newIORef makeToken
  result <- newIORef (Left (NoodleOSError InternalError "not run"))
  testWithApplicationOnItsPort provided \port -> do
    env0 <- defaultEnv
    let uri = fromJust . parseURI
        idp = Provider { name = "work", issuer = uri ("http://127.0.0.1:" <> show port), clientId = "noodleos", clientSecret = "s3cret"
                       , grantType = "authorization_code", allowedUsers = [], redirectURI = uri "http://files.test/cb", requireVerifiedEmail = True }
        env = env0 { oidcAuthProviders = OIDCAuthProviders [idp] }
        ann = Users.oidcUserId "ann@example.com"
    atomically (writeTVar env.users (map_fromList
      [(ann, User { name = "Ann", email = Just "ann@example.com", provider = Just "work", password = Nothing, admin = False, isRoot = False, grants = [] })]))
    r <- runNoodleOS env do
      session  <- Session.newSession
      prepared <- OIDC.initialize "work" >>= OIDC.authorize
      let AuthRequestPrepared _ _ _ _ (AuthUrl url) = prepared
          asked k = fromMaybe "" (lookup k (parseSimpleQuery (bs_drop 1 (txt_encode (txt_pack (uriQuery url))))))
      liftIO (writeIORef provided.challenge (asked "code_challenge"))
      _ <- OIDC.callback prepared "code-1" (fromMaybe (txt_decode (asked "state")) stateBack)
             >>= OIDC.exchangeToken >>= OIDC.verifyToken >>= OIDC.authenticateSession session.sessionId
      who <- Session.withSession session.sessionId (pure . (.authId))
      pure (if who == Just ann then Just "ann" else Nothing)
    writeIORef result r
  readIORef result
  where
    -- The provider says where it is in what it answers, so it's told its port once it has one.
    testWithApplicationOnItsPort provided k = do
      port <- newIORef 0
      testWithApplication (pure \request respond -> readIORef port >>= \p -> provider provided p request respond) \p -> writeIORef port p >> k p


refusedBecause :: Either NoodleOSError a -> String
refusedBecause = \case
  Left (NoodleOSError LoginFailed why) -> why
  Left e                               -> "something else: " <> show e
  Right _                              -> "it wasn't refused"


spec :: Spec
spec = describe "Signing in through an OIDC provider, the whole way" do
  it "the provider's word, for the code and the verifier noodleOS sends, logs the user in" do
    signInWith Nothing (signedWith itsKey) >>= \case
      Right who -> who `shouldBe` Just "ann"
      Left e    -> expectationFailure (show e)

  it "an answer to a sign-in that wasn't started here (another `state`) goes no further" do
    refusedBecause <$> signInWith (Just "someone-elses-state") (signedWith itsKey) `shouldReturn` "OIDC callback state mismatch"

  it "a token the provider's key didn't sign is refused: another key's, a shared secret's, or nobody's" do
    refusedBecause <$> signInWith Nothing (signedWith anotherKey) `shouldReturn` "invalid id token: failed to verify"
    -- (Signed with the public key as if it were a secret: the old trick against a verifier that goes by what the token says it is.)
    let asSecret = JWT.encodeSigned (JWT.hmacSecret (txt_decode (Base64.URL.encodeUnpadded (i2osp (RSA.public_n (fst itsKey)))))) mempty { JWT.kid = Just "k1" }
    refusedBecause <$> signInWith Nothing asSecret `shouldReturn` "invalid id token: failed to verify"
    refusedBecause <$> signInWith Nothing (\claims -> JWT.encodeUnsigned claims mempty { JWT.kid = Just "k1" }) `shouldReturn` "invalid id token: failed to verify"

  it "a token the provider made for another application is refused" do
    let forAnother claims = signedWith itsKey claims { JWT.aud = Left <$> JWT.stringOrURI "another-app" }
    refusedBecause <$> signInWith Nothing forAnother `shouldReturn` "The sign-in wasn't made for noodleOS"
