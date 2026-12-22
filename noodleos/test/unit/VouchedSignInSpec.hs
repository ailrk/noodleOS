-- | Who someone is here, whom an auth plugin vouches for (they signed in
-- where it sent them): NoodleOS.Users.vouchedSignIn. The plugin's part (that
-- the provider said so, of an email it checked) is the plugin's to test
-- (plugins/auth/oidc); this is noodleOS's: who exists, and through what.
module VouchedSignInSpec (spec) where

import NoodleOS.Prelude
import Data.Aeson (Value(..))
import NoodleOS.Access.Types qualified as Access
import NoodleOS.Auth.Types (Vouched(..))
import NoodleOS.Users (emailUserId, passwordUserId, vouchedSignIn)
import Test.Hspec


-- | Vouched for by the plugin "work", with these claims.
vouched :: [(Text, Value)] -> Vouched
vouched claims = Vouched { by = "work", claims = map_fromList claims }

user :: Maybe Text -> Access.User
user through = Access.User { name = "Ann", email = Just "ann@example.com", provider = through, password = Nothing, admin = False, isRoot = False, grants = [] }

usersWith :: Access.User -> Access.Users
usersWith u = map_fromList [(emailUserId "ann@example.com", u)]


spec :: Spec
spec = describe "Signing in elsewhere, through an auth plugin" do
  let accepted = either (const False) (const True)

  it "a user an admin added, by their email, comes in as that user" do
    vouchedSignIn (usersWith (user Nothing)) (vouched [("email", String "Ann@Example.com ")])
      `shouldBe` Right (emailUserId "ann@example.com")

  it "an email no one made a user for is refused; so is a sign-in that names none" do
    accepted (vouchedSignIn mempty (vouched [("email", String "stranger@example.com")])) `shouldBe` False
    accepted (vouchedSignIn (usersWith (user Nothing)) (vouched [("name", String "Ann")])) `shouldBe` False
    accepted (vouchedSignIn (usersWith (user Nothing)) (vouched [("email", String "")])) `shouldBe` False

  it "a user added for one plugin can't come in through another with the same email" do
    let users = usersWith (user (Just "work"))
    accepted (vouchedSignIn users (vouched [("email", String "ann@example.com")])) `shouldBe` True
    accepted (vouchedSignIn users (vouched [("email", String "ann@example.com")]) { by = "social" }) `shouldBe` False

  it "an email doesn't make someone a user who signs in with a password" do
    -- Someone whose *name* is an email, checked by a password plugin called "work": not who the email signs in as.
    let named = (user (Just "work")) { Access.name = "ann@example.com", Access.email = Nothing }
        users = map_fromList [(passwordUserId "ann@example.com", named), (emailUserId "ann@example.com", named)]
    accepted (vouchedSignIn users (vouched [("email", String "ann@example.com")])) `shouldBe` False
