-- | Checking a password against an LDAP directory (RFC 4511), spoken here: a
-- password is someone's if the directory lets them sign in ("bind") with it.
--
-- Who that someone is in the directory, their DN, is found one of two ways:
-- written from their name by a pattern ("uid={},ou=people,dc=example,dc=com";
-- Active Directory also takes "{}@example.com"), or searched for: the one
-- entry under a base whose attribute (uid, sAMAccountName, mail) is their
-- name, and which is, if asked, a member of a group.
--
-- A message is BER: a tag, a length, and what the tag says. Only what
-- signing in and searching for one entry take is here.
module NoodleOS.AuthPlugin.Ldap
  ( Directory(..)
  , Security(..)
  , Find(..)
  , isPasswordOf
  , parseUrl
  , escapeDn
  ) where

import Control.Exception (Exception, SomeException, bracket, throwIO, try)
import Control.Monad (unless, when)
import Data.Bits (shiftL, shiftR, (.&.), (.|.))
import Data.ByteString (ByteString)
import Data.ByteString qualified as BS
import Data.Default.Class (def)
import Data.Text (Text)
import Data.Text qualified as T
import Data.Text.Encoding qualified as TE
import Data.Word (Word8)
import Data.X509.CertificateStore (CertificateStore, readCertificateStore)
import Network.Connection
import Network.TLS qualified as TLS
import Network.TLS.Extra.Cipher qualified as TLS
import System.Timeout (timeout)
import System.X509 (getSystemCertificateStore)


