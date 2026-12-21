-- | noodleos-smb: SMB shares for noodleOS, as a backend plugin. noodleOS
-- starts it itself (see [[backend_plugin]] in the README).
module Main (main) where

import NoodleOS.SMB.Plugin (newEnv, plugin)
import NoodleOS.Sidecar.Plugin (runPluginOn)
import System.IO (stdin, stdout)


main :: IO ()
main = newEnv >>= \env -> runPluginOn stdin stdout (pure . plugin env)
