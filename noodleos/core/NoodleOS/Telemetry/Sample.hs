{-# LANGUAGE TupleSections #-}
{-# LANGUAGE LambdaCase #-}
-- | A sample of how noodleOS is doing (NoodleOS.Telemetry): what was counted
-- since the last one, and what's measured now.
--
-- > { "memory":   { "rss", "heap", "plugins": { "<name>": bytes } }      bytes
-- > , "cpu":      seconds of processor time since noodleOS started
-- > , "requests": { "served", "failed", "inFlight", "mostInFlight", "totalMs", "slowestMs" }
-- > , "cache":    { "hits", "misses", "held" }                           the cache in memory
-- > , "counts":   { "thumbnails.kept": n, … }                            whatever else was counted
-- > , "people":   { "sessions", "tabs" }
-- > , "storage":  { "files": { "state": bytes, … }, "index": { "names", "folders", "thumbnails", "thumbnailBytes" } } }
--
-- What's counted is for the time since the last sample. Memory and
-- processor time are read from /proc, where there's one (Linux): elsewhere
-- they're left out. What the index holds is counted every ten minutes only
-- (it's all of a large file to read).
module NoodleOS.Telemetry.Sample
  ( sample
  , keepSample
  ) where

import NoodleOS.Prelude
import Control.Handle.Cache (Cache(..))
import Data.Aeson (Value, object, (.=))
import Data.Aeson.Key qualified as Key
import GHC.Stats qualified as Stats
import NoodleOS.Env (Env(..))
import NoodleOS.FileIndex qualified as FileIndex
import NoodleOS.Session.Types (Pool(..))
import NoodleOS.Sidecar.Client (Plugin(..), PluginConfig(..), pidOf)
import NoodleOS.Telemetry (Requests(..), Telemetry(..))
import NoodleOS.Telemetry qualified as Telemetry
import Text.Read (readMaybe)
import UnliftIO.Directory (doesFileExist, getFileSize)
import UnliftIO.Exception (tryAny)


-- | Take a sample and keep it.
keepSample :: Env -> IO ()
keepSample env = sample env >>= Telemetry.keep env.telemetry


sample :: Env -> IO Value
sample env = do
  (requests, counts)   <- Telemetry.taken env.telemetry
  (hits, misses, held) <- env.cache.counted
  rss      <- memoryOf "self"
  heap     <- heapInUse
  cpu      <- processorTime
  plugins  <- for (map named env.backendPlugins <> map named env.authPlugins) \(name, pid) ->
    pid >>= maybe (pure Nothing) (fmap (fmap (name,)) . memoryOf . show)
  sessions <- map_size <$> readTVarIO env.sessionPool.pool
  tabs     <- sum . map map_size . map_elems <$> readTVarIO env.presence
  files    <- for env.telemetry.files \(what, file) -> (what,) <$> sizeOf file
  index    <- Telemetry.nowAndThen env.telemetry 600 do
    (names, folders, thumbnails, thumbnailBytes) <- FileIndex.sizes env.fileIndex
    pure (object [ "names" .= names, "folders" .= folders, "thumbnails" .= thumbnails, "thumbnailBytes" .= thumbnailBytes ])
  pure $ object
    [ "memory"   .= object [ "rss" .= rss, "heap" .= heap, "plugins" .= object [ Key.fromText name .= bytes | Just (name, bytes) <- plugins ] ]
    , "cpu"      .= cpu
    , "requests" .= object
        [ "served" .= requests.served, "failed" .= requests.failed
        , "inFlight" .= requests.inFlight, "mostInFlight" .= requests.mostInFlight
        , "totalMs" .= (fromIntegral requests.micros / 1000 :: Double)
        , "slowestMs" .= (fromIntegral requests.slowest / 1000 :: Double) ]
    , "cache"    .= object [ "hits" .= hits, "misses" .= misses, "held" .= held ]
    , "counts"   .= object [ Key.fromText name .= n | (name, n) <- map_toList counts ]
    , "people"   .= object [ "sessions" .= sessions, "tabs" .= tabs ]
    , "storage"  .= object [ "files" .= object [ Key.fromText what .= bytes | (what, bytes) <- files ], "index" .= index ]
    ]
  where
    named :: Plugin m -> (Text, IO (Maybe Int))
    named p = (p.config.typeName, pidOf p)


-- | The memory a process has in use (its pages in memory), in bytes: "self", or its number.
memoryOf :: String -> IO (Maybe Integer)
memoryOf pid = procFile (pid <> "/statm") <&> \case
  Just (_ : resident : _) -> (* 4096) <$> readMaybe resident
  _                       -> Nothing


-- | The processor time this process has used, in seconds.
processorTime :: IO (Maybe Double)
processorTime = procFile "self/stat" <&> \fields -> do
  -- (Counted from the end of the program's name, which may have spaces in
  -- it: the 12th and 13th after it, in hundredths of a second.)
  after <- drop 1 . dropWhile (not . isSuffixOf ")") <$> fields
  user  <- readMaybe =<< listToMaybe (drop 11 after)
  sys   <- readMaybe =<< listToMaybe (drop 12 after)
  pure (fromIntegral (user + sys :: Integer) / 100)


-- | A file of /proc as its words; Nothing where there's no /proc, or no such process.
procFile :: FilePath -> IO (Maybe [String])
procFile name = either (const Nothing) (Just . words) <$> tryAny (readFile ("/proc/" <> name) >>= \text -> length text `seq` pure text)


-- | The bytes of Haskell's own heap in use, if the runtime counts them (+RTS -T).
heapInUse :: IO (Maybe Integer)
heapInUse = do
  counting <- Stats.getRTSStatsEnabled
  if counting then Just . fromIntegral . Stats.gcdetails_live_bytes . Stats.gc <$> Stats.getRTSStats else pure Nothing


-- | A SQLite file with what it has yet to fold in ("-wal"), in bytes.
sizeOf :: FilePath -> IO Integer
sizeOf file = sum <$> for [file, file <> "-wal"] \f ->
  doesFileExist f >>= \there -> if there then getFileSize f else pure 0
