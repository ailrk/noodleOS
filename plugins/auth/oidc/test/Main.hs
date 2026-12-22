-- | The OpenID Connect auth plugin, against a provider that stands here: it
-- has a key, says where its endpoints are, and gives a token for the right
-- code, secret and PKCE verifier. What's trusted of the plugin is that only
-- that provider's word comes out of it as who signed in.
module Main (main) where

import Control.Exception (try)
import Crypto.Hash.SHA256 qualified as SHA256
import Crypto.Number.Serialize (i2osp)
import Crypto.PubKey.RSA qualified as RSA
import Data.Aeson (Value(..), object, (.=))
import Data.Aeson qualified as Aeson
import Data.ByteString (ByteString)
import Data.ByteString.Base64.URL qualified as Base64.URL
import Data.ByteString.Lazy qualified as LBS
import Data.IORef
import Data.Map.Strict (Map)
import Data.Map.Strict qualified as Map
import Data.Maybe (fromMaybe)
import Data.Text (Text)
import Data.Text qualified as T
import Data.Text.Encoding qualified as TE
import Data.Time.Clock.POSIX (getPOSIXTime)
import Network.HTTP.Client (defaultManagerSettings, newManager)
import Network.HTTP.Types (parseSimpleQuery, status200, status400, status404)
import Network.Wai (Application, pathInfo, responseLBS, strictRequestBody)
import Network.Wai.Handler.Warp (testWithApplication)
import NoodleOS.AuthPlugin.Oidc
import NoodleOS.Sidecar.Auth (SignIn(..))
import NoodleOS.Sidecar.Plugin (PluginError(..))
import System.IO.Unsafe (unsafePerformIO)
import Test.Hspec
import Web.JWT qualified as JWT


