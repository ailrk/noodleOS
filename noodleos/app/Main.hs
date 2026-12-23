module Main (main) where

import NoodleOS.Prelude
import NoodleOS qualified
import Control.Exception (IOException)
import System.Exit (exitFailure)
import System.IO (hPutStrLn, stderr)
import System.IO.Error (ioeGetErrorString, isUserError)


-- | What keeps noodleOS from starting (a config it can't read, a folder that
-- isn't there, a port that's taken) is said in a line, as any program's
-- complaint is. Anything else is a fault of noodleOS's own, and is shown with
-- where it came from.
main :: IO ()
main = NoodleOS.main `catch` \(e :: IOException) -> do
  -- (A file that isn't there, a port that's taken: the system's own words for it are plain enough.)
  hPutStrLn stderr ("noodleos: " <> if isUserError e then ioeGetErrorString e else show e)
  exitFailure
