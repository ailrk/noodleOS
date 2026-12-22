-- | noodleos-auth-ldap: passwords checked against an LDAP directory, for
-- noodleOS (an auth plugin: noodleOS starts it itself, see [[auth_plugin]] in
-- the README).
module Main (main) where

import Data.Maybe (fromMaybe)
import Data.Text qualified as T
import NoodleOS.AuthPlugin.Ldap
import NoodleOS.Sidecar.Auth (servePasswords)
import System.Environment (getArgs, lookupEnv)
import System.Exit (exitFailure)
import System.IO (hPutStrLn, stderr)


main :: IO ()
main = getArgs >>= \case
  url : options | Just (host, port, secure) <- parseUrl url, Just given <- pairs options -> do
    let option name = lookup name given
        flag name = (name, "") `elem` given
        local = host `elem` ["localhost", "127.0.0.1", "::1", "[::1]"]
        security | secure          = Tls
                 | flag "starttls" = StartTls
                 | otherwise       = Plain
    -- A password crossing a network as it is, is anyone's on the way.
    if security == Plain && not local && not (flag "insecure")
      then quit "this would send passwords across the network as they are: use ldaps://, or --starttls (or say --insecure, on a network you trust)"
      else do
        find <- case (option "user-dn", option "base") of
          (Just pattern', Nothing) | "{}" `T.isInfixOf` T.pack pattern' -> pure (Pattern (T.pack pattern'))
          (Nothing, Just base) -> do
            asWhom <- case option "bind-dn" of
              Nothing -> pure Nothing
              Just dn -> do
                let variable = fromMaybe "NOODLEOS_LDAP_PASSWORD" (option "bind-password-env")
                secret <- lookupEnv variable >>= maybe (quit ("the password of " <> dn <> " isn't set: " <> variable <> " (and is it among the plugin's `env`?)")) pure
                pure (Just (T.pack dn, T.pack secret))
            pure Search { base = T.pack base, attribute = T.pack (fromMaybe "uid" (option "attribute")), memberOf = T.pack <$> option "member-of", asWhom }
          _ -> usage
        let directory = Directory { host, port, security, trusting = option "ca", find }
        servePasswords (T.pack (fromMaybe "LDAP" (option "label"))) "bx-sitemap" (isPasswordOf directory)
  _ -> usage
  where
    -- "--name value" pairs; "--starttls" and "--insecure" stand alone.
    pairs = \case
      [] -> Just []
      ('-' : '-' : name) : rest
        | name `elem` ["starttls", "insecure"] -> ((name, "") :) <$> pairs rest
        | name `elem` ["user-dn", "base", "attribute", "member-of", "bind-dn", "bind-password-env", "ca", "label"], value : rest' <- rest -> ((name, value) :) <$> pairs rest'
      _ -> Nothing
    quit why = hPutStrLn stderr ("noodleos-auth-ldap: " <> why) >> exitFailure
    usage = quit $ unlines
      [ "usage:"
      , "  noodleos-auth-ldap URL --user-dn PATTERN      someone's DN, written from their name:"
      , "                                                \"uid={},ou=people,dc=example,dc=com\", \"{}@example.com\""
      , "  noodleos-auth-ldap URL --base DN [...]        someone's entry, searched for under a base:"
      , "      --attribute NAME           the attribute their name is in (default uid; Active Directory: sAMAccountName)"
      , "      --member-of DN             only members of this group"
      , "      --bind-dn DN               who searches, if the directory doesn't let anyone"
      , "      --bind-password-env VAR    the variable with that account's password (default NOODLEOS_LDAP_PASSWORD)"
      , "either way:"
      , "      --starttls                 start TLS on an ldap:// connection"
      , "      --ca FILE                  trust these certificates (PEM), not the system's"
      , "      --insecure                 let passwords cross the network as they are"
      , "      --label TEXT               what people see it called (default LDAP)"
      , "URL is ldaps://host[:port] or ldap://host[:port]."
      ]
