-- | noodleos-auth-htpasswd: passwords checked against an htpasswd file, for
-- noodleOS (an auth plugin: noodleOS starts it itself, see [[auth_plugin]] in
-- the README).
module Main (main) where

import NoodleOS.AuthPlugin.Htpasswd (isPasswordOf)
import NoodleOS.Sidecar.Auth (servePasswords)
import System.Environment (getArgs)
import System.Exit (exitFailure)
import System.IO (hPutStrLn, stderr)


main :: IO ()
main = getArgs >>= \case
  [file] -> servePasswords "Password file" "bx-file" (isPasswordOf file)
  _ -> do
    hPutStrLn stderr "usage: noodleos-auth-htpasswd FILE     (a file as `htpasswd -B FILE NAME` makes)"
    exitFailure
