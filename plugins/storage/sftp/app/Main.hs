-- | noodleos-sftp: SFTP for noodleOS, as a backend plugin. noodleOS starts it
-- itself (see doc/storage.md).
module Main (main) where

import NoodleOS.SFTP.Plugin (newEnv, plugin)
import NoodleOS.Sidecar.Plugin (runPlugin)


main :: IO ()
main = newEnv >>= runPlugin . plugin
