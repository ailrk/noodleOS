-- | An auth plugin: a program that checks passwords for noodleOS (the
-- README's "Auth plugins"). It says what it is, and answers `verify`.
module NoodleOS.AuthPlugin.Serve
  ( serve
  , answering
  ) where

import Data.Aeson (Value, object, withObject, (.:), (.=))
import Data.Aeson.Types (parseEither)
import Data.Text (Text)
import Data.Text qualified as T
import NoodleOS.Sidecar.Plugin (Call(..), Plugin(..), failWith, runPlugin)
import NoodleOS.Sidecar.Protocol (protocolVersion)


-- | Serve noodleOS: `check` says whether a password is a name's. What it
-- throws (the directory is down, the file can't be read) is told to noodleOS
-- as "couldn't be checked", never as a yes or a no.
serve :: Text -> Text -> (Text -> Text -> IO Bool) -> IO ()
serve label icon check = runPlugin (answering label icon check)


answering :: Text -> Text -> (Text -> Text -> IO Bool) -> Plugin
answering label icon check = Plugin
  { manifest    = object [ "protocol" .= protocolVersion, "kind" .= ("auth" :: Text), "label" .= label, "icon" .= icon ]
  , concurrency = 8
  , handle      = \c -> case c.method of
      "verify" -> do
        (username, password) <- either (\e -> failWith "invalid_path" ("bad request: " <> T.pack e)) pure
          (parseEither (withObject "params" \o -> (,) <$> o .: "username" <*> o .: "password") c.params)
        -- (No name, or no password, is nobody's: some directories take an
        -- empty password for "anyone".)
        ok <- if T.null username || T.null password then pure False else check username password
        pure (object [ "ok" .= ok ] :: Value)
      other -> failWith "unsupported" ("unknown method " <> other)
  }
