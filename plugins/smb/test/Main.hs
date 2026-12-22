{-# LANGUAGE TupleSections #-}
-- | The SMB plugin against Samba's own server, where there is one (`smbd`
-- and `pdbedit` on the PATH): run here on a port of its own, as whoever runs
-- the tests, once speaking SMB 3 and once held to SMB 2.1 (which sign
-- differently). Where there isn't, only what needs no server is tested.
module Main (main) where

import Control.Concurrent (forkIO, threadDelay)
import Control.Exception (SomeException, bracket, evaluate, onException, try)
import Control.Monad (forM, forM_, unless, void, when)
import Data.Aeson (Value(..), object, (.=))
import Data.Aeson.Key qualified as Key
import Data.Aeson.KeyMap qualified as KeyMap
import Data.Aeson.Types (Pair)
import Data.ByteString (ByteString)
import Data.ByteString qualified as BS
import Data.ByteString.Char8 qualified as BC
import Data.IORef
import Data.List (sort)
import Data.Text (Text)
import Network.Socket qualified as Socket
import NoodleOS.SMB.Auth (aesCmac, ntlmV2Hash, signer)
import NoodleOS.SMB.Plugin (Env, newEnv, plugin)
import NoodleOS.Sidecar.Plugin (Call(..), Host(..), Plugin(..), PluginError(..))
import System.Directory
import System.CPUTime (getCPUTime)
import System.Environment (setEnv)
import System.FilePath ((</>))
import System.IO (IOMode(..), hClose, openFile)
import System.Process
import NoodleOS.Sidecar.Contract qualified as Contract
import Test.Hspec
import Test.QuickCheck (withMaxSuccess)


-- | A Samba server running, and the folder it shares as "files".
data Server = Server { port :: Int, folder :: FilePath, user :: String, pid :: Maybe Pid }

data World = World { server :: Server, env :: Env, nudges :: IORef [Text] }


