-- | noodleos-plugin-store: serve a folder of plugins as a plugin store.
--
-- > noodleos-plugin-store --dir ./plugins --port 5080 --name "My plugins"
module Main (main) where

import Data.Text qualified as T
import Network.Wai.Handler.Warp (run)
import NoodleOS.Store (Store(..), app)
import System.Environment (getArgs)
import System.Exit (die)
import System.IO (hPutStrLn, stderr)
import Text.Read (readMaybe)


main :: IO ()
main = do
  args <- getArgs
  case parse args (Options "." 5080 "Plugin store" "") of
    Left why -> die (why <> "\n\n" <> usage)
    Right o  -> do
      hPutStrLn stderr ("noodleos-plugin-store: " <> o.dir <> " on port " <> show o.port)
      run o.port (app Store { dir = o.dir, name = T.pack o.name, about = T.pack o.about })


data Options = Options { dir :: FilePath, port :: Int, name :: String, about :: String }


parse :: [String] -> Options -> Either String Options
parse args o = case args of
  []                    -> Right o
  ("--dir" : d : rest)  -> parse rest o { dir = d }
  ("--port" : p : rest) -> maybe (Left ("not a port: " <> p)) (\n -> parse rest o { port = n }) (readMaybe p)
  ("--name" : n : rest) -> parse rest o { name = n }
  ("--about" : a : rest) -> parse rest o { about = a }
  (other : _)           -> Left ("unknown: " <> other)


usage :: String
usage = unlines
  [ "noodleos-plugin-store: serve a folder of plugins as a plugin store"
  , ""
  , "  --dir DIR      the folder of plugins (default: the current one)"
  , "  --port PORT    the port to listen on (default: 5080)"
  , "  --name NAME    what the store is called"
  , "  --about TEXT   a line about it"
  ]
