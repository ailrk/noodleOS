-- | Signing in to Google in a browser: the OAuth flow with PKCE, which ends
-- in an `authorized_user` credential (a refresh token) for a target to use.
--
-- Two ways to it. From noodleOS, an admin clicks the target: the plugin gives
-- the address to sign in at (`authorizeUrl`), Google sends the browser back
-- to noodleOS, and the plugin trades what came back for the credential
-- (`exchange`), which noodleOS keeps. Or `noodleos-gdrive login`, from a
-- terminal: a one-off server on 127.0.0.1 receives Google's redirect, and
-- the credential is saved to a file.
module NoodleOS.GDrive.Login
  ( Client(..)
  , readClient
  , clientFrom
  , driveScope
  , googleSignIn
  , authorizeUrl
  , exchange
  , login
  ) where

import Control.Exception (bracket)
import Data.Aeson (Value, object, (.:), (.:?), (.=), withObject)
import Data.Aeson qualified as Aeson
import Data.Aeson.Types (Parser, parseEither)
import Data.ByteString (ByteString)
import Data.ByteString qualified as BS
import Data.ByteString.Char8 qualified as BC
import Data.ByteString.Lazy qualified as LBS
import Data.Text (Text)
import Data.Text qualified as T
import Data.Text.Encoding qualified as TE
import NoodleOS.OAuth.SignIn (SignIn, newSignIn)
import NoodleOS.OAuth.SignIn qualified as SignIn
import NoodleOS.OAuth.Tokens (Granted(..))
import Network.HTTP.Client (Manager)
import Network.HTTP.Types (parseQuery)
import Network.Socket
import Network.Socket.ByteString (recv, sendAll)
import System.Exit (exitFailure)
import System.IO (hPutStrLn, stderr)
import System.Posix.Files (ownerReadMode, ownerWriteMode, setFileMode, unionFileModes)


-- | An OAuth client, from the Cloud console.
data Client = Client { clientId :: Text, clientSecret :: Text }


-- | The client from the JSON the console downloads ({"installed": {...}}, or "web").
clientFrom :: LBS.ByteString -> Maybe Client
clientFrom bytes = Aeson.decode bytes >>= either (const Nothing) Just . parseEither parser
  where
    parser :: Value -> Parser Client
    parser = withObject "client" \o -> do
      inner <- o .:? "installed" >>= maybe (o .: "web") pure
      withObject "installed" (\i -> Client <$> i .: "client_id" <*> i .: "client_secret") inner


readClient :: FilePath -> IO Client
readClient path = LBS.readFile path >>= maybe
  (die' (path <> " isn't an OAuth client file (Cloud console → Credentials → OAuth client → Desktop app → Download JSON)")) pure . clientFrom


driveScope :: Text
driveScope = "https://www.googleapis.com/auth/drive"


-- | Where Google signs people in, and where it trades a code for tokens.
googleSignIn :: (String, String)
googleSignIn = ("https://accounts.google.com/o/oauth2/v2/auth", "https://oauth2.googleapis.com/token")


-- | The address to sign in at; Google sends the browser to `redirect` after.
authorizeUrl :: String -> Client -> ByteString -> SignIn -> ByteString
authorizeUrl at client redirect signIn = SignIn.authorizeUrl at (TE.encodeUtf8 client.clientId) redirect signIn
  [ ("scope", TE.encodeUtf8 driveScope), ("access_type", "offline"), ("prompt", "consent") ]


-- | What Google sent back to the redirect (its query), traded for the
-- credential: an `authorized_user`, as NoodleOS.OAuth.Google reads. Left why not.
exchange :: Manager -> String -> Client -> ByteString -> SignIn -> [(ByteString, Maybe ByteString)] -> IO (Either String Value)
exchange manager tokenUrl client redirect signIn query =
  (>>= credential) <$> SignIn.exchange manager "Google" tokenUrl
    [ ("client_id", TE.encodeUtf8 client.clientId), ("client_secret", TE.encodeUtf8 client.clientSecret) ] redirect signIn query
  where
    credential granted = case granted.refresh of
      Just refresh -> Right (object
        [ "type" .= ("authorized_user" :: Text), "client_id" .= client.clientId, "client_secret" .= client.clientSecret
        , "refresh_token" .= refresh, "token_uri" .= T.pack tokenUrl ])
      Nothing -> Left "Google gave no refresh token (remove noodleOS's access at myaccount.google.com/permissions and try again)"


-- | `noodleos-gdrive login`: sign in from a terminal, saving the credential to a file.
login :: Manager -> Client -> FilePath -> IO ()
login manager client out = do
  signIn <- newSignIn
  let (authUrl, tokenUrl) = googleSignIn
  bracket listener close \sock -> do
    port <- socketPort sock
    let redirect = "http://127.0.0.1:" <> BC.pack (show port)
    putStrLn "Open this in a browser on this machine, and allow access:\n"
    BC.putStrLn (authorizeUrl authUrl client redirect signIn)
    putStrLn "\n(Signing in from another machine? Forward the port first: ssh -L <port>:127.0.0.1:<port> …)"
    query <- receiveRedirect sock
    credential <- exchange manager tokenUrl client redirect signIn query >>= either die' pure
    LBS.writeFile out (Aeson.encode credential)
    setFileMode out (ownerReadMode `unionFileModes` ownerWriteMode)
    putStrLn ("\nSaved " <> out <> ". Use it in a target:\n\n[[target]]\ntype        = \"gdrive\"\ncredentials = \"" <> out <> "\"")
  where
    listener = do
      sock <- socket AF_INET Stream defaultProtocol
      bind sock (SockAddrInet 0 (tupleToHostAddress (127, 0, 0, 1)))
      listen sock 4
      pure sock

    -- The browser's request to the redirect: GET /?code=…&state=… HTTP/1.1
    receiveRedirect sock = do
      (conn, _) <- accept sock
      request <- readHead conn ""
      let target = case BC.words (BC.takeWhile (/= '\r') request) of
            (_ : t : _) -> t
            _           -> ""
          query = parseQuery (BC.drop 1 (BC.dropWhile (/= '?') target))
      if null query || BC.isPrefixOf "/favicon" target
        then close conn >> receiveRedirect sock
        else do
          sendAll conn (BC.unlines
            [ "HTTP/1.1 200 OK", "Content-Type: text/html; charset=utf-8", "Connection: close", ""
            , "<!doctype html><title>noodleOS</title><p style='font:16px system-ui;margin:3em'>Done: you can close this tab and go back to the terminal." ])
          close conn
          pure query

    readHead conn acc
      | "\r\n\r\n" `BS.isInfixOf` acc || BS.length acc > 16384 = pure acc
      | otherwise = do
          more <- recv conn 4096
          if BS.null more then pure acc else readHead conn (acc <> more)


die' :: String -> IO a
die' msg = hPutStrLn stderr ("noodleos-gdrive: " <> msg) >> exitFailure


