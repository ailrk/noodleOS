-- | noodleos-gcs: Google Cloud Storage buckets for noodleOS, as a backend
-- plugin. noodleOS starts it itself (see [[backend_plugin]] in the README).
module Main (main) where

import Network.HTTP.Client.TLS (newTlsManager)
import NoodleOS.GCS.Plugin (newEnv, plugin)
import NoodleOS.Sidecar.Plugin (runPluginOn)
import System.IO (stdin, stdout)


main :: IO ()
main = newTlsManager >>= newEnv >>= \env -> runPluginOn stdin stdout (pure . plugin env)
