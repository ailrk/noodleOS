-- | How noodleOS is doing, for an admin (NoodleOS.Telemetry): everything
-- under /telemetry.
--
--   GET /telemetry/now               how it is this moment, measured now
--   GET /telemetry/history?hours=N   the samples kept of the last N hours
--                                    (1 if not said, 48 at most), oldest
--                                    first, thinned to a few hundred
--
-- Each sample is as NoodleOS.Telemetry.Sample has it, with `at` (seconds
-- since 1970) added. `every` is how many seconds apart samples are taken.
module NoodleOS.Server.Telemetry (now, history, together) where

import NoodleOS.Prelude
import Control.Monad.Reader (ask)
import Data.Aeson (Value(..), object, (.=))
import Data.Aeson.Key qualified as Key
import Data.Aeson.KeyMap qualified as KeyMap
import Data.Time.Clock.POSIX (utcTimeToPOSIXSeconds)
import NoodleOS.Env (Env(..))
import NoodleOS.Monad (NoodleOS)
import NoodleOS.Server.Handler (ConfirmLogin)
import NoodleOS.Session (SessionId, requireAdmin)
import NoodleOS.Telemetry qualified as Telemetry
import NoodleOS.Telemetry.Sample qualified as Sample


-- | How many points a history has at most: where more samples were kept,
-- neighbours are put together (`together`).
pointsAtMost :: Int
pointsAtMost = 360


-- | (What it counts is for the time since the last sample was kept: asking doesn't start the counts again.)
now :: SessionId -> ConfirmLogin -> NoodleOS Value
now sessionId _ = do
  requireAdmin sessionId
  env <- ask
  liftIO do
    at     <- time_now
    latest <- Telemetry.since env.telemetry (time_add (negate (2 * Telemetry.sampleEvery)) at)
    pure (object [ "every" .= every, "sample" .= fmap (stamped 1) (listToMaybe (reverse latest)) ])


history :: SessionId -> ConfirmLogin -> Maybe Double -> NoodleOS Value
history sessionId _ hours = do
  requireAdmin sessionId
  env <- ask
  liftIO do
    at <- time_now
    let back = max 0.05 (min 48 (fromMaybe 1 hours)) * 3600
    samples <- Telemetry.since env.telemetry (time_add (negate (realToFrac back)) at)
    let each = max 1 ((length samples + pointsAtMost - 1) `div` pointsAtMost)
    pure $ object
      [ "every" .= every, "now" .= (truncate (utcTimeToPOSIXSeconds at) :: Int)
      , "samples" .= [ stamped (length group) (fst (last group), foldl1 together (map snd group)) | group <- chunksOf each samples ] ]


every :: Int
every = round Telemetry.sampleEvery


-- | A sample, saying when it was taken and how many seconds it's of (`span`).
stamped :: Int -> (Int, Value) -> Value
stamped samples (at, Object fields) = Object (KeyMap.insert "at" (Number (fromIntegral at)) (KeyMap.insert "span" (Number (fromIntegral (samples * every))) fields))
stamped _ (_, other)                = other


-- | Two samples, one after the other, as one of both their times: what was
-- counted is added up, what was the most is the most of the two, and
-- whatever else is as it was at the end. So a spike isn't lost in a history
-- of many hours.
together :: Value -> Value -> Value
together = merge ""
  where
    merge key (Object a) (Object b) = Object (KeyMap.unionWithKey (\k -> merge (if key == "counts" then key else Key.toText k)) a b)
    merge key (Number a) (Number b)
      | key `elem` summed = Number (a + b)
      | key `elem` most   = Number (max a b)
    merge _ _ later = later
    summed = [ "served", "failed", "totalMs", "hits", "misses", "counts" ]
    most   = [ "mostInFlight", "slowestMs" ]


chunksOf :: Int -> [a] -> [[a]]
chunksOf _ [] = []
chunksOf n xs = let (some, rest) = splitAt n xs in some : chunksOf n rest
