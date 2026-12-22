-- | The htpasswd auth plugin: its hashes against ones other programs made
-- (openssl, libxcrypt), and whose a password is by a file's lines.
module Main (main) where

import Control.Exception (SomeException, try)
import NoodleOS.AuthPlugin.Htpasswd qualified as Htpasswd
import System.Directory (getTemporaryDirectory, removeFile)
import System.FilePath ((</>))
import Test.Hspec


main :: IO ()
main = hspec do
  describe "an htpasswd file" do
    it "knows a password by Apache's MD5, as openssl makes it" do
      Htpasswd.apr1 "pw-ann" "Hl8KqWbT" `shouldBe` "$apr1$Hl8KqWbT$qopGKk0/hySIAo7WoD8CR."
      Htpasswd.apr1 "a much longer password, of more than sixteen bytes" "ab" `shouldBe` "$apr1$ab$/IHfw/oIqxUlQLA0YEmiq/"
    it "knows a password by bcrypt (as libxcrypt makes it), by Apache's MD5, and by SHA-1; not one kept any other way" do
      Htpasswd.matches "pw-ann" "$2b$04$abcdefghijklmnopqrstuuGeRGuIxuhcrTBrfqo/EThgG8D06RxLm" `shouldBe` True
      Htpasswd.matches "pw-anm" "$2b$04$abcdefghijklmnopqrstuuGeRGuIxuhcrTBrfqo/EThgG8D06RxLm" `shouldBe` False
      Htpasswd.matches "pw-ann" "$2y$04$abcdefghijklmnopqrstuuGeRGuIxuhcrTBrfqo/EThgG8D06RxLm" `shouldBe` True
      Htpasswd.matches "pw-ann" "$apr1$Hl8KqWbT$qopGKk0/hySIAo7WoD8CR." `shouldBe` True
      Htpasswd.matches "pw-anm" "$apr1$Hl8KqWbT$qopGKk0/hySIAo7WoD8CR." `shouldBe` False
      Htpasswd.matches "pw-ann" "{SHA}/0fGXbQR56Q0gyxrwOIUVeahSO8=" `shouldBe` True
      Htpasswd.matches "pw-ann" "pw-ann" `shouldBe` False
      Htpasswd.matches "pw-ann" "" `shouldBe` False
    it "says whose a password is: the person's on any of their lines, nobody else's" do
      tmp <- getTemporaryDirectory
      let file = tmp </> "noodleos-auth-test.htpasswd"
      writeFile file $ unlines
        [ "# who may come in"
        , "ann:$apr1$Hl8KqWbT$qopGKk0/hySIAo7WoD8CR."
        , "bob:{SHA}/0fGXbQR56Q0gyxrwOIUVeahSO8=\r"
        , "cy:pw-ann"
        , "ann:$2b$04$abcdefghijklmnopqrstuuGeRGuIxuhcrTBrfqo/EThgG8D06RxLm"
        , "an:$apr1$ab$/IHfw/oIqxUlQLA0YEmiq/"
        ]
      Htpasswd.isPasswordOf file "ann" "pw-ann"   `shouldReturn` True
      Htpasswd.isPasswordOf file "bob" "pw-ann"   `shouldReturn` True
      Htpasswd.isPasswordOf file "ann" "wrong"    `shouldReturn` False
      Htpasswd.isPasswordOf file "cy" "pw-ann"    `shouldReturn` False
      Htpasswd.isPasswordOf file "an" "pw-ann"    `shouldReturn` False
      Htpasswd.isPasswordOf file "nobody" "pw-ann" `shouldReturn` False
      removeFile file
      (try (Htpasswd.isPasswordOf file "ann" "pw-ann") :: IO (Either SomeException Bool)) >>= (`shouldSatisfy` either (const True) (const False))
