{-# LANGUAGE NamedFieldPuns #-}
-- | The users admins make (NoodleOS.Access.Types), kept in the state file:
-- loading them, changing them, and telling who a login is.
module NoodleOS.Users
  ( loadUsers
  , passwordUserId
  , emailUserId
  , putUser
  , removeUser
  , hashPassword
  , checkPassword
  , vouchedSignIn
  , mayChange
  ) where

import NoodleOS.Prelude
import Crypto.BCrypt qualified as BCrypt
import NoodleOS.Access.Types (User(..), Users)
import NoodleOS.Auth.Types (AuthId, PasswordHash(..), Vouched(..), authIdFromKey, authIdFromText, authIdKey)
import NoodleOS.Store (Collection(..), Store(..), CollectionName(Users), allDocs, putDoc)
import NoodleOS.Avatar qualified as Avatar
import NoodleOS.Users.State (MonadUsers(..), UserEvents(..), UserState(..))


loadUsers :: (Text -> IO ()) -> Collection -> IO Users
loadUsers warn c = do
  docs <- allDocs warn c
  pure (map_fromList [ (aid, u) | (k, u) <- docs, Just aid <- [authIdFromKey k] ])


-- | A password user is known by their name; an OIDC user by their email.
passwordUserId :: Text -> AuthId
passwordUserId = authIdFromText

-- (The id is made of "oidc:" and the email, as it always was: it's what users are kept by.)
emailUserId :: Text -> AuthId
emailUserId email = authIdFromText ("oidc:" <> txt_toLower (txt_strip email))


-- | Make or change a user: in memory and in the state file at once.
-- A password that's no longer what it was is said so (`passwordChanged`):
-- whoever is signed in with the old one shouldn't stay so.
putUser :: MonadUsers m => AuthId -> User -> m ()
putUser aid user = do
  state  <- userState
  before <- atomically do
    before <- map_lookup aid <$> readTVar state.users
    modifyTVar' state.users (map_insert aid user)
    pure before
  liftIO (putDoc (state.store.collection Users) (authIdKey aid) user)
  when (maybe False (\old -> old.password /= user.password) before) (liftIO (state.events.passwordChanged aid))


-- | Remove a user, with what was theirs here (their picture), and say so
-- (`removed`): their sessions and their place in rooms go with them.
removeUser :: MonadUsers m => AuthId -> m ()
removeUser aid = do
  state <- userState
  atomically (modifyTVar' state.users (map_delete aid))
  liftIO ((state.store.collection Users).delete (authIdKey aid))
  Avatar.remove aid
  liftIO (state.events.removed aid)


hashPassword :: MonadIO m => Text -> m PasswordHash
hashPassword p = liftIO do
  BCrypt.hashPasswordUsingPolicy BCrypt.slowerBcryptHashingPolicy (txt_encode p)
    >>= maybe (throwIO (userError "can't hash the password")) (pure . PasswordHash)


-- | Is this the password noodleOS keeps for a user an admin made? (One made
-- through an auth plugin has none here: see NoodleOS.Auth.Method.)
checkPassword :: Users -> Text -> Text -> Bool
checkPassword users name password =
  case map_lookup (passwordUserId name) users >>= (.password) of
    Just (PasswordHash h) -> BCrypt.validatePassword h (txt_encode password)
    Nothing               -> False


-- | Who someone is here, whom an auth plugin vouches for (they signed in
-- where it sent them): the user an admin made for their email, through that
-- plugin if it was said which. Left why they aren't let in.
--
-- That the email is theirs is the plugin's word (it checked the provider's
-- token, and that the provider checked the email: NoodleOS.Auth.Plugin).
-- Who exists here, and what they may do, is still only noodleOS's to say.
vouchedSignIn :: Users -> Vouched -> Either String AuthId
vouchedSignIn users vouched = do
  email <- maybe (Left "Your sign-in gave no email address") (Right . txt_toLower . txt_strip) vouched.email
  let aid    = emailUserId email
      isUser = case map_lookup aid users of
        Just u  -> isJust u.email && maybe True (== vouched.by) u.provider
        Nothing -> False
  unless isUser (Left ("No account for " <> txt_unpack email <> ": ask an admin to add you"))
  Right aid


-- | May this admin change or remove that user (`stays`: they're still an
-- admin afterwards)? Left why not.
--
-- Admins manage everyone who isn't one, and themselves. Another admin is
-- changed or removed only by root: the admin made with the setup secret, so
-- the first one. Otherwise any admin could unseat the rest, or take one over
-- with a new password. Root doesn't step down or remove themselves: there's
-- always one left.
mayChange :: Users -> AuthId -> AuthId -> Bool -> Either String ()
mayChange users actor target stays
  | not (is (.admin) target)                           = Right ()
  | actor == target && is (.isRoot) target && not stays = Left "You're root: that stays"
  | actor == target || is (.isRoot) actor               = Right ()
  | otherwise                                          = Left "Only root changes or removes another admin"
  where is what aid = maybe False what (map_lookup aid users)
