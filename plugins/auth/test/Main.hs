-- | The auth plugins: htpasswd's hashes against ones other programs made
-- (openssl, libxcrypt), and LDAP against OpenLDAP's own server, where there
-- is one (`slapd`, with `ldapadd` and `openssl` on the PATH): run here on
-- ports of its own, in the clear and with a certificate made for the tests.
module Main (main) where

import Control.Concurrent (threadDelay)
import Control.Exception (SomeException, bracket, onException, try)
import Control.Monad (void)
import Data.Aeson (Value(..), object, (.=))
import Data.Aeson.Key qualified as Key
import Data.Aeson.KeyMap qualified as KeyMap
import Data.IORef
import Data.Text (Text)
import Network.Socket qualified as Socket
import NoodleOS.AuthPlugin.Htpasswd qualified as Htpasswd
import NoodleOS.AuthPlugin.Ldap
import NoodleOS.AuthPlugin.Serve (answering)
import NoodleOS.Sidecar.Plugin (Call(..), Plugin(..))
import System.Directory
import System.FilePath (takeDirectory, (</>))
import System.Exit (ExitCode(..))
import System.IO (IOMode(..), hClose, openFile)
import System.Process
import Test.Hspec


main :: IO ()
main = do
  programs <- (,,) <$> slapd <*> findExecutable "ldapadd" <*> findExecutable "openssl"
  case programs of
    (Just server, Just ldapadd, Just openssl) -> withDirectory server ldapadd openssl \d -> hspec (onPaper >> ldap d)
    _ -> putStrLn "no slapd here: LDAP is tested only on paper" >> hspec onPaper
  where
    -- (It isn't among the programs one runs oneself: it's beside them.)
    slapd = findExecutable "slapd" >>= \case
      Just found -> pure (Just found)
      Nothing    -> findExecutable "slapcat" >>= \case
        Just beside -> let there = takeDirectory (takeDirectory beside) </> "libexec" </> "slapd"
                       in (\is -> if is then Just there else Nothing) <$> doesFileExist there
        Nothing -> pure Nothing


------------------------------------------------------------

onPaper :: Spec
onPaper = do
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

  describe "an auth plugin" do
    it "says it's one, and answers only yes or no; no name or no password is a no it doesn't ask about" do
      asked <- newIORef (0 :: Int)
      let plugin = answering "Somewhere" "bx-id-card" \name password -> modifyIORef' asked (+ 1) >> pure (name == "ann" && password == "pw-ann")
          verify :: Text -> Text -> IO Value
          verify name password = plugin.handle Call { method = "verify", params = object [ "username" .= name, "password" .= password ], send = \_ -> pure (), receive = pure Nothing }
          field k = \case { Object o -> KeyMap.lookup (Key.fromText k) o; _ -> Nothing }
      field "kind" plugin.manifest `shouldBe` Just (String "auth")
      verify "ann" "pw-ann" `shouldReturn` object [ "ok" .= True ]
      verify "ann" "nope"   `shouldReturn` object [ "ok" .= False ]
      verify "ann" ""       `shouldReturn` object [ "ok" .= False ]
      verify "" "pw-ann"    `shouldReturn` object [ "ok" .= False ]
      readIORef asked `shouldReturn` 2

  describe "LDAP, on paper" do
    it "reads where a directory is" do
      parseUrl "ldaps://ldap.example.com"   `shouldBe` Just ("ldap.example.com", 636, True)
      parseUrl "ldap://10.0.0.2:3890"       `shouldBe` Just ("10.0.0.2", 3890, False)
      parseUrl "ldap://ldap.example.com/"   `shouldBe` Just ("ldap.example.com", 389, False)
      parseUrl "https://ldap.example.com"   `shouldBe` Nothing
      parseUrl "ldap://"                    `shouldBe` Nothing
    it "keeps a name a name, in a DN" do
      escapeDn "ann"                        `shouldBe` "ann"
      escapeDn "ann,ou=admins"              `shouldBe` "ann\\,ou\\=admins"
      escapeDn " #a+b\\c "                  `shouldBe` "\\ #a\\+b\\\\c\\ "
      escapeDn "#1"                         `shouldBe` "\\#1"


------------------------------------------------------------

-- | A directory running: where, and the certificate authority its certificate is by.
data Running = Running { plain :: Int, secure :: Int, ca :: FilePath }


