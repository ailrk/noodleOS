{-# LANGUAGE DeriveAnyClass #-}
{-# LANGUAGE DeriveGeneric #-}
{-# LANGUAGE GADTs #-}
{-# LANGUAGE NamedFieldPuns #-}
{-# LANGUAGE StandaloneDeriving #-}
module NoodleOS.Auth.Types
  ( -- * AuthId
    AuthId(..)
  , authIdFromText
  , authIdKey
  , authIdFromKey
    -- * Auth
  , Auth(..)
    -- * Simple auth
  , Username(..)
  , PasswordHash(..)
    -- * Signed in elsewhere
  , Vouched(..)
  )
  where

import NoodleOS.Prelude
import Crypto.Hash.SHA256 qualified as SHA256
import Data.Aeson qualified as Aeson
import Data.Hashable (Hashable)
import Data.UUID (UUID)
import Data.UUID qualified as UUID
import GHC.Records (HasField(..))
import Prelude hiding (init, readFile)
import Text.Debug (Debug(..))


--------------------------------------------------------------------------------
-- AuthId

newtype AuthId = AuthId UUID
  deriving (Show, Eq, Ord)
  deriving newtype (Hashable)


-- | An AuthId as the state file's key, and back.
authIdKey :: AuthId -> Text
authIdKey (AuthId uuid) = UUID.toText uuid

authIdFromKey :: Text -> Maybe AuthId
authIdFromKey = fmap AuthId . UUID.fromText


-- | Derive a stable AuthId from an identity string (username or OIDC sub).
-- Uses the first 16 bytes of SHA256 to produce a deterministic UUID.
authIdFromText :: Text -> AuthId
authIdFromText t =
  let digest = SHA256.hash (txt_encode t)
  in AuthId $ fromMaybe (error "unreachable") $ UUID.fromByteString (lBS_fromStrict (bs_take 16 digest))


--------------------------------------------------------------------------------
-- Auth

data Auth
  = Simple Username     -- ^ with a name and a password, noodleOS's or one an auth plugin checks
  | Elsewhere Vouched   -- ^ somewhere an auth plugin sent the browser, which vouches for who came back
  deriving (Generic, Debug)


--------------------------------------------------------------------------------
-- Simple auth

newtype Username = Username Text
  deriving (Show, Eq, Ord)
  deriving newtype (Hashable)


newtype PasswordHash = PasswordHash ByteString deriving (Show, Eq, Ord)


instance Debug Username where         debug = show
instance Debug PasswordHash where     debug = show


--------------------------------------------------------------------------------
-- Signed in elsewhere

-- | Someone who signed in where an auth plugin sent them (an OpenID Connect
-- provider): which plugin vouches for them, and what it said of them, as
-- claims. The plugin checked all of it (NoodleOS.Auth.Plugin): noodleOS only
-- reads what's there.
data Vouched = Vouched
  { by     :: Text              -- ^ the auth plugin's name
  , claims :: Map Text Aeson.Value
  }
  deriving (Show, Generic)

instance Debug Vouched where debug = show


-- Who the claims say they are; absent where the plugin didn't say.
instance HasField "email" Vouched (Maybe Text) where getField = textClaim "email"
instance HasField "name" Vouched (Maybe Text) where getField = textClaim "name"
instance HasField "preferredUsername" Vouched (Maybe Text) where getField = textClaim "preferred_username"
instance HasField "picture" Vouched (Maybe Text) where getField = textClaim "picture"
instance HasField "sub" Vouched (Maybe Text) where getField = textClaim "sub"
instance HasField "iss" Vouched (Maybe Text) where getField = textClaim "iss"

textClaim :: Text -> Vouched -> Maybe Text
textClaim key v = case map_lookup key v.claims of
  Just (Aeson.String t) | not (txt_null t) -> Just t
  _                                        -> Nothing