-- | The provider's key, and one that isn't its. (Made once: making a key takes a while.)
itsKey, anotherKey :: (RSA.PublicKey, RSA.PrivateKey)
itsKey     = unsafePerformIO (RSA.generate 256 65537)
{-# NOINLINE itsKey #-}
anotherKey = unsafePerformIO (RSA.generate 256 65537)
{-# NOINLINE anotherKey #-}


signedWith :: (RSA.PublicKey, RSA.PrivateKey) -> JWT.JWTClaimsSet -> Text
signedWith (_, private) = JWT.encodeSigned (JWT.EncodeRSAPrivateKey private) mempty { JWT.kid = Just "k1" }


-- | An OIDC provider: its configuration, its key, and a token for the code
-- "code-1" from the client that knows the secret and the verifier of the
-- challenge the sign-in was started with. `make` is how it makes the token
-- of the claims it would send (so a test can have it send another).
provider :: IORef ByteString -> (JWT.JWTClaimsSet -> Text) -> Int -> Application
provider challenge make port request respond = case pathInfo request of
  [".well-known", "openid-configuration"] -> json $ object
    [ "issuer" .= here, "authorization_endpoint" .= (here <> "/authorize"), "token_endpoint" .= (here <> "/token"), "jwks_uri" .= (here <> "/jwks") ]
  ["jwks"] -> json $ object
    [ "keys" .= [ object [ "use" .= ("sig" :: Text), "kty" .= ("RSA" :: Text), "kid" .= ("k1" :: Text), "alg" .= ("RS256" :: Text)
                         , "n" .= b64 (i2osp (RSA.public_n (fst itsKey))), "e" .= b64 (i2osp (RSA.public_e (fst itsKey))) ] ] ]
  ["token"] -> do
    form     <- parseSimpleQuery . LBS.toStrict <$> strictRequestBody request
    expected <- readIORef challenge
    now      <- getPOSIXTime
    let said k = fromMaybe "" (lookup k form)
        right  = said "code" == "code-1" && said "client_secret" == "s3cret" && said "client_id" == "noodleos"
              && said "redirect_uri" == "http://files.test/login/oidc/callback"
              && Base64.URL.encodeUnpadded (SHA256.hash (said "code_verifier")) == expected
        claims = mempty
          { JWT.iss = JWT.stringOrURI here, JWT.sub = JWT.stringOrURI "u1", JWT.aud = Left <$> JWT.stringOrURI "noodleos"
          , JWT.exp = JWT.numericDate (now + 3600)
          , JWT.unregisteredClaims = JWT.ClaimsMap (Map.fromList [("email", String "ann@example.com"), ("email_verified", Bool True), ("name", String "Ann")]) }
    if right
      then json (object [ "id_token" .= make claims, "access_token" .= ("at" :: Text), "token_type" .= ("Bearer" :: Text), "expires_in" .= (3600 :: Int) ])
      else respond (responseLBS status400 [] "invalid_grant")
  _ -> respond (responseLBS status404 [] "")
  where
    here = "http://127.0.0.1:" <> T.pack (show port)
    json = respond . responseLBS status200 [("Content-Type", "application/json")] . Aeson.encode
    b64  = TE.decodeUtf8 . Base64.URL.encodeUnpadded


-- | Sign in: begun, the browser sent away and back with the code and the
-- `state` it was sent with (unless `back` says it comes with something
-- else), and finished. Who signed in, or why nobody did.
signInWith :: (Provider -> Provider) -> (Map Text Text -> Map Text Text) -> (JWT.JWTClaimsSet -> Text) -> IO (Either Text (Map Text Value))
signInWith configured back make = do
  challenge <- newIORef ""
  port      <- newIORef 0
  -- (The provider says where it is in what it answers, so it's told its port once it has one.)
  testWithApplication (pure \request respond -> readIORef port >>= \p -> provider challenge make p request respond) \p -> do
    writeIORef port p
    manager <- newManager defaultManagerSettings
    s <- signIn manager (configured Provider
      { issuer = "http://127.0.0.1:" <> T.pack (show p), clientId = "noodleos", clientSecret = "s3cret"
      , redirect = "http://files.test/login/oidc/callback", unverifiedEmailOk = False })
    r <- try do
      (url, keep) <- s.begin
      let asked = Map.fromList (parseSimpleQuery (TE.encodeUtf8 (T.drop 1 (T.dropWhile (/= '?') url))))
      writeIORef challenge (fromMaybe "" (Map.lookup "code_challenge" asked))
      (Map.lookup "scope" asked, Map.lookup "response_type" asked, Map.lookup "code_challenge_method" asked) `shouldBe` (Just "openid profile email", Just "code", Just "S256")
      s.finish keep (back (Map.fromList [("code", "code-1"), ("state", maybe "" TE.decodeUtf8 (Map.lookup "state" asked))]))
    pure (either (\(PluginError _ why) -> Left why) Right r)


refused :: IO (Either Text a) -> IO Text
refused = fmap (either id (const "it wasn't refused"))


main :: IO ()
main = hspec $ describe "Signing in through an OpenID Connect provider" do
  let plain = signInWith id id

  it "the provider's word, for the code and the verifier sent, is who signed in: their email, as claims" do
    Right claims <- plain (signedWith itsKey)
    (Map.lookup "email" claims, Map.lookup "name" claims, Map.lookup "sub" claims) `shouldBe` (Just (String "ann@example.com"), Just (String "Ann"), Just (String "u1"))

  it "an answer to another sign-in (another `state`), or the provider's refusal, goes no further" do
    refused (signInWith id (Map.insert "state" "someone-elses") (signedWith itsKey)) `shouldReturn` "the answer from the provider wasn't for this sign-in"
    refused (signInWith id (Map.insert "error" "access_denied" . Map.delete "code") (signedWith itsKey)) `shouldReturn` "the provider said: access_denied"

  it "a token the provider's key didn't sign is refused: another key's, a shared secret's, or nobody's" do
    refused (plain (signedWith anotherKey)) `shouldReturn` "The ID token isn't signed by the provider"
    -- (Signed with the public key as if it were a secret: the old trick against a verifier that goes by what the token says it is.)
    let asSecret = JWT.encodeSigned (JWT.hmacSecret (TE.decodeUtf8 (Base64.URL.encodeUnpadded (i2osp (RSA.public_n (fst itsKey)))))) mempty { JWT.kid = Just "k1" }
    refused (plain asSecret) `shouldReturn` "The ID token isn't signed by the provider"
    refused (plain (\claims -> JWT.encodeUnsigned claims mempty { JWT.kid = Just "k1" })) `shouldReturn` "The ID token isn't signed by the provider"
    refused (plain (\claims -> JWT.encodeSigned (JWT.EncodeRSAPrivateKey (snd itsKey)) mempty { JWT.kid = Just "k2" } claims)) `shouldReturn` "The ID token is signed with a key the provider doesn't have"

  it "a token made for another application, by another provider, or past its time is refused" do
    refused (plain \claims -> signedWith itsKey claims { JWT.aud = Left <$> JWT.stringOrURI "another-app" }) `shouldReturn` "The sign-in wasn't made for noodleOS"
    refused (plain \claims -> signedWith itsKey claims { JWT.iss = JWT.stringOrURI "https://elsewhere.example" }) `shouldReturn` "The ID token is another provider's"
    refused (plain \claims -> signedWith itsKey claims { JWT.exp = JWT.numericDate 1000 }) `shouldReturn` "The sign-in has expired: try again"

  it "an email counts only if the provider checked it; one it doesn't speak of, only where that's been allowed" do
    let with email claims = signedWith itsKey claims { JWT.unregisteredClaims = JWT.ClaimsMap (Map.fromList email) }
        unsaid   = [("email", String "ann@example.com")]
        unchecked = [("email", String "ann@example.com"), ("email_verified", Bool False)]
        allowed p = p { unverifiedEmailOk = True }
    refused (plain (with unsaid))    `shouldReturn` "Your provider hasn't verified ann@example.com"
    refused (plain (with unchecked)) `shouldReturn` "Your provider hasn't verified ann@example.com"
    refused (plain (with []))        `shouldReturn` "Your sign-in gave no email address"
    (fmap (Map.lookup "email") <$> signInWith allowed id (with unsaid)) `shouldReturn` Right (Just (String "ann@example.com"))
    refused (signInWith allowed id (with unchecked)) `shouldReturn` "Your provider hasn't verified ann@example.com"

  it "a provider that isn't where it's said to be is a fault to say, not a sign-in refused" do
    refused (signInWith (\p -> p { issuer = p.issuer <> "/tenant" }) id (signedWith itsKey)) >>= (`shouldSatisfy` T.isPrefixOf "the provider answered 404 at ")
