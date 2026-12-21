-- | Access tokens: asked of a service's token endpoint, and kept until a
-- minute before they expire.
module NoodleOS.OAuth.Tokens
  ( Granted(..)
  , Tokens
  , newTokens
  , accessToken
  , forgetToken
  , grant
  ) where

import Control.Concurrent.MVar (MVar, modifyMVar, modifyMVar_, newMVar)
import Control.Exception (throwIO, try)
import Data.Aeson (FromJSON(..), (.:), (.:?), withObject)
import Data.Aeson qualified as Aeson
import Data.Aeson.Types (parseMaybe)
import Data.Maybe (fromMaybe)
import Data.Text (Text)
import Data.Text qualified as T
import Data.Text.Encoding qualified as TE
import Data.Time.Clock (UTCTime, addUTCTime, getCurrentTime)
import NoodleOS.OAuth.Http (backoff, retryable)
import NoodleOS.Sidecar.Plugin (PluginError(..), failWith)
import Network.HTTP.Client
import Network.HTTP.Types (Status(..))


-- | What a token endpoint gave.
data Granted = Granted
  { access  :: Text
  , life    :: Int          -- ^ seconds the access token is good for
  , refresh :: Maybe Text   -- ^ a refresh token, where one came along
  }

instance FromJSON Granted where
  parseJSON = withObject "token" \o ->
    Granted <$> o .: "access_token" <*> (fromMaybe 3600 <$> o .:? "expires_in") <*> o .:? "refresh_token"


data Tokens = Tokens
  { ask     :: IO Granted
  , current :: MVar (Maybe (Text, UTCTime))
  }


-- | Tokens got by `ask`, whenever a new one is needed.
newTokens :: IO Granted -> IO Tokens
newTokens ask = Tokens ask <$> newMVar Nothing


-- | A token good for at least another minute; one refresh at a time.
accessToken :: Tokens -> IO Text
accessToken t = modifyMVar t.current \cached -> do
  now <- getCurrentTime
  case cached of
    Just (tok, expires) | addUTCTime 60 now < expires -> pure (cached, tok)
    _ -> do
      g <- t.ask
      pure (Just (g.access, addUTCTime (fromIntegral g.life) now), g.access)


forgetToken :: Tokens -> IO ()
forgetToken t = modifyMVar_ t.current (const (pure Nothing))


-- | Ask a token endpoint (`who`'s, for errors) with a form: a refresh token,
-- a signed assertion. Tried again when it's busy or can't be reached.
grant :: Manager -> Text -> Text -> [(Text, Text)] -> IO Granted
grant manager who tokenUri form = go (0 :: Int)
  where
    go attempt = do
      req <- urlEncodedBody [ (TE.encodeUtf8 k, TE.encodeUtf8 v) | (k, v) <- form ] <$> parseRequest (T.unpack tokenUri)
      try (httpLbs req manager) >>= \case
        Left (e :: HttpException)
          | attempt < 3 -> backoff attempt >> go (attempt + 1)
          | otherwise   -> failWith "unavailable" ("can't reach " <> who <> " to sign in: " <> T.pack (take 300 (show e)))
        Right resp
          | code == 200 -> maybe (failWith "internal" (who <> "'s sign-in answered oddly")) pure (Aeson.decode body)
          | retryable code body && attempt < 3 -> backoff attempt >> go (attempt + 1)
          | otherwise -> throwIO PluginError { kind = "denied", message = who <> " refused the credentials: " <> refusal body }
          where
            code = statusCode (responseStatus resp)
            body = responseBody resp

    refusal body = case Aeson.decode body >>= parseMaybe (withObject "error" \o -> (,) <$> o .: "error" <*> o .:? "error_description") of
      Just (e, d) -> e <> maybe "" (": " <>) d
      Nothing     -> "error"