-- | How what's said is kept from others on the way.
data Security
  = Plain       -- ^ it isn't: only for a directory on this machine, or a network that's trusted
  | StartTls    -- ^ asked for once connected (ldap://, port 389)
  | Tls         -- ^ from the start (ldaps://, port 636)
  deriving (Show, Eq)

-- | How someone's entry is found from their name.
data Find
  = Pattern Text       -- ^ their DN, with "{}" where the name goes
  | Search
      { base      :: Text
      , attribute :: Text
      , memberOf  :: Maybe Text
      , asWhom    :: Maybe (Text, Text)   -- ^ who searches (a DN and its password); nobody: the directory lets anyone
      }

data Directory = Directory
  { host     :: String
  , port     :: Int
  , security :: Security
  , trusting :: Maybe FilePath     -- ^ the certificates to trust instead of the system's (a directory with a CA of its own)
  , find     :: Find
  }


-- | The directory wouldn't, or couldn't: said to whoever signs in as
-- "couldn't be checked".
newtype LdapError = LdapError String

instance Show LdapError where
  show (LdapError why) = why

instance Exception LdapError


-- | "ldaps://ldap.example.com", "ldap://10.0.0.2:3890": the host, the port, and whether it's TLS from the start.
--
-- >>> parseUrl "ldaps://ldap.example.com"
-- Just ("ldap.example.com",636,True)
--
-- >>> parseUrl "ldap://10.0.0.2:3890/dc=example"
-- Just ("10.0.0.2",3890,False)
--
-- >>> parseUrl "http://example.com"
-- Nothing
parseUrl :: String -> Maybe (String, Int, Bool)
parseUrl url = case break (== ':') url of
  ("ldap", ':' : '/' : '/' : rest)  -> at 389 False rest
  ("ldaps", ':' : '/' : '/' : rest) -> at 636 True rest
  _ -> Nothing
  where
    at standard secure rest = case break (== ':') (takeWhile (/= '/') rest) of
      ("", _)        -> Nothing
      (host, "")     -> Just (host, standard, secure)
      (host, _ : p) | [(port, "")] <- reads p -> Just (host, port, secure)
      _ -> Nothing


-- | Is this the password the directory has for that name? No password is
-- nobody's: a directory takes a sign-in with none as "anyone", and says yes.
isPasswordOf :: Directory -> Text -> Text -> IO Bool
isPasswordOf directory name password
  | T.null name || T.null password = pure False
  | otherwise = do
      answered <- timeout (20 * 1000000) $ connected directory \conn -> case directory.find of
        Pattern pattern' -> signsIn conn 1 (T.replace "{}" (escapeDn name) pattern') password
        Search { base, attribute, memberOf, asWhom } -> do
          forM_' asWhom \(dn, secret) -> do
            ok <- signsIn conn 1 dn secret
            unless ok (throwIO (LdapError "the directory refused the account noodleOS searches it with"))
          found <- search conn 2 base ([ (attribute, name) ] <> [ ("memberOf", group) | Just group <- [memberOf] ])
          case found of
            [dn] -> signsIn conn 3 dn password
            -- Nobody by that name (or not in the group): not theirs. More than one: nobody's.
            _    -> pure False
      maybe (throwIO (LdapError "the directory doesn't answer")) pure answered
  where forM_' m f = maybe (pure ()) f m


------------------------------------------------------------
-- Connecting

connected :: Directory -> (Connection -> IO a) -> IO a
connected directory k = do
  context <- initConnectionContext
  trusted <- maybe getSystemCertificateStore (\file -> readCertificateStore file >>= maybe (throwIO (LdapError ("no certificates in " <> file))) pure) directory.trusting
  let tls = TLSSettings (clientParams directory.host trusted)
      params = ConnectionParams { connectionHostname = directory.host, connectionPort = fromIntegral directory.port
                                , connectionUseSecure = if directory.security == Tls then Just tls else Nothing, connectionUseSocks = Nothing }
  bracket (connectTo context params) close' \conn -> do
    when (directory.security == StartTls) do
      -- "Start TLS" (RFC 4511, 4.14): asked in the clear, and from the answer on nothing is.
      send conn 0 (ber 0x77 (ber 0x80 "1.3.6.1.4.1.1466.20037"))
      (tag, result) <- receive conn
      unless (tag == 0x78 && resultCode result == Just 0) (throwIO (LdapError "the directory won't start TLS"))
      connectionSetSecure context conn tls
    k conn
  where
    -- (Said goodbye to first: "unbind". A connection that's gone can't be told.)
    close' conn = do
      _ <- try (send conn 9 (ber 0x42 "")) :: IO (Either SomeException ())
      connectionClose conn


-- | A TLS client's settings: the server is who its certificate says, signed
-- by someone trusted, and it's for this host.
clientParams :: String -> CertificateStore -> TLS.ClientParams
clientParams host trusted = (TLS.defaultParamsClient host "")
  { TLS.clientShared    = def { TLS.sharedCAStore = trusted }
  , TLS.clientSupported = def { TLS.supportedCiphers = TLS.ciphersuite_default }
  }


------------------------------------------------------------
-- Requests

-- | Sign in ("bind") as a DN with a password: whether the directory takes
-- it. It not taking it for any reason but the password (the account is
-- locked, the directory is unwilling) is an error, not a no.
signsIn :: Connection -> Int -> Text -> Text -> IO Bool
signsIn conn messageId dn password = do
  send conn messageId (ber 0x60 (integer 3 <> octets (TE.encodeUtf8 dn) <> ber 0x80 (TE.encodeUtf8 password)))
  (tag, result) <- receive conn
  case (tag, resultCode result) of
    (0x61, Just 0)  -> pure True
    (0x61, Just 49) -> pure False     -- invalidCredentials
    (0x61, Just 32) -> pure False     -- noSuchObject: nobody by that DN
    (0x61, Just 34) -> pure False     -- invalidDNSyntax: a name no DN can be made of
    (0x61, Just n)  -> throwIO (LdapError ("the directory won't sign that account in (LDAP result " <> show n <> ")"))
    _               -> throwIO (LdapError "the directory answered a sign-in with something else")


-- | The DNs of the entries under a base (anywhere under it) that have all of
-- these attribute values. At most two are asked for: one is who's wanted,
-- two is one too many.
search :: Connection -> Int -> Text -> [(Text, Text)] -> IO [Text]
search conn messageId base wanted = do
  send conn messageId $ ber 0x63 $
    octets (TE.encodeUtf8 base) <> enumerated 2 <> enumerated 0 <> integer 2 <> integer 10 <> ber 0x01 "\0"
    <> filterOf [ ber 0xa3 (octets (TE.encodeUtf8 a) <> octets (TE.encodeUtf8 v)) | (a, v) <- wanted ]
    <> ber 0x30 (octets "1.1")          -- no attributes: the DN is all that's wanted
  entries []
  where
    filterOf [one] = one
    filterOf many  = ber 0xa0 (BS.concat many)
    entries found = receive conn >>= \case
      (0x64, entry) | Just (dn, _) <- element entry -> entries (TE.decodeUtf8Lenient (snd dn) : found)
      (0x73, _) -> entries found                       -- a pointer to another directory: not followed
      (0x65, result) -> case resultCode result of
        Just 0  -> pure (reverse found)
        Just 4  -> pure (reverse found)                -- "more than you asked for": two is enough to know
        Just 32 -> throwIO (LdapError "the directory has nothing at the base it's searched from")
        Just n  -> throwIO (LdapError ("the directory won't be searched (LDAP result " <> show n <> ")"))
        Nothing -> throwIO (LdapError "the directory answered a search oddly")
      _ -> throwIO (LdapError "the directory answered a search with something else")


-- | A request: its number, and what's asked.
send :: Connection -> Int -> ByteString -> IO ()
send conn messageId operation = connectionPut conn (ber 0x30 (integer messageId <> operation))


-- | The next answer: what it is (its tag), and what it says.
receive :: Connection -> IO (Word8, ByteString)
receive conn = do
  message <- snd <$> readElement
  maybe (throwIO (LdapError "the directory answered with something that isn't LDAP")) pure do
    (_, afterId) <- element message
    ((tag, contents), _) <- element afterId
    pure (tag, contents)
  where
    -- A tag, a length (short, or the long form: how many bytes of length, then those), and that many bytes.
    readElement = do
      header <- connectionGetExact conn 2
      let (tag, first) = (BS.index header 0, fromIntegral (BS.index header 1) :: Int)
      len <- if first < 0x80 then pure first else do
        when (first - 0x80 > 4) (throwIO (LdapError "the directory answered with something too big"))
        BS.foldl' (\acc b -> acc `shiftL` 8 .|. fromIntegral b) 0 <$> connectionGetExact conn (first - 0x80)
      when (len > 4 * 1024 * 1024) (throwIO (LdapError "the directory answered with something too big"))
      (tag,) <$> connectionGetExact conn len


-- | What an answer's result is: LDAPResult starts with its code.
resultCode :: ByteString -> Maybe Int
resultCode result = do
  ((tag, code), _) <- element result
  if tag == 0x0a then Just (BS.foldl' (\acc b -> acc `shiftL` 8 .|. fromIntegral b) 0 code) else Nothing


------------------------------------------------------------
-- BER

-- | A tag, the length of what follows, and that.
ber :: Word8 -> ByteString -> ByteString
ber tag contents = BS.singleton tag <> len <> contents
  where
    n = BS.length contents
    bytesOf 0 = []
    bytesOf m = bytesOf (m `shiftR` 8) <> [fromIntegral (m .&. 0xff)]
    len | n < 0x80  = BS.singleton (fromIntegral n)
        | otherwise = let bs = bytesOf n in BS.pack (0x80 + fromIntegral (length bs) : bs)

octets :: ByteString -> ByteString
octets = ber 0x04

-- | A small number that isn't negative.
integer, enumerated :: Int -> ByteString
integer    = ber 0x02 . small
enumerated = ber 0x0a . small

small :: Int -> ByteString
small n | n < 0x80  = BS.singleton (fromIntegral n)
        | otherwise = BS.pack [fromIntegral (n `shiftR` 8), fromIntegral (n .&. 0xff)]

-- | The first element of some bytes (its tag and contents), and what's after it.
element :: ByteString -> Maybe ((Word8, ByteString), ByteString)
element bytes = do
  (tag, afterTag) <- BS.uncons bytes
  (first, afterFirst) <- BS.uncons afterTag
  (len, body) <- if first < 0x80 then Just (fromIntegral first, afterFirst) else do
    let count = fromIntegral first - 0x80
    if count > 4 || BS.length afterFirst < count then Nothing else
      Just (BS.foldl' (\acc b -> acc `shiftL` 8 .|. fromIntegral b) 0 (BS.take count afterFirst), BS.drop count afterFirst)
  if BS.length body < len then Nothing else Just ((tag, BS.take len body), BS.drop len body)


-- | A name as part of a DN (RFC 4514): what would mean something there is
-- escaped, so a name can't be more than a name.
--
-- >>> :set -XOverloadedStrings
-- >>> escapeDn "ann"
-- "ann"
--
-- A name written to become someone else's entry stays one odd name:
--
-- >>> escapeDn "ann,ou=admins"
-- "ann\\,ou\\=admins"
--
-- >>> escapeDn " #first and last "
-- "\\ #first and last\\ "
escapeDn :: Text -> Text
escapeDn name = edges (T.concatMap inner name)
  where
    inner ch | ch `elem` (",+\"\\<>;=" :: String) = T.pack ['\\', ch]
             | ch == '\0' = "\\00"
             | otherwise = T.singleton ch
    edges t = leading (if " " `T.isSuffixOf` t then T.dropEnd 1 t <> "\\ " else t)
    leading t = case T.uncons t of
      Just (ch, _) | ch == ' ' || ch == '#' -> "\\" <> t
      _ -> t
