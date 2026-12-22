-- | noodleos-auth-oidc: signing in through an OpenID Connect provider, for
-- noodleOS (an auth plugin: noodleOS starts it itself, see [[auth_plugin]] in
-- the README).
module Main (main) where

import Data.Maybe (fromMaybe)
import Data.Text qualified as T
import Network.HTTP.Client.TLS (newTlsManager)
import NoodleOS.AuthPlugin.Oidc
import NoodleOS.Sidecar.Auth (serveRedirects)
import System.Environment (getArgs, lookupEnv)
import System.Exit (exitFailure)
import System.IO (hPutStrLn, stderr)


main :: IO ()
main = getArgs >>= \args -> case who args of
  Just (issuer, label, icon, options) | Just given <- pairs options
                                      , Just clientId <- lookup "client-id" given, Just redirect <- lookup "redirect-uri" given -> do
    let variable = fromMaybe "NOODLEOS_OIDC_CLIENT_SECRET" (lookup "client-secret-env" given)
    secret <- lookupEnv variable >>= maybe (quit ("the client secret isn't set: " <> variable <> " (and is it among the plugin's `env`?)")) pure
    manager <- newTlsManager
    signIn manager Provider
      { issuer, clientId = T.pack clientId, clientSecret = T.pack secret, redirect = T.pack redirect
      , unverifiedEmailOk = ("unverified-email-ok", "") `elem` given }
      >>= serveRedirects (T.pack (fromMaybe label (lookup "label" given))) (T.pack (fromMaybe icon (lookup "icon" given)))
  _ -> usage
  where
    -- Which provider: one that's known by name, or any, by its issuer.
    who = \case
      "--google" : rest               -> Just (google, "Google", "bxl-google", rest)
      "--microsoft" : tenant : rest   -> Just (microsoft (T.pack tenant), "Microsoft", "bxl-microsoft", rest)
      issuer@('h' : 't' : 't' : 'p' : _) : rest -> Just (T.pack issuer, "Single sign-on", "bx-log-in-circle", rest)
      _                               -> Nothing
    -- "--name value" pairs; "--unverified-email-ok" stands alone.
    pairs = \case
      [] -> Just []
      "--unverified-email-ok" : rest -> (("unverified-email-ok", "") :) <$> pairs rest
      ('-' : '-' : name) : value : rest
        | name `elem` ["client-id", "redirect-uri", "client-secret-env", "label", "icon"] -> ((name, value) :) <$> pairs rest
      _ -> Nothing
    quit why = hPutStrLn stderr ("noodleos-auth-oidc: " <> why) >> exitFailure
    usage = quit $ unlines
      [ "usage:"
      , "  noodleos-auth-oidc ISSUER             --client-id ID --redirect-uri URL [...]   any OpenID Connect provider, by its issuer"
      , "  noodleos-auth-oidc --google           --client-id ID --redirect-uri URL [...]   Google accounts"
      , "  noodleos-auth-oidc --microsoft TENANT --client-id ID --redirect-uri URL [...]   Microsoft accounts of a tenant (its id or domain)"
      , "      --redirect-uri URL         where the provider sends the browser back: https://<noodleOS>/login/oidc/callback,"
      , "                                 as registered with the provider"
      , "      --client-secret-env VAR    the variable with the client secret (default NOODLEOS_OIDC_CLIENT_SECRET)"
      , "      --unverified-email-ok      take an email the provider doesn't say it checked"
      , "      --label TEXT               what the button on the login page says"
      , "      --icon CLASS               its icon (a Boxicons class)"
      ]
