-- | What noodleOS measures of itself, for whoever runs it: how much memory it
-- takes, how busy it is, how its caches do, what its files take on disk.
--
-- Two halves. Counting, as things happen: requests as they're served (how
-- many at once, how long they took), and anything else by name (`count`).
-- And keeping: every so often what was counted and what's measured then
-- (NoodleOS.Telemetry.Sample) is put down as one sample, in a SQLite file of
-- its own beside the state file ("<state>-telemetry"), and samples older than
-- `keptFor` are let go of. What's kept is read through one part of the API
-- (/telemetry: NoodleOS.Server.Telemetry).
--
-- A sample is a JSON object: what's in it can change without the file changing.
module NoodleOS.Telemetry
  ( Telemetry(..)
  , Requests(..)
  , open
  , began
  , ended
  , count
  , taken
  , nowAndThen
  , keep
  , since
  , sampleEvery
  , keptFor
  ) where

import NoodleOS.Prelude
import Control.Concurrent.MVar (MVar, newMVar, withMVar)
import Data.Aeson (Value)
import Data.Aeson qualified as Aeson
import Data.Time.Clock.POSIX (utcTimeToPOSIXSeconds)
import Database.SQLite.Simple (Connection, Only(..))
import Database.SQLite.Simple qualified as Sqlite
import System.Posix.Files (ownerReadMode, ownerWriteMode, setFileMode, unionFileModes)


data Telemetry = Telemetry
  { requests :: IORef Requests
    -- | Whatever else is counted, by name, since the last sample.
  , counts   :: IORef (Map Text Int)
  , conn     :: MVar Connection
    -- | noodleOS's own files, by what they are: their sizes are measured.
  , files    :: [(Text, FilePath)]
    -- | What takes a while to measure, as it was when last measured (see `nowAndThen`).
  , measured :: IORef (Maybe (UTCTime, Value))
  }


-- | Requests since the last sample (and how many are being served now).
data Requests = Requests
  { served       :: !Int
  , failed       :: !Int   -- ^ of those, answered with a server error
  , inFlight     :: !Int   -- ^ being served now
  , mostInFlight :: !Int   -- ^ the most at once
  , micros       :: !Int   -- ^ how long they took, together
  , slowest      :: !Int   -- ^ and the one that took longest
  }


-- | How often a sample is kept (seconds), and for how long.
sampleEvery, keptFor :: NominalDiffTime
sampleEvery = 15
keptFor     = 48 * 60 * 60


-- | `file`: where samples are kept (":memory:": for as long as this runs).
-- `files`: noodleOS's files to measure (this one is added).
open :: FilePath -> [(Text, FilePath)] -> IO Telemetry
open file files = do
  c <- Sqlite.open file
  when (file /= ":memory:") do
    setFileMode file (ownerReadMode `unionFileModes` ownerWriteMode)
    Sqlite.execute_ c "PRAGMA journal_mode = WAL"
    Sqlite.execute_ c "PRAGMA synchronous = NORMAL"
  Sqlite.execute_ c "CREATE TABLE IF NOT EXISTS samples (at INTEGER PRIMARY KEY, data TEXT NOT NULL) WITHOUT ROWID"
  Telemetry <$> newIORef (Requests 0 0 0 0 0 0) <*> newIORef map_empty <*> newMVar c
            <*> pure (files <> [ ("telemetry", file) | file /= ":memory:" ]) <*> newIORef Nothing


-- | A request has come in.
began :: Telemetry -> IO ()
began t = atomicModifyIORef' t.requests \r ->
  (r { inFlight = r.inFlight + 1, mostInFlight = max r.mostInFlight (r.inFlight + 1) }, ())


-- | It's been answered: whether with a server error, and how long it took (microseconds).
ended :: Telemetry -> Bool -> Int -> IO ()
ended t error' took = atomicModifyIORef' t.requests \r ->
  ( r { served = r.served + 1, failed = r.failed + (if error' then 1 else 0), inFlight = r.inFlight - 1
      , micros = r.micros + took, slowest = max r.slowest took }
  , () )


-- | One more of something, by name ("thumbnails.made").
count :: Telemetry -> Text -> IO ()
count t name = atomicModifyIORef' t.counts \m -> (map_insertWith (+) name 1 m, ())


-- | What's been counted since this was last asked, which starts the count again.
taken :: Telemetry -> IO (Requests, Map Text Int)
taken t = do
  requests <- atomicModifyIORef' t.requests \r -> (Requests 0 0 r.inFlight r.inFlight 0 0, r)
  counts   <- atomicModifyIORef' t.counts (\m -> (map_empty, m))
  pure (requests, counts)


-- | Something that takes a while to measure (a count of everything in a
-- large file): measured again only when it was last longer ago than `every`.
nowAndThen :: Telemetry -> NominalDiffTime -> IO Value -> IO Value
nowAndThen t every measure = do
  now  <- time_now
  last' <- readIORef t.measured
  case last' of
    Just (at, value) | now `time_diff` at < every -> pure value
    _ -> do
      value <- measure
      value <$ writeIORef t.measured (Just (now, value))


-- | Keep a sample as of now, and let go of those older than `keptFor`.
keep :: Telemetry -> Value -> IO ()
keep t sample = do
  now <- seconds <$> time_now
  withMVar t.conn \c -> do
    Sqlite.execute c "INSERT OR REPLACE INTO samples (at, data) VALUES (?, ?)" (now, txt_decode (lBS_toStrict (Aeson.encode sample)))
    Sqlite.execute c "DELETE FROM samples WHERE at < ?" (Only (now - round keptFor))


-- | The samples kept from `from` on, oldest first, each with when it was
-- taken (seconds since 1970).
since :: Telemetry -> UTCTime -> IO [(Int, Value)]
since t from = withMVar t.conn \c -> do
  rows <- Sqlite.query c "SELECT at, data FROM samples WHERE at >= ? ORDER BY at" (Only (seconds from))
  pure [ (at, v) | (at, text) <- rows, Just v <- [Aeson.decodeStrict (txt_encode text)] ]


seconds :: UTCTime -> Int
seconds = truncate . utcTimeToPOSIXSeconds
