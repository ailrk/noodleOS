{-# LANGUAGE LambdaCase #-}
{-# LANGUAGE TupleSections #-}
-- | Following a target (NoodleOS.Storage.Follow), with a made-up target for
-- each way one can tell of changes: the folders handed on are the ones that
-- may have changed, and no others.
module Test.Follow (spec) where

import NoodleOS.Prelude
import Data.ClientPath (AbsPath(..))
import Data.File (File(..), FileInfo, FileType(..), defaultFileInfo)
import NoodleOS.Monad (NoodleOS, runNoodleOS)
import NoodleOS.Storage.Changes (Change(..), ChangeSource(..))
import NoodleOS.Storage.Follow (Followed(..), Follower(..), Pace(..), followWith)
import Test.Hspec
import UnliftIO.Async (withAsync)
import Control.Monad (replicateM_)
import UnliftIO.Concurrent (MVar, newEmptyMVar, putMVar, takeMVar, threadDelay)
import UnliftIO.STM (checkSTM)
import Data.Bifunctor (first)
import Util.Env (defaultEnv)


-- | Everything quick: a walk every 0.3 s where that's all there is, a look
-- at what a source says every 0.05 s, and no walking "anyway" within a test.
quick :: Pace
quick = Pace { walkEvery = 0.3, walkAnyway = 3600, askEvery = 0.05, checkEvery = 0.05, handOnEvery = 0.05, retryEvery = 0.05 }


-- | A made-up target: "/" holds the folders "/a" and "/b", each a file.
data World = World
  { tree   :: IORef (Map FilePath [FilePath])   -- ^ a folder's entries (those that are keys are folders)
  , seen   :: IORef [FilePath]                  -- ^ the folders handed on, latest first
  , kept   :: IORef (Maybe Text)                -- ^ the cursor kept
  , stamp  :: IORef (Map FilePath Text)         -- ^ each folder's stamp now (a target whose folders have them)
  , listedAt :: IORef (Map FilePath Text)       -- ^ the stamp each folder was listed with
  , open   :: TVar (Set AbsPath)                -- ^ the folders someone has open
  , ask    :: MVar ()                           -- ^ filled: someone wants it looked over now
  , looked :: IORef Int                         -- ^ how many times it's been looked over
  }

newWorld :: IO World
newWorld = World <$> newIORef (map_fromList [("/", ["/a", "/b"]), ("/a", ["/a/1"]), ("/b", ["/b/1"])]) <*> newIORef [] <*> newIORef Nothing
                 <*> newIORef (map_fromList [("/", "1"), ("/a", "1"), ("/b", "1")]) <*> newIORef map_empty
                 <*> newTVarIO set_empty <*> newEmptyMVar <*> newIORef 0

-- | The world's folders say, with a stamp, whether they've changed; nothing is watched.
stamped :: World -> ChangeSource NoodleOS
stamped w = Stamped (\(AbsPath d) -> map_lookup d <$> readIORef w.stamp) (\_ _ -> liftIO (threadDelay maxBound))

-- | Something is put in a folder behind noodleOS's back: its stamp is another.
putIn :: World -> FilePath -> FilePath -> Bool -> IO ()
putIn w dir name isFolder = do
  modifyIORef' w.tree (map_insertWith (flip (<>)) dir [name] . if isFolder then map_insert name [] else id)
  modifyIORef' w.stamp (map_insertWith (\_ old -> old <> "+") dir "1" . if isFolder then map_insert name "1" else id)

-- | Follow the world with this source for a while, doing `during` meanwhile.
following :: World -> ChangeSource NoodleOS -> IO a -> IO a
following = followingAt quick

followingAt :: Pace -> World -> ChangeSource NoodleOS -> IO a -> IO a
followingAt pace w source during = do
  env <- defaultEnv
  let run :: NoodleOS x -> IO x
      run m = runNoodleOS env m >>= either throwIO pure
      entries dir = do
        t <- readIORef w.tree
        -- (A folder that isn't there can't be listed.)
        unless (map_member dir t) (throwIO (userError ("no such folder: " <> dir)))
        pure [ (defaultFileInfo { path = AbsPath p, content = if map_member p t then Dir else Regular }) :: FileInfo
             | p <- map_findWithDefault [] dir t ]
      to = Follower
        { listed = \(AbsPath dir) at _ -> modifyIORef' w.seen (dir :) >> for_ at (modifyIORef' w.listedAt . map_insert dir)
        , around = id
        , cursor = readIORef w.kept
        , keep   = writeIORef w.kept . Just
        -- Two at a time: more than one helping is asked for.
        , stamps = \after -> take 2 . filter (\(AbsPath d, _) -> maybe True (\(AbsPath a) -> d > a) after) . map (first AbsPath) . map_toList <$> readIORef w.listedAt
        , stamped = \(AbsPath d) -> map_member d <$> readIORef w.listedAt
        , open   = readTVar w.open
        , asked  = takeMVar w.ask
        , checked = modifyIORef' w.looked (+ 1)
        }
      it' = Followed { root = AbsPath "/", ls = \(AbsPath d) -> entries d, changes = source, reach = pure (Just True) }
  withAsync (followWith run pace to it') \_ -> during

-- | The folders handed on since last asked, in order.
handedOn :: World -> IO [FilePath]
handedOn w = reverse <$> atomicModifyIORef' w.seen ([],)

moment :: IO ()
moment = threadDelay 150000

-- | A source that never says there's something to ask about.
never :: NoodleOS ()
never = liftIO (threadDelay maxBound)


spec :: Spec
spec = describe "following a target" do
  it "walks it whole, and again now and then, where it tells nothing" do
    w <- newWorld
    following w NoSignal do
      moment
      handedOn w `shouldReturn` ["/", "/a", "/b"]
      threadDelay 350000
      handedOn w `shouldReturn` ["/", "/a", "/b"]

  it "walks once, then hands on only what a change feed names; the cursor is kept as it's read" do
    w    <- newWorld
    feed <- newIORef [[Dirty (AbsPath "/b")]]
    let source = flip Since never \case
          Nothing -> pure ("c0", [])
          Just _  -> atomicModifyIORef' feed \case
            (next : later) -> (later, ("c1", next))
            []             -> ([], ("c1", []))
    following w source do
      moment
      -- The walk, then the one folder the feed named.
      handedOn w `shouldReturn` ["/", "/a", "/b", "/b"]
      readIORef w.kept `shouldReturn` Just "c1"

  it "goes on from a cursor that was kept, without walking" do
    w    <- newWorld
    writeIORef w.kept (Just "from-before")
    asked <- newIORef []
    let source = flip Since never \from -> do
          modifyIORef' asked (from :)
          pure ("c9", [ Dirty (AbsPath "/a") | from == Just "from-before" ])
    following w source do
      moment
      handedOn w `shouldReturn` ["/a"]
      (Just "from-before" `elem`) <$> readIORef asked `shouldReturn` True
      (Nothing `elem`) <$> readIORef asked `shouldReturn` False

  it "walks everything under a folder a feed says changed whole" do
    w <- newWorld
    writeIORef w.kept (Just "c")
    said <- newIORef False
    let source = flip Since never \_ -> do
          first <- not <$> atomicModifyIORef' said (True,)
          pure ("c", [ Below (AbsPath "/") | first ])
    following w source do
      moment
      handedOn w `shouldReturn` ["/", "/a", "/b"]

  it "asks a feed at once when the source says there's something to ask about" do
    w    <- newWorld
    writeIORef w.kept (Just "c")
    wake <- newEmptyMVar
    let source = Since (\_ -> pure ("c", [Dirty (AbsPath "/b")])) (takeMVar wake)
        slow   = quick { askEvery = 3600, walkAnyway = 360000 }
    followingAt slow w source do
      moment
      handedOn w `shouldReturn` []
      putMVar wake ()
      moment
      handedOn w `shouldReturn` ["/b"]

  it "walks a target whose folders have stamps once; from then on lists only the folders whose stamp changed" do
    w <- newWorld
    following w (stamped w) do
      moment
      handedOn w `shouldReturn` ["/", "/a", "/b"]
      moment
      handedOn w `shouldReturn` []
      putIn w "/a" "/a/2" False
      moment
      handedOn w `shouldReturn` ["/a"]
      (> 1) <$> readIORef w.looked `shouldReturn` True

  it "walks a folder that appears, with what's in it, and takes no notice of one that's gone" do
    w <- newWorld
    following w (stamped w) do
      moment
      _ <- handedOn w
      putIn w "/b" "/b/new" True
      putIn w "/b/new" "/b/new/deep" True
      moment
      handedOn w `shouldReturn` ["/b", "/b/new", "/b/new/deep"]
      -- "/a" goes: the folder it was in is listed (that's where it's taken out); it isn't.
      modifyIORef' w.tree (map_delete "/a" . map_insert "/" ["/b"])
      modifyIORef' w.stamp (map_delete "/a" . map_insert "/" "2")
      moment
      handedOn w `shouldReturn` ["/"]

  it "looks a target over, without walking it, when it was walked not long ago (before a restart, even)" do
    w   <- newWorld
    now <- round <$> time_getPOSIX :: IO Integer
    writeIORef w.kept (Just (txt_show (now - 60)))
    writeIORef w.listedAt (map_fromList [("/", "1"), ("/a", "0"), ("/b", "1")])
    following w (stamped w) do
      moment
      -- Only the folder that isn't what it was when listed.
      handedOn w `shouldReturn` ["/a"]

  it "walks it whole again once that's due, however lately it was looked over" do
    w   <- newWorld
    now <- round <$> time_getPOSIX :: IO Integer
    writeIORef w.kept (Just (txt_show (now - 7200)))
    writeIORef w.listedAt (map_fromList [("/", "1"), ("/a", "1"), ("/b", "1")])
    following w (stamped w) do
      moment
      handedOn w `shouldReturn` ["/", "/a", "/b"]

  it "looks it over at once when asked, not at its next turn" do
    w <- newWorld
    followingAt quick { checkEvery = 3600, walkAnyway = 360000 } w (stamped w) do
      moment
      _ <- handedOn w
      putIn w "/a" "/a/2" False
      moment
      handedOn w `shouldReturn` []
      putMVar w.ask ()
      moment
      handedOn w `shouldReturn` ["/a"]

  it "watches the folders someone has open, those and no others, and hands on what's seen there once" do
    w       <- newWorld
    watched <- newTVarIO set_empty
    tell    <- newEmptyMVar
    -- A source that notes what it's asked to watch, as that changes.
    let source = Stamped (\_ -> pure (Just "1")) \open push -> do
          putMVar tell push
          let go was = atomically (open >>= \now -> now <$ checkSTM (now /= was)) >>= \now -> atomically (writeTVar watched now) >> go now
          go set_empty
    following w source do
      push <- takeMVar tell
      moment
      _ <- handedOn w
      atomically (writeTVar w.open (set_fromList [AbsPath "/a"]))
      moment
      readTVarIO watched `shouldReturn` set_fromList [AbsPath "/a"]
      env <- defaultEnv
      _ <- runNoodleOS env (replicateM_ 20 (push (Dirty (AbsPath "/a"))))
      moment
      handedOn w `shouldReturn` ["/a"]
      atomically (writeTVar w.open set_empty)
      moment
      readTVarIO watched `shouldReturn` set_empty
