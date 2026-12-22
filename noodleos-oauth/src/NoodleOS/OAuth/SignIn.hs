-- | Signing in to a service in a browser: OAuth's authorization code flow
-- with PKCE. The browser is sent to the service (`authorizeUrl`), which sends
-- it back with a code, traded for tokens (`exchange`).
module NoodleOS.OAuth.SignIn
  ( SignIn(..)
  , newSignIn
  , authorizeUrl
  , exchange
  , exchangeFor
  ) where

import Crypto.Hash (Digest, SHA256, hash)
import Crypto.Random (getRandomBytes)
import Data.Aeson qualified as Aeson
import Data.ByteArray (convert)
import Data.ByteString (ByteString)
import Data.ByteString.Base64.URL qualified as B64
import Data.ByteString.Char8 qualified as BC
import Data.ByteString.Lazy qualified as LBS
import Data.Text (Text)
import Data.Text qualified as T
import NoodleOS.OAuth.Tokens (Granted)
import Network.HTTP.Client
import Network.HTTP.Types (Status(..), renderSimpleQuery)


-- | One sign-in under way: what ties the service's answer to it.
data SignIn = SignIn
  { verifier :: ByteString    -- ^ kept here; the service is shown only its hash, and asks for it at the end
  , state    :: ByteString    -- ^ comes back with the answer
  }

newSignIn :: IO SignIn
newSignIn = SignIn <$> (urlSafe <$> getRandomBytes 48) <*> (urlSafe <$> getRandomBytes 16)

urlSafe :: ByteString -> ByteString
urlSafe = BC.takeWhile (/= '=') . B64.encode


-- | The address to sign in at; the service sends the browser to `redirect`
-- after. `asked` is what's asked for, in the service's own words (its scope,
-- and that a refresh token is wanted).
authorizeUrl :: String -> ByteString -> ByteString -> SignIn -> [(ByteString, ByteString)] -> ByteString
authorizeUrl at clientId redirect signIn asked = BC.pack at <> renderSimpleQuery True
  ( [ ("client_id", clientId)
    , ("redirect_uri", redirect)
    , ("response_type", "code")
    , ("code_challenge", urlSafe (convert (hash signIn.verifier :: Digest SHA256)))
    , ("code_challenge_method", "S256")
    , ("state", signIn.state)
    ] <> asked )


-- | What the service (`who`, for errors) sent back to the redirect (its
-- query), traded for tokens. `client` is who's asking: its client_id, and its
-- client_secret where it has one. Left why not.
exchange :: Manager -> Text -> String -> [(ByteString, ByteString)] -> ByteString -> SignIn -> [(ByteString, Maybe ByteString)] -> IO (Either String Granted)
exchange = exchangeFor


-- | `exchange`, for whatever the service answers with: the tokens to use it
-- with (`Granted`), or what an OpenID Connect provider says of who signed in.
exchangeFor :: Aeson.FromJSON a => Manager -> Text -> String -> [(ByteString, ByteString)] -> ByteString -> SignIn -> [(ByteString, Maybe ByteString)] -> IO (Either String a)
exchangeFor manager who tokenUrl client redirect signIn query
  | lookup "state" query /= Just (Just signIn.state) = pure (Left ("the answer from " <> name <> " wasn't for this sign-in"))
  | otherwise = case (lookup "code" query, lookup "error" query) of
      (Just (Just code), _) -> trade code
      (_, Just (Just e))    -> pure (Left (name <> " said: " <> BC.unpack e))
      _                     -> pure (Left (name <> "'s answer had no code"))
  where
    name = T.unpack who
    trade code = do
      req <- urlEncodedBody
        ([ ("grant_type", "authorization_code"), ("code", code), ("redirect_uri", redirect), ("code_verifier", signIn.verifier) ] <> client)
        <$> parseRequest tokenUrl
      resp <- httpLbs req manager
      pure if statusCode (responseStatus resp) /= 200
        then Left (name <> " refused the sign-in: " <> take 500 (BC.unpack (LBS.toStrict (responseBody resp))))
        else maybe (Left (name <> "'s sign-in answered oddly")) Right (Aeson.decode (responseBody resp))
