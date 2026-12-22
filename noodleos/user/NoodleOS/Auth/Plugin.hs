{-# LANGUAGE LambdaCase #-}
-- | Auth plugins: programs that say who someone is, for noodleOS (README:
-- "Auth plugins"). They are started and spoken to like backend plugins
-- (NoodleOS.Sidecar.Client); an auth plugin says @"kind": "auth"@ in the
-- handshake, and which of two kinds it is (its `flow`):
--
--   * @password@: people sign in on noodleOS's login page, and the plugin
--     says whether a password is theirs (`verify`): LDAP, a password file;
--   * @redirect@: the browser is sent somewhere else to sign in, and comes
--     back (`begin`, `finish`): OpenID Connect, so Google, Microsoft and the
--     like.
--
-- An admin makes a user "through" a plugin (the user's `provider`). From
-- then on the plugin, not noodleOS, says that it's them: noodleOS keeps no
-- password for them. Who exists and what they may do stays noodleOS's.
module NoodleOS.Auth.Plugin
  ( AuthPlugin
  , AuthManifest(..)
  , Flow(..)
  , Verdict(..)
  , authManifest
  , verify
  , begin
  , finish
  ) where

import NoodleOS.Prelude
import Data.Aeson (Object, Value(..), object, withObject, (.:), (.:?), (.=))
import Data.Aeson.KeyMap qualified as KeyMap
import Data.Aeson.Types (Parser, parseMaybe)
import NoodleOS.Sidecar.Client (Plugin, requestEither)
import NoodleOS.Sidecar.Protocol (RpcError(..))


type AuthPlugin = Plugin AuthManifest


-- | What an auth plugin says about itself in the handshake.
data AuthManifest = AuthManifest
  { label :: Text   -- ^ what people call it: "Company directory"
  , icon  :: Text   -- ^ a boxicons class
  , flow  :: Flow
  }


-- | How people sign in with it.
data Flow
  = Password   -- ^ a name and a password, on noodleOS's login page
  | Redirect   -- ^ somewhere else, which the browser is sent to
  deriving (Show, Eq)


-- | What came of checking a password.
data Verdict
  = Accepted
  | Refused              -- ^ not their password (or no such person there)
  | Unavailable Text     -- ^ it couldn't be checked, and why


authManifest :: Object -> Parser AuthManifest
authManifest o = do
  kind <- o .:? "kind"
  when (kind /= Just ("auth" :: Text)) (fail "it isn't an auth plugin: its handshake doesn't say \"kind\": \"auth\"")
  flow <- o .:? "flow" >>= \case
    Nothing                   -> pure Password
    Just ("password" :: Text) -> pure Password
    Just "redirect"           -> pure Redirect
    Just other                -> fail ("it signs people in a way this noodleOS doesn't know: " <> txt_unpack other)
  AuthManifest <$> o .: "label" <*> (fromMaybe "bx-id-card" <$> o .:? "icon") <*> pure flow


-- | Ask the plugin whether this is the person's password. Only a plain
-- @{"ok": true}@ accepts: anything unexpected is a failure to check, never
-- a yes.
verify :: AuthPlugin -> Text -> Text -> IO Verdict
verify plugin username password =
  requestEither plugin "verify" (object [ "username" .= username, "password" .= password ]) <&> \case
    Right (Object o) | Just (Bool ok) <- KeyMap.lookup "ok" o -> if ok then Accepted else Refused
    Right _ -> Unavailable "the auth plugin gave an answer noodleOS doesn't understand"
    Left e  -> Unavailable e.message


-- | Start a sign-in elsewhere: where to send the browser, and what the
-- plugin wants back when the browser returns (kept with the session until
-- then; the plugin itself keeps nothing). Left why it couldn't be started.
begin :: AuthPlugin -> IO (Either Text (Text, Value))
begin plugin = requestEither plugin "begin" (object []) <&> \case
  Right v | Just started <- parseMaybe (withObject "begin" \o -> (,) <$> o .: "url" <*> o .: "keep") v
          , any (`txt_isPrefixOf` fst started) ["https://", "http://"] -> Right started
  Right _ -> Left "the auth plugin gave an answer noodleOS doesn't understand"
  Left e  -> Left e.message


-- | The browser is back, with these in its address: who signed in, as the
-- plugin's claims about them. Only a plain @{"claims": {…}}@ is anyone:
-- an error, or anything else, is nobody. Left why.
finish :: AuthPlugin -> Value -> Map Text Text -> IO (Either Text (Map Text Value))
finish plugin keep query = requestEither plugin "finish" (object [ "keep" .= keep, "query" .= query ]) <&> \case
  Right v | Just claims <- parseMaybe (withObject "finish" (.: "claims")) v -> Right claims
  Right _ -> Left "the auth plugin gave an answer noodleOS doesn't understand"
  Left e  -> Left e.message