-- | Run smbd for as long as `k` takes, speaking at most this dialect.
withSamba :: FilePath -> FilePath -> String -> (Server -> IO a) -> IO a
withSamba smbd pdbedit dialect k = do
  port <- freePort
  user <- filter (/= '\n') <$> readProcess "id" ["-un"] ""
  tmp  <- getTemporaryDirectory
  -- (A short path: Samba keeps sockets under it, and a socket's path can't be long.)
  let home = tmp </> ("nsmb" <> show port)
      conf = home </> "smb.conf"
  removePathForcibly home
  createDirectoryIfMissing True (home </> "state")
  createDirectoryIfMissing True (home </> "files")
  writeFile conf $ unlines
    [ "[global]"
    , "  server role = standalone"
    , "  smb ports = " <> show port
    , "  bind interfaces only = yes"
    , "  interfaces = 127.0.0.1"
    , "  server max protocol = " <> dialect
    , concat [ "  " <> what <> " = " <> home </> "state\n" | what <- [ "lock directory", "state directory", "cache directory", "pid directory", "private dir" ] ]
    , "  ncalrpc dir = " <> home </> "state" </> "ncalrpc"
    , "  passdb backend = tdbsam:" <> home </> "state" </> "passdb.tdb"
    , "  map to guest = Bad User"
    , "  guest account = " <> user
    , "  load printers = no"
    , "  disable spoolss = yes"
    , "[files]"
    , "  path = " <> home </> "files"
    , "  read only = no"
    , "  force user = " <> user
    , "[open]"
    , "  path = " <> home </> "files"
    , "  read only = yes"
    , "  guest ok = yes"
    ]
  void (readProcess pdbedit [ "-s", conf, "-a", "-u", user, "-t" ] "secret\nsecret\n")
  out <- openFile (home </> "log") WriteMode
  let start = createProcess (proc smbd [ "--foreground", "--no-process-group", "--configfile=" <> conf, "--debug-stdout" ]) { std_out = UseHandle out, std_err = UseHandle out
            , std_in = CreatePipe     -- (it watches its stdin, and goes when that closes: with these tests, at the latest)
            , create_group = True }   -- (stopping, it signals its whole group: one of its own, then)
      stop (_, _, _, ph) = terminateProcess ph >> void (waitForProcess ph) >> hClose out >> removePathForcibly home
  bracket start stop \(_, _, _, ph) -> do
    -- (If it won't start, what it said is why.)
    listening port (300 :: Int) `onException` (readFile (home </> "log") >>= putStrLn . unlines . take 20 . reverse . take 20 . reverse . lines)
    pid <- getPid ph
    k Server { port, folder = home </> "files", user, pid }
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
                                  | otherwise -> fail "smbd didn't start"


-- | The share as it is before each test: docs/ (a.txt, deep/ (b.txt)) and top.txt.
fresh :: Server -> IO World
fresh server = do
  listDirectory server.folder >>= mapM_ (removePathForcibly . (server.folder </>))
  createDirectoryIfMissing True (server.folder </> "docs" </> "deep")
  writeFile (server.folder </> "docs" </> "a.txt") "aaa"
  writeFile (server.folder </> "docs" </> "deep" </> "b.txt") "bbbbb"
  writeFile (server.folder </> "top.txt") "0123456789"
  World server <$> newEnv <*> newIORef []


-- | A request, as noodleOS would send it; what was sent back as bytes, and its answer.
request :: World -> Text -> [Pair] -> [ByteString] -> IO (Either PluginError Value, ByteString)
request w method params upload = do
  sent   <- newIORef ""
  chunks <- newIORef upload
  let call = Call
        { method
        , params  = object (("target" .= ("t1" :: Text)) : params)
        , send    = \b -> modifyIORef' sent (<> b)
        , receive = atomicModifyIORef' chunks \case
            (c : cs) -> (cs, Just c)
            []       -> ([], Nothing)
        }
  r <- try ((plugin w.env Host { changed = \t -> modifyIORef' w.nudges (t :), renewed = \_ _ -> pure () }).handle call)
  (r,) <$> readIORef sent

ok :: World -> Text -> [Pair] -> IO Value
ok w m ps = request w m ps [] >>= either (fail . show) pure . fst

failsWith :: World -> Text -> [Pair] -> IO Text
failsWith w m ps = request w m ps [] >>= either (pure . (.kind)) (fail . ("expected an error, got " <>) . show) . fst

-- | Open the share as the user, with these settings besides.
open :: World -> [Pair] -> IO (Either PluginError Value)
open w more = fst <$> request w "target/open" [ "config" .= object (settings <> more) ] []
  where settings = [ "host" .= ("127.0.0.1" :: Text), "port" .= w.server.port, "share" .= ("files" :: Text), "username" .= w.server.user ]

opened :: Server -> (World -> IO a) -> IO a
opened server k = do
  w <- fresh server
  open w [] >>= either (fail . show) (const (pure ()))
  k w <* request w "target/close" [] []

field :: Text -> Value -> Maybe Value
field k = \case
  Object o -> KeyMap.lookup (Key.fromText k) o
  _        -> Nothing

paths :: Value -> [Text]
paths = \case
  Array xs -> sort [ p | x <- foldr (:) [] xs, Just (String p) <- [field "path" x] ]
  _        -> []

path :: Text -> [Pair]
path p = [ "path" .= p ]

waitFor :: IO Bool -> IO ()
waitFor done = go (100 :: Int)
  where go n = done >>= \yes -> unless yes (if n == 0 then fail "it never happened" else threadDelay 50000 >> go (n - 1))


main :: IO ()
main = do
  setEnv "NOODLEOS_SMB_PASSWORD" "secret"
  programs <- (,) <$> findExecutable "smbd" <*> findExecutable "pdbedit"
  case programs of
    (Just smbd, Just pdbedit) ->
      withSamba smbd pdbedit "SMB3" \smb3 -> withSamba smbd pdbedit "SMB2_10" \smb2 -> hspec (signIn >> against "SMB 3" smb3 >> against "SMB 2.1" smb2)
    _ -> putStrLn "no smbd here: only signing in is tested, on paper" >> hspec signIn


signIn :: Spec
signIn = describe "signing in" do
  it "makes of a password what NTLMv2 says ([MS-NLMP] 4.2.4.1.1)" do
    hex (ntlmV2Hash "Domain" "User" "Password") `shouldBe` "0c868a403bfd7a93a3001ef22ef02e3f"
  -- (Signed with a general-purpose CMAC it cost hundreds of times as much: a megabyte took seconds.)
  it "signing for SMB 3 costs no more than a few times signing for SMB 2.1" do
    let megabyte = BS.replicate (1024 * 1024) 7
        key      = BS.replicate 16 1
        -- The least of a few goes: a busy machine only ever adds. (A packet of its own each go, so none is remembered.)
        cost dialect = fmap minimum $ forM [1 .. 5] \n -> do
          start <- getCPUTime
          _ <- evaluate (BS.length (signer dialect key (BS.cons n megabyte)))
          subtract start <$> getCPUTime
    hmacSha256 <- cost 0x0210
    aesCmac'   <- cost 0x0300
    (fromIntegral aesCmac' / fromIntegral (max 1 hmacSha256) :: Double) `shouldSatisfy` (< 30)
  it "signs with AES-CMAC as RFC 4493 says: nothing, a block, part of one, several" do
    let key = unhex "2b7e151628aed2a6abf7158809cf4f3c"
        message = unhex "6bc1bee22e409f96e93d7e117393172aae2d8a571e03ac9c9eb76fac45af8e5130c81c46a35ce411e5fbc1191a0a52eff69f2445df4f9b17ad2b417be66c3710"
    hex (aesCmac key "")                  `shouldBe` "bb1d6929e95937287fa37d129b756746"
    hex (aesCmac key (BS.take 16 message)) `shouldBe` "070a16b46b4d4144f79bdd9dd04a287c"
    hex (aesCmac key (BS.take 40 message)) `shouldBe` "dfa66747de9ae63030ca32611497c827"
    hex (aesCmac key message)              `shouldBe` "51f0bebf7e3b9d92fc49741779363cfe"
  where
    unhex = BS.pack . pairs
      where pairs (a : b : rest) = fromIntegral (digit a * 16 + digit b) : pairs rest
            pairs _ = []
            digit ch = length (takeWhile (/= ch) "0123456789abcdef")
    hex = concatMap (\b -> [ "0123456789abcdef" !! (fromIntegral b `div` 16), "0123456789abcdef" !! (fromIntegral b `mod` 16) ]) . BS.unpack


against :: String -> Server -> Spec
against dialect server = describe ("a share, speaking " <> dialect) do
  it "does what every storage must: any run of writes, folders, renames, moves and deletes leaves what a map would hold" do
    withMaxSuccess 15 $ Contract.holds True \k -> do
      w <- fresh server
      listDirectory server.folder >>= mapM_ (removePathForcibly . (server.folder </>))
      open w [] >>= either (fail . show) (const (pure ()))
      k (Contract.viaPlugin (request w)) <* request w "target/close" [] []
  it "opens as a user who knows the password; not with a wrong one, nor a share that isn't there" do
    w <- fresh server
    Right v <- open w []
    field "location" v `shouldBe` Just (String "smb://127.0.0.1/files")
    setEnv "NOODLEOS_SMB_WRONG" "nope"
    Left wrong <- open w [ "password_env" .= ("NOODLEOS_SMB_WRONG" :: Text) ]
    wrong.kind `shouldBe` "denied"
    Left unset <- open w [ "password_env" .= ("NOODLEOS_SMB_UNSET" :: Text) ]
    unset.kind `shouldBe` "invalid_path"
    Left nowhere <- open w [ "share" .= ("nowhere" :: Text) ]
    (nowhere.kind, nowhere.message) `shouldBe` ("invalid_path", "the server has no share by that name")
  it "opens a share guests may read, as nobody" do
    w <- fresh server
    Right _ <- fst <$> request w "target/open" [ "config" .= object [ "host" .= ("127.0.0.1" :: Text), "port" .= show server.port, "share" .= ("open" :: Text) ] ] []
    (paths <$> ok w "list" (path "/")) `shouldReturn` ["/docs", "/top.txt"]
    failsWith w "newFile" (path "/mine.txt") `shouldReturn` "denied"
  it "serves a folder of the share as the whole target, and nothing above it" do
    w <- fresh server
    Right v <- open w [ "folder" .= ("docs" :: Text) ]
    field "name" v `shouldBe` Just (String "docs")
    (paths <$> ok w "list" (path "/")) `shouldReturn` ["/a.txt", "/deep"]
    failsWith w "stat" (path "/../top.txt")     `shouldReturn` "invalid_path"
    failsWith w "stat" (path "/..\\top.txt")    `shouldReturn` "invalid_path"
    failsWith w "delete" (path "/")             `shouldReturn` "denied"
    Left e <- open w [ "folder" .= ("top.txt" :: Text) ]
    e.kind `shouldBe` "invalid_path"

  it "lists folders and stats what's in them" do
    opened server \w -> do
      (paths <$> ok w "list" (path "/"))          `shouldReturn` ["/docs", "/top.txt"]
      (paths <$> ok w "list" (path "/docs/deep")) `shouldReturn` ["/docs/deep/b.txt"]
      top <- ok w "stat" (path "/top.txt")
      (field "type" top, field "size" top, field "mime" top) `shouldBe` (Just (String "file"), Just (Number 10), Just (String "text/plain"))
      (field "type" <$> ok w "stat" (path "/docs")) `shouldReturn` Just (String "dir")
      (field "type" <$> ok w "stat" (path "/"))     `shouldReturn` Just (String "dir")
      failsWith w "stat" (path "/nope.txt")      `shouldReturn` "not_found"
      failsWith w "list" (path "/nope")          `shouldReturn` "not_found"
      failsWith w "list" (path "/top.txt")       `shouldReturn` "not_found"
  it "lists a folder of many files, however many answers that takes" do
    opened server \w -> do
      createDirectory (server.folder </> "many")
      forM_ [1 .. 1500 :: Int] \n -> writeFile (server.folder </> "many" </> ("a file with a rather long name, number " <> show n <> ".txt")) ""
      (length . paths <$> ok w "list" (path "/many")) `shouldReturn` 1500
  it "reads a file whole, a range of it, and a big one in pieces" do
    opened server \w -> do
      (snd <$> request w "read" (path "/top.txt") []) `shouldReturn` "0123456789"
      (snd <$> request w "read" (path "/top.txt" <> [ "offset" .= (3 :: Int), "length" .= (4 :: Int) ]) []) `shouldReturn` "3456"
      (snd <$> request w "read" (path "/top.txt" <> [ "offset" .= (8 :: Int) ]) [])  `shouldReturn` "89"
      (snd <$> request w "read" (path "/top.txt" <> [ "offset" .= (99 :: Int) ]) []) `shouldReturn` ""
      let big = BS.concat [ BC.pack (show n) <> "\n" | n <- [1 .. 600000 :: Int] ]    -- some 4 MiB
      BS.writeFile (server.folder </> "big.txt") big
      (snd <$> request w "read" (path "/big.txt") []) `shouldReturn` big
      (snd <$> request w "read" (path "/big.txt" <> [ "offset" .= (1500000 :: Int), "length" .= (2000000 :: Int) ]) []) `shouldReturn` BS.take 2000000 (BS.drop 1500000 big)
      failsWith w "read" (path "/docs") `shouldReturn` "invalid_path"
  it "writes a file of any size: what arrives is what was sent, and what was there is gone" do
    opened server \w -> do
      let big = [ BS.replicate 700000 (fromIntegral n) | n <- [1 .. 5 :: Int] ]
      (r, _) <- request w "write" (path "/docs/big.bin") big
      either (fail . show) (const (pure ())) r
      BS.readFile (server.folder </> "docs" </> "big.bin") `shouldReturn` BS.concat big
      _ <- request w "write" (path "/top.txt") ["new"]
      BS.readFile (server.folder </> "top.txt") `shouldReturn` "new"
      _ <- request w "write" (path "/empty.txt") []
      BS.readFile (server.folder </> "empty.txt") `shouldReturn` ""
      (fst <$> request w "write" (path "/nowhere/x.txt") ["x"]) >>= either (\e -> e.kind `shouldBe` "not_found") (const (fail "wrote into no folder"))
  it "makes files and folders, but not where something is" do
    opened server \w -> do
      made <- ok w "newFolder" (path "/new")
      (field "type" made, field "path" made) `shouldBe` (Just (String "dir"), Just (String "/new"))
      file <- ok w "newFile" (path "/new/Ünï cödé.txt")
      field "size" file `shouldBe` Just (Number 0)
      doesFileExist (server.folder </> "new" </> "Ünï cödé.txt") `shouldReturn` True
      failsWith w "newFile" (path "/top.txt") `shouldReturn` "exists"
      failsWith w "newFolder" (path "/docs")  `shouldReturn` "exists"
  it "renames and moves files and folders; a taken name is refused, and nothing is replaced" do
    opened server \w -> do
      _ <- ok w "rename" (path "/top.txt" <> [ "name" .= ("first.txt" :: Text) ])
      readFile (server.folder </> "first.txt") `shouldReturn` "0123456789"
      _ <- ok w "move" [ "moves" .= [ [ "/first.txt", "/docs/deep/first.txt" :: Text ], [ "/docs/deep", "/deep" ] ] ]
      (paths <$> ok w "list" (path "/deep")) `shouldReturn` ["/deep/b.txt", "/deep/first.txt"]
      failsWith w "rename" (path "/deep/b.txt" <> [ "name" .= ("first.txt" :: Text) ]) `shouldReturn` "exists"
      readFile (server.folder </> "deep" </> "first.txt") `shouldReturn` "0123456789"
      failsWith w "rename" (path "/deep/b.txt" <> [ "name" .= ("a/b" :: Text) ]) `shouldReturn` "invalid_path"
      failsWith w "rename" (path "/gone.txt" <> [ "name" .= ("x.txt" :: Text) ])  `shouldReturn` "not_found"
  it "deletes a file, and a folder with all that's in it" do
    opened server \w -> do
      _ <- ok w "delete" (path "/top.txt")
      _ <- ok w "delete" (path "/docs")
      listDirectory server.folder `shouldReturn` []
      failsWith w "delete" (path "/docs") `shouldReturn` "not_found"
      failsWith w "delete" (path "/")     `shouldReturn` "denied"
  it "says how much room the share's disk has" do
    opened server \w -> do
      usage <- ok w "usage" []
      case (field "used" usage, field "total" usage) of
        (Just (Number used), Just (Number total)) -> (used > 0 && total > used) `shouldBe` True
        other -> expectationFailure (show other)
  it "answers many requests at once on its one connection" do
    opened server \w -> do
      let big = BS.replicate 3000000 7
      BS.writeFile (server.folder </> "big.bin") big
      results <- mapM (const (newIORef "")) [1 .. 8 :: Int]
      done <- newIORef (0 :: Int)
      forM_ results \r -> void $ forkIO do
        (_, got) <- request w "read" (path "/big.bin") []
        writeIORef r got
        atomicModifyIORef' done (\n -> (n + 1, ()))
      waitFor ((== 8) <$> readIORef done)
      forM_ results \r -> (BS.length <$> readIORef r) `shouldReturn` 3000000
  it "starts a new session when the one it had ends" do
    opened server \w -> do
      (paths <$> ok w "list" (path "/")) `shouldReturn` ["/docs", "/top.txt"]
      -- The server's end of the connection goes: each connection has a process of its own
      -- there, and this one's is the newest (the older ones are the server's own helpers).
      pkill <- findExecutable "pkill"
      case (pkill, server.pid) of
        (Just program, Just pid) -> do
          void (readProcessWithExitCode program [ "-TERM", "-n", "-P", show pid ] "")
          threadDelay 500000
          (paths <$> ok w "list" (path "/")) `shouldReturn` ["/docs", "/top.txt"]
        _ -> pendingWith "no pkill here to end the session with"
  it "is told by the server what changes, as it happens: here, or by someone else's hand" do
    opened server \w -> do
      (field "cursor" <$> ok w "changes/since" []) `shouldReturn` Just (String "0")
      threadDelay 300000     -- (the watch is asked for just after the target opens)
      _ <- request w "write" (path "/docs/deep/new.txt") ["x"]
      waitFor (not . null <$> readIORef w.nudges)
      let changedSince cursor = ok w "changes/since" [ "cursor" .= (cursor :: Text) ] >>= maybe (fail "no changes") (pure . paths) . field "changes"
      changedSince "0" >>= (`shouldSatisfy` elem "/docs/deep")
      -- Handed on once.
      writeIORef w.nudges []
      threadDelay 300000
      rest <- changedSince "1"
      when (null rest) (readIORef w.nudges `shouldReturn` [])
      -- Someone at the machine itself puts a file in the share.
      writeFile (server.folder </> "theirs.txt") "t"
      waitFor (not . null <$> readIORef w.nudges)
      changedSince "2" >>= (`shouldSatisfy` elem "/")
