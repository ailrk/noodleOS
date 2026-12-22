-- | Write a noodleOS auth plugin in Haskell (the README's "Auth plugins"):
-- a program that says who someone is, for noodleOS to decide what they may
-- do. There are two kinds, by how people sign in:
--
--   * with a name and a password on noodleOS's login page, which the plugin
--     checks (`passwords`: LDAP, a password file);
--   * somewhere else the browser is sent to, which sends it back with who
--     they are (`redirects`: OpenID Connect).
module NoodleOS.Sidecar.Auth
  ( -- * Passwords, checked
    servePasswords
  , passwords
    -- * Signed in elsewhere
  , SignIn(..)
  , serveRedirects
  , redirects
  ) where

import Data.Aeson (Object, Value, object, withObject, (.:), (.=))
import Data.Aeson.Types (Parser, parseEither)
import Data.Map.Strict (Map)
import Data.Text (Text)
import Data.Text qualified as T
import NoodleOS.Sidecar.Plugin (Call(..), Plugin(..), failWith, runPlugin)
import NoodleOS.Sidecar.Protocol (protocolVersion)


-- | Serve noodleOS: `check` says whether a password is a name's. What it
-- throws (the directory is down, the file can't be read) is told to noodleOS
-- as "couldn't be checked", never as a yes or a no.
servePasswords :: Text -> Text -> (Text -> Text -> IO Bool) -> IO ()
servePasswords label icon check = runPlugin (passwords label icon check)


passwords :: Text -> Text -> (Text -> Text -> IO Bool) -> Plugin
passwords label icon check = Plugin
  { manifest    = object [ "protocol" .= protocolVersion, "kind" .= ("auth" :: Text), "flow" .= ("password" :: Text), "label" .= label, "icon" .= icon ]
  , concurrency = 8
  , handle      = \c -> case c.method of
      "verify" -> do
        (username, password) <- asked c (\o -> (,) <$> o .: "username" <*> o .: "password")
        -- (No name, or no password, is nobody's: some directories take an
        -- empty password for "anyone".)
        ok <- if T.null username || T.null password then pure False else check username password
        pure (object [ "ok" .= ok ] :: Value)
      other -> failWith "unsupported" ("unknown method " <> other)
  }


-- | Signing in somewhere else. The plugin keeps nothing between the two
-- steps: what `begin` wants back at `finish` (the `state` it sent along, a
-- PKCE verifier) it hands noodleOS, which keeps it with the browser's
-- session and gives it back.
data SignIn = SignIn
  { -- | Where to send the browser, and what to keep until it's back.
    begin  :: IO (Text, Value)
    -- | The browser is back, with these in its address (`code`, `state`,
    -- `error`): who signed in, as claims (`email`, `name`, `picture`, `sub`).
    -- Only what was checked: a sign-in that can't be trusted is refused
    -- here (`failWith "denied"`), never passed on for noodleOS to judge.
  , finish :: Value -> Map Text Text -> IO (Map Text Value)
  }


serveRedirects :: Text -> Text -> SignIn -> IO ()
serveRedirects label icon signIn = runPlugin (redirects label icon signIn)


redirects :: Text -> Text -> SignIn -> Plugin
redirects label icon signIn = Plugin
  { manifest    = object [ "protocol" .= protocolVersion, "kind" .= ("auth" :: Text), "flow" .= ("redirect" :: Text), "label" .= label, "icon" .= icon ]
  , concurrency = 8
  , handle      = \c -> case c.method of
      "begin" -> do
        (url, keep) <- signIn.begin
        pure (object [ "url" .= url, "keep" .= keep ])
      "finish" -> do
        (keep, query) <- asked c (\o -> (,) <$> o .: "keep" <*> o .: "query")
        claims <- signIn.finish keep query
        pure (object [ "claims" .= claims ])
      other -> failWith "unsupported" ("unknown method " <> other)
  }


asked :: Call -> (Object -> Parser a) -> IO a
asked c wanted = either (\e -> failWith "invalid_path" ("bad request: " <> T.pack e)) pure (parseEither (withObject "params" wanted) c.params)
