{-# LANGUAGE TupleSections #-}
-- | The NFS plugin against a real NFS server, where there is one that runs
-- without being root (`unfsd`, of unfs3, on the PATH): run here on ports of
-- its own, exporting a folder made for the tests. Where there isn't,
-- nothing is tested.
module Main (main) where

import Control.Concurrent (forkIO, threadDelay)
import Control.Exception (SomeException, bracket, onException, try)
import Control.Monad (forM_, unless, void)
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
import NoodleOS.NFS.Plugin (Env, newEnv, plugin)
import NoodleOS.Sidecar.Plugin (Call(..), Plugin(..), PluginError(..))
import System.Directory
import System.FilePath ((</>))
import System.IO (IOMode(..), hClose, openFile)
import System.Process
import NoodleOS.Sidecar.Contract qualified as Contract
import Test.Hspec
import Test.QuickCheck (withMaxSuccess)


-- | An NFS server running, and the folder it exports.
data Server = Server { nfsPort :: Int, mountPort :: Int, folder :: FilePath }

data World = World { server :: Server, env :: Env }


-- | Run unfsd for as long as `k` takes: TCP only, on ports of its own, not
-- registered with a port mapper, as whoever runs the tests.
withServer :: FilePath -> (Server -> IO a) -> IO a
withServer unfsd k = do
  nfsPort   <- freePort
  mountPort <- freePort
  tmp <- getTemporaryDirectory >>= canonicalizePath
  let home = tmp </> ("nnfs" <> show nfsPort)
      exported = home </> "files"
  removePathForcibly home
  createDirectoryIfMissing True exported
  writeFile (home </> "exports") (exported <> " (rw,insecure,no_root_squash)\n")
  out <- openFile (home </> "log") WriteMode
  let start = createProcess (proc unfsd [ "-d", "-u", "-t", "-p", "-s", "-l", "127.0.0.1", "-n", show nfsPort, "-m", show mountPort, "-e", home </> "exports" ])
                { std_out = UseHandle out, std_err = UseHandle out, std_in = CreatePipe, create_group = True }
      stop (_, _, _, ph) = terminateProcess ph >> void (waitForProcess ph) >> hClose out >> removePathForcibly home
  bracket start stop \(_, _, _, server) -> do
    -- If it won't start, or a test fails, what became of it may be why: whether it
    -- still runs, and what it said. (It listens for mounts on a port of its own, a
    -- moment after the other: both are waited for.)
    let said = do
          ended <- getProcessExitCode server
          putStrLn ("unfsd: " <> maybe "still running" (("ended: " <>) . show) ended <> "; it said:")
          (try (readFile (home </> "log")) :: IO (Either SomeException String)) >>= putStrLn . either show id
    (listening nfsPort (300 :: Int) >> listening mountPort (300 :: Int)) `onException` said
    k Server { nfsPort, mountPort, folder = exported } `onException` said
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
                                  | otherwise -> fail "unfsd didn't start"


-- | The export as it is before each test: docs/ (a.txt, deep/ (b.txt)) and top.txt.
fresh :: Server -> IO World
fresh server = do
  listDirectory server.folder >>= mapM_ (removePathForcibly . (server.folder </>))
  createDirectoryIfMissing True (server.folder </> "docs" </> "deep")
  writeFile (server.folder </> "docs" </> "a.txt") "aaa"
  writeFile (server.folder </> "docs" </> "deep" </> "b.txt") "bbbbb"
  writeFile (server.folder </> "top.txt") "0123456789"
  World server <$> newEnv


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
  r <- try ((plugin w.env).handle call)
  (r,) <$> readIORef sent

ok :: World -> Text -> [Pair] -> IO Value
ok w m ps = request w m ps [] >>= either (fail . show) pure . fst

failsWith :: World -> Text -> [Pair] -> IO Text
failsWith w m ps = request w m ps [] >>= either (pure . (.kind)) (fail . ("expected an error, got " <>) . show) . fst

-- | Open the export, with these settings in place of the usual (the last said of a setting is what it is).
open :: World -> [Pair] -> IO (Either PluginError Value)
open w more = fst <$> request w "target/open" [ "config" .= object (settings <> more) ] []
  where settings = [ "host" .= ("127.0.0.1" :: Text), "export" .= w.server.folder, "port" .= w.server.nfsPort, "mount_port" .= show w.server.mountPort ]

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

-- | Of a listing, each path with whether it's a link, and to what kind of thing.
linked :: Value -> [(Text, Text, Text)]
linked = \case
  Array xs -> sort [ (p, l, t) | x <- foldr (:) [] xs, Just (String p) <- [field "path" x], Just (String l) <- [field "link" x], Just (String t) <- [field "type" x] ]
  _        -> []


main :: IO ()
main = findExecutable "unfsd" >>= \case
  Just unfsd -> withServer unfsd (hspec . against)
  Nothing    -> putStrLn "no unfsd here: nothing tested"


against :: Server -> Spec
against server = describe "an export" do
  it "does what every storage must: any run of writes, folders, renames, moves and deletes leaves what a map would hold" do
    withMaxSuccess 15 $ Contract.holds True \k -> do
      w <- fresh server
      listDirectory server.folder >>= mapM_ (removePathForcibly . (server.folder </>))
      open w [] >>= either (fail . show) (const (pure ()))
      k (Contract.viaPlugin (request w)) <* request w "target/close" [] []
  it "opens a folder the server exports, and says so of one it doesn't" do
    w <- fresh server
    Right v <- open w []
    field "name" v `shouldBe` Just (String "files")
    Left e <- open w [ "export" .= ("/not/exported/by/it" :: Text) ]
    e.kind `shouldSatisfy` (`elem` ["invalid_path", "denied"])
    Left unreachable <- open w [ "mount_port" .= (1 :: Int) ]
    unreachable.kind `shouldBe` "unavailable"
    Left unsaid <- fst <$> request w "target/open" [ "config" .= object [ "host" .= ("" :: Text), "export" .= ("files" :: Text) ] ] []
    unsaid.kind `shouldBe` "invalid_path"

  it "lists folders and stats what's in them" do
    opened server \w -> do
      (paths <$> ok w "list" (path "/"))          `shouldReturn` ["/docs", "/top.txt"]
      (paths <$> ok w "list" (path "/docs/deep")) `shouldReturn` ["/docs/deep/b.txt"]
      top <- ok w "stat" (path "/top.txt")
      (field "type" top, field "size" top, field "mime" top, field "link" top) `shouldBe` (Just (String "file"), Just (Number 10), Just (String "text/plain"), Just (String "none"))
      (field "type" <$> ok w "stat" (path "/docs")) `shouldReturn` Just (String "dir")
      (field "type" <$> ok w "stat" (path "/"))     `shouldReturn` Just (String "dir")
      failsWith w "stat" (path "/nope.txt")    `shouldReturn` "not_found"
      failsWith w "list" (path "/nope")        `shouldReturn` "not_found"
      failsWith w "list" (path "/top.txt")     `shouldReturn` "not_found"
      failsWith w "stat" (path "/docs/../top.txt") `shouldReturn` "invalid_path"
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
      readFile (server.folder </> "top.txt")  `shouldReturn` "0123456789"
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
  it "says how much room the export's disk has" do
    opened server \w -> do
      usage <- ok w "usage" []
      case (field "used" usage, field "total" usage) of
        (Just (Number used), Just (Number total)) -> (used > 0 && total > used) `shouldBe` True
        other -> expectationFailure (show other)
  it "answers many requests at once on its one connection" do
    opened server \w -> do
      BS.writeFile (server.folder </> "big.bin") (BS.replicate 3000000 7)
      results <- mapM (const (newIORef "")) [1 .. 8 :: Int]
      done <- newIORef (0 :: Int)
      forM_ results \r -> void $ forkIO do
        (_, got) <- request w "read" (path "/big.bin") []
        writeIORef r got
        atomicModifyIORef' done (\n -> (n + 1, ()))
      let wait n = readIORef done >>= \d -> unless (d == 8) (if n == (0 :: Int) then fail "they never finished" else threadDelay 50000 >> wait (n - 1))
      wait 200
      forM_ results \r -> (BS.length <$> readIORef r) `shouldReturn` 3000000

  describe "links" do
    let withLinks k = opened server \w -> do
          createFileLink "top.txt" (server.folder </> "to-file")
          createDirectoryLink "docs/deep" (server.folder </> "to-folder")
          createDirectoryLink "../deep" (server.folder </> "docs" </> "deep" </> "round")       -- back to the folder it's in
          createFileLink "gone.txt" (server.folder </> "to-nothing")
          createFileLink "../../../etc/hostname" (server.folder </> "out-above")
          createFileLink "/etc/hostname" (server.folder </> "out-from-the-top")
          k w
    it "are shown as what they lead to; as broken, where that's nothing or outside the export" do
      withLinks \w -> do
        (linked <$> ok w "list" (path "/")) `shouldReturn`
          [ ("/docs", "none", "dir"), ("/out-above", "broken", "file"), ("/out-from-the-top", "broken", "file")
          , ("/to-file", "link", "file"), ("/to-folder", "link", "dir"), ("/to-nothing", "broken", "file"), ("/top.txt", "none", "file") ]
        file <- ok w "stat" (path "/to-file")
        (field "link" file, field "size" file) `shouldBe` (Just (String "link"), Just (Number 10))
    it "are followed: read through, listed through, even round and back" do
      withLinks \w -> do
        (snd <$> request w "read" (path "/to-file") []) `shouldReturn` "0123456789"
        (paths <$> ok w "list" (path "/to-folder")) `shouldReturn` ["/to-folder/b.txt", "/to-folder/round"]
        (snd <$> request w "read" (path "/to-folder/round/round/b.txt") []) `shouldReturn` "bbbbb"
        failsWith w "read" (path "/out-above")        `shouldReturn` "not_found"
        failsWith w "read" (path "/out-from-the-top") `shouldReturn` "not_found"
    it "are deleted and copied as themselves, not as what they lead to" do
      withLinks \w -> do
        _ <- ok w "copyLink" [ "from" .= ("/to-folder" :: Text), "to" .= ("/docs/again" :: Text) ]
        getSymbolicLinkTarget (server.folder </> "docs" </> "again") `shouldReturn` "docs/deep"
        failsWith w "copyLink" [ "from" .= ("/top.txt" :: Text), "to" .= ("/x" :: Text) ] `shouldReturn` "invalid_path"
        _ <- ok w "delete" (path "/to-folder")
        _ <- ok w "delete" (path "/to-file")
        doesFileExist (server.folder </> "docs" </> "deep" </> "b.txt") `shouldReturn` True
        doesFileExist (server.folder </> "top.txt") `shouldReturn` True
        (paths <$> ok w "list" (path "/")) `shouldReturn` ["/docs", "/out-above", "/out-from-the-top", "/to-nothing", "/top.txt"]