-- | dc=example,dc=com, with ann, bob and (twice by one mail address) cy and
-- dee under ou=people; ann is in the group "files".
withDirectory :: FilePath -> FilePath -> FilePath -> (Running -> IO a) -> IO a
withDirectory server ldapadd openssl k = do
  plain  <- freePort
  secure <- freePort
  tmp <- getTemporaryDirectory >>= canonicalizePath
  let home = tmp </> ("nldap" <> show plain)
      schema = takeDirectory (takeDirectory server) </> "etc" </> "schema"
      quiet program args = readProcessWithExitCode program args "" >>= \case
        (ExitSuccess, _, _) -> pure ()
        (_, _, said)        -> fail (program <> ": " <> said)
  removePathForcibly home
  createDirectoryIfMissing True (home </> "db")
  -- A certificate authority of the tests' own, and the server's certificate by it, for "localhost".
  quiet openssl [ "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=noodleOS test CA", "-keyout", home </> "ca.key", "-out", home </> "ca.pem" ]
  quiet openssl [ "req", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=localhost", "-keyout", home </> "server.key", "-out", home </> "server.csr" ]
  writeFile (home </> "san") "subjectAltName=DNS:localhost\n"
  quiet openssl [ "x509", "-req", "-in", home </> "server.csr", "-CA", home </> "ca.pem", "-CAkey", home </> "ca.key", "-CAcreateserial", "-days", "2", "-extfile", home </> "san", "-out", home </> "server.pem" ]
  writeFile (home </> "slapd.conf") $ unlines
    [ "include " <> schema </> "core.schema"
    , "include " <> schema </> "cosine.schema"
    , "include " <> schema </> "inetorgperson.schema"
    , "pidfile " <> home </> "slapd.pid"
    , "TLSCACertificateFile " <> home </> "ca.pem"
    , "TLSCertificateFile " <> home </> "server.pem"
    , "TLSCertificateKeyFile " <> home </> "server.key"
    , "database mdb"
    , "maxsize 16777216"
    , "directory " <> home </> "db"
    , "suffix \"dc=example,dc=com\""
    , "rootdn \"cn=admin,dc=example,dc=com\""
    , "rootpw secret"
    , "overlay memberof"
    ]
  writeFile (home </> "people.ldif") $ unlines $
    [ "dn: dc=example,dc=com", "objectClass: dcObject", "objectClass: organization", "dc: example", "o: Example", ""
    , "dn: ou=people,dc=example,dc=com", "objectClass: organizationalUnit", "ou: people", ""
    , "dn: ou=groups,dc=example,dc=com", "objectClass: organizationalUnit", "ou: groups", "" ]
    <> concat [ [ "dn: uid=" <> uid <> ",ou=people,dc=example,dc=com", "objectClass: inetOrgPerson", "uid: " <> uid, "cn: " <> uid, "sn: " <> uid
                , "mail: " <> mail, "userPassword: pw-" <> uid, "" ]
              | (uid, mail) <- [ ("ann", "ann@example.com"), ("bob", "bob@example.com"), ("cy", "shared@example.com"), ("dee", "shared@example.com") ] ]
    <> [ "dn: cn=files,ou=groups,dc=example,dc=com", "objectClass: groupOfNames", "cn: files", "member: uid=ann,ou=people,dc=example,dc=com", "" ]
  out <- openFile (home </> "log") WriteMode
  let urls = "ldap://localhost:" <> show plain <> "/ ldaps://localhost:" <> show secure <> "/"
      start = createProcess (proc server [ "-f", home </> "slapd.conf", "-h", urls, "-d", "0" ]) { std_out = UseHandle out, std_err = UseHandle out, create_group = True }
      stop (_, _, _, ph) = terminateProcess ph >> void (waitForProcess ph) >> hClose out >> removePathForcibly home
  bracket start stop \_ -> do
    -- (If it won't start, what it said is why.)
    listening plain (300 :: Int) `onException` (readFile (home </> "log") >>= putStrLn)
    quiet ldapadd [ "-x", "-H", "ldap://localhost:" <> show plain, "-D", "cn=admin,dc=example,dc=com", "-w", "secret", "-f", home </> "people.ldif" ]
    k Running { plain, secure, ca = home </> "ca.pem" }
  where
    freePort = bracket (Socket.socket Socket.AF_INET Socket.Stream Socket.defaultProtocol) Socket.close \s -> do
      Socket.bind s (Socket.SockAddrInet 0 (Socket.tupleToHostAddress (127, 0, 0, 1)))
      fromIntegral <$> Socket.socketPort s
    listening port n = do
      r <- try $ bracket (Socket.socket Socket.AF_INET Socket.Stream Socket.defaultProtocol) Socket.close \s ->
        Socket.connect s (Socket.SockAddrInet (fromIntegral port) (Socket.tupleToHostAddress (127, 0, 0, 1)))
      case r of
        Right () -> pure ()
        Left (_ :: SomeException) | n > 0 -> threadDelay 100000 >> listening port (n - 1)
                                  | otherwise -> fail "slapd didn't start"


ldap :: Running -> Spec
ldap d = describe "a directory" do
  let people = "ou=people,dc=example,dc=com"
      at security = Directory { host = "localhost", port = if security == Tls then d.secure else d.plain, security, trusting = Just d.ca, find = Pattern ("uid={}," <> people) }
      byPattern = at Plain
      searching = (at Plain) { find = Search { base = "dc=example,dc=com", attribute = "uid", memberOf = Nothing, asWhom = Nothing } }
      fails :: IO Bool -> IO ()
      fails check = (try check :: IO (Either SomeException Bool)) >>= (`shouldSatisfy` either (const True) (const False))

  it "takes someone's own password, by a DN written from their name; not another's, not a wrong one, not none" do
    isPasswordOf byPattern "ann" "pw-ann" `shouldReturn` True
    isPasswordOf byPattern "ann" "pw-bob" `shouldReturn` False
    isPasswordOf byPattern "bob" "pw-bob" `shouldReturn` True
    isPasswordOf byPattern "nobody" "pw-ann" `shouldReturn` False
    -- (No password: the directory itself would say yes, to "anyone".)
    isPasswordOf byPattern "ann" "" `shouldReturn` False
    isPasswordOf byPattern "" "pw-ann" `shouldReturn` False
  it "takes a name for a name: one can't be made into someone else's entry" do
    isPasswordOf byPattern "nobody,ou=nowhere+uid=ann" "pw-ann" `shouldReturn` False
    isPasswordOf byPattern "ann,ou=people,dc=example,dc=com\0" "pw-ann" `shouldReturn` False
    isPasswordOf searching "*" "pw-ann" `shouldReturn` False
    isPasswordOf searching "ann)(uid=*" "pw-ann" `shouldReturn` False
  it "finds someone's entry by searching: by uid, by another attribute, as an account that may search" do
    isPasswordOf searching "ann" "pw-ann" `shouldReturn` True
    isPasswordOf searching "ann" "wrong"  `shouldReturn` False
    isPasswordOf searching "nobody" "pw-ann" `shouldReturn` False
    let by attribute asWhom = searching { find = Search { base = "dc=example,dc=com", attribute, memberOf = Nothing, asWhom } }
    isPasswordOf (by "mail" Nothing) "bob@example.com" "pw-bob" `shouldReturn` True
    isPasswordOf (by "uid" (Just ("cn=admin,dc=example,dc=com", "secret"))) "bob" "pw-bob" `shouldReturn` True
    -- An account that can't search is a fault to say, not a no to whoever signs in.
    fails (isPasswordOf (by "uid" (Just ("cn=admin,dc=example,dc=com", "wrong"))) "bob" "pw-bob")
    fails (isPasswordOf searching { find = Search { base = "dc=nowhere,dc=com", attribute = "uid", memberOf = Nothing, asWhom = Nothing } } "ann" "pw-ann")
  it "takes nobody where two have the name" do
    let byMail = searching { find = Search { base = "dc=example,dc=com", attribute = "mail", memberOf = Nothing, asWhom = Nothing } }
    isPasswordOf byMail "shared@example.com" "pw-cy"  `shouldReturn` False
    isPasswordOf byMail "shared@example.com" "pw-dee" `shouldReturn` False
  it "takes only members of a group, where one is named" do
    let members = searching { find = Search { base = "dc=example,dc=com", attribute = "uid", memberOf = Just "cn=files,ou=groups,dc=example,dc=com", asWhom = Nothing } }
    isPasswordOf members "ann" "pw-ann" `shouldReturn` True
    isPasswordOf members "bob" "pw-bob" `shouldReturn` False
  it "speaks TLS, from the start or asked for, to a server whose certificate it trusts; to no other" do
    isPasswordOf (at Tls) "ann" "pw-ann"      `shouldReturn` True
    isPasswordOf (at Tls) "ann" "wrong"       `shouldReturn` False
    isPasswordOf (at StartTls) "ann" "pw-ann" `shouldReturn` True
    isPasswordOf (at StartTls) { find = searching.find } "bob" "pw-bob" `shouldReturn` True
    -- The system's authorities didn't sign it: no password is sent.
    fails (isPasswordOf (at Tls) { trusting = Nothing } "ann" "pw-ann")
    fails (isPasswordOf (at StartTls) { trusting = Nothing } "ann" "pw-ann")
    -- It's "localhost"'s certificate, not this name's.
    fails (isPasswordOf (at Tls) { host = "127.0.0.1" } "ann" "pw-ann")
  it "says so when the directory isn't there" do
    fails (isPasswordOf byPattern { port = 1 } "ann" "pw-ann")
