-- |
-- Maintainer  :  jimmy@ailrk.com
-- Copyright   :  (c) 2025-present Jinyang yao
--
-- This module implements the toml parser of configuration file. Config generated
-- from the config file will be combined with options to create the final `Config`.
-- Note, there are some configurations only available in the config file. e.g
module NoodleOS.Config.Toml
  ( parseConfigFile
  , serializeConfig
    -- * Pieces, for the state file (NoodleOS.State)
  , decodeTarget
  , targetToTable
  , parseTheme
  , encodeTheme
  , parseLocale
  , encodeLocale
  ) where

import NoodleOS.Prelude
import NoodleOS.Config
import NoodleOS.Locale (Locale)
import NoodleOS.Locale qualified as Locale
import NoodleOS.Plugin qualified as Plugin
import NoodleOS.Sidecar.Client (PluginConfig(..))
import NoodleOS.Theme (Theme (..), CustomTheme(..))
import Data.Map.Strict qualified as Map
import Network.URI qualified as URI
import System.FilePath.Extended (expandVars)
import NoodleOS.Backend qualified as Backend
import Text.Toml (TomlTable, TomlValue(..), TomlError(..))
import Text.Toml qualified as Toml
import Log (LogLevel (..))


------------------------------------------------------------
-- Public API

serializeConfig :: Config Maybe -> Text
serializeConfig = Toml.encode . configToTable


parseConfigFile :: Maybe FilePath -> IO (Config Maybe)
parseConfigFile Nothing = pure mempty
parseConfigFile (Just filePath) = do
  let wrong (TomlError why) = throwIO (userError (filePath <> ": " <> txt_unpack why))
  tbl <- Toml.parseFile filePath >>= either wrong pure
  cfg <- either wrong pure (decodeConfig tbl)
  expandTargetEnvVars cfg
  where
    -- "$HOME/Documents": environment variables in any target setting.
    expandTargetEnvVars c = do
      let expandValue (TString t) = TString . txt_pack <$> expandVars (txt_unpack t)
          expandValue v           = pure v
          expand t = (\s -> t { settings = s }) <$> traverse expandValue t.settings
      targets' <- traverse expand (coerce @_ @[TargetConfig] c.targets)
      stateFile' <- traverse expandVars c.stateFile    -- state = "$HOME/…"
      pure $ c { targets = coerce @_ @Targets targets', stateFile = stateFile' }


------------------------------------------------------------
-- Decode

decodeConfig :: TomlTable -> Either TomlError (Config Maybe)
decodeConfig tbl = do
  port                  <- Toml.getOptInt  "port"       tbl
  theme_                <- Toml.getOptText "theme"      tbl >>= traverse parseTheme
  verbosity_            <- Toml.getOptText "verbosity"  tbl >>= traverse parseVerbosity
  readOnly              <- Toml.getOptBool "readonly"   tbl
  locale_               <- Toml.getOptText "locale"     tbl >>= traverse parseLocale
  customThemeDark       <- fmap (fmap (Just . CustomThemeDark)) (decodeOptTheme "dark-theme"  tbl)
  customThemeLight      <- fmap (fmap (Just . CustomThemeLight)) (decodeOptTheme "light-theme" tbl)
  targetTbls            <- Toml.getArrayOfTables "target" tbl
  -- Users aren't in the config any more: say so, and what there is instead.
  when (Map.member "login" tbl || Map.member "admins" tbl) $
    Left (TomlError "[[login]] and admins are gone: set setup_secret, open noodleOS, and make the first admin there (everyone else is added in its Users tool)")
  setupSecret           <- Toml.getOptText "setup_secret" tbl
  -- Signing in through a provider is an auth plugin's now: say so, and what to write.
  when (Map.member "oidc" tbl) $
    Left (TomlError "[[oidc]] is gone: signing in through an OpenID Connect provider is an auth plugin now. Write it as [[auth_plugin]] with the same name, command = [\"noodleos-auth-oidc\", \"<issuer>\", \"--client-id\", \"<client_id>\", \"--redirect-uri\", \"<redirect_uri>\"] and env = [\"NOODLEOS_OIDC_CLIENT_SECRET\"], with the client secret in that variable (doc/login.md)")
  -- Plugins are JavaScript now: say so, and where they go.
  when (Map.member "plugin" tbl) $
    Left (TomlError "[[plugin]] is gone: plugins are JavaScript now. Write it as one (doc/plugins.md) and name the file in plugin_js, or add it in Settings")
  pluginJsFiles         <- Toml.getStringArray   "plugin_js" tbl
  pluginStores          <- Toml.getStringArray   "plugin_store" tbl
  jsPluginTbls          <- Toml.getArrayOfTables "js_plugin" tbl
  jsPlugins             <- traverse Plugin.decodeJsPlugin jsPluginTbls
  backendPluginTbls     <- Toml.getArrayOfTables "backend_plugin" tbl
  backendPlugins        <- traverse decodeBackendPlugin backendPluginTbls
  authPlugins           <- Toml.getArrayOfTables "auth_plugin" tbl >>= traverse decodeAuthPlugin
  stateFile             <- fmap txt_unpack <$> Toml.getOptText "state" tbl
  trustProxy            <- Toml.getOptBool "trust_proxy" tbl
  targets               <- Targets               <$> traverse decodeTarget  targetTbls
  pure Config
    { port                  = port
    , theme                 = theme_
    , verbosity             = verbosity_
    , readOnly              = readOnly
    , locale                = locale_
    , customThemeDark       = customThemeDark
    , customThemeLight      = customThemeLight
    , targets               = targets
    , pluginJsFiles         = pluginJsFiles
    , pluginStores          = map txt_pack pluginStores
    , jsPlugins             = jsPlugins
    , backendPlugins        = backendPlugins
    , authPlugins           = authPlugins
    , stateFile             = stateFile
    , trustProxy            = trustProxy
    , setupSecret           = setupSecret
    }


decodeTarget :: TomlTable -> Either TomlError TargetConfig
decodeTarget tbl = do
  typ <- Toml.getText "type" tbl
  let settings = Map.delete "type" tbl
  -- A bad target of a built-in type fails at load; other types may be backend
  -- plugins', checked when the plugin opens them.
  sequence_ (Backend.checkTarget typ settings)
  pure TargetConfig { backend = typ, settings = settings }


-- | A [[backend_plugin]]: the target type it provides, the program to start,
-- and the environment variables it may see.
decodeBackendPlugin :: TomlTable -> Either TomlError PluginConfig
decodeBackendPlugin tbl = do
  typ     <- Toml.getText "type" tbl
  command <- Toml.getStringArray "command" tbl
  env     <- Toml.getStringArray "env" tbl
  when (null command) (Left (TomlError ("backend_plugin " <> typ <> ": command is empty")))
  pure PluginConfig { typeName = typ, command = command, env = env }


-- | An [[auth_plugin]]: its name (what the users made through it are bound
-- to), the program to start, and the environment variables it may see.
decodeAuthPlugin :: TomlTable -> Either TomlError PluginConfig
decodeAuthPlugin tbl = do
  name    <- Toml.getText "name" tbl
  command <- Toml.getStringArray "command" tbl
  env     <- Toml.getStringArray "env" tbl
  when (null command) (Left (TomlError ("auth_plugin " <> name <> ": command is empty")))
  when (name == "password") (Left (TomlError "auth_plugin: \"password\" is noodleOS's own way; give the plugin another name"))
  pure PluginConfig { typeName = name, command = command, env = env }


decodeCustomTheme :: TomlTable -> Either TomlError CustomTheme
decodeCustomTheme tbl = CustomTheme
  <$> getHex "frontground"
  <*> getHex "background1"
  <*> getHex "background2"
  <*> getHex "background3"
  <*> getHex "primary"
  <*> getHex "secondary"
  <*> getHex "tertiary"
  <*> getHex "dark"
  <*> getHex "light"
  where
    getHex k = do
      t <- Toml.getText k tbl
      if "#" `txt_isPrefixOf` t && txt_length t == 7
        then Right t
        else Left (TomlError ("invalid color hex: " <> t))


decodeOptTheme :: Text -> TomlTable -> Either TomlError (Maybe CustomTheme)
decodeOptTheme key tbl =
  Toml.getOptTable key tbl >>= traverse decodeCustomTheme

------------------------------------------------------------
-- Encode

configToTable :: Config Maybe -> TomlTable
configToTable cfg = Map.fromList $ concat
  [ optKV "port"      TInt                        cfg.port
  , optKV "theme"     (TString . encodeTheme)     cfg.theme
  , optKV "verbosity" (TString . encodeVerbosity) cfg.verbosity
  , optKV "readonly"  TBool                       cfg.readOnly
  , optKV "locale"    (TString . encodeLocale)    cfg.locale
  , optKV "state"     (TString . txt_pack)        cfg.stateFile
  , optKV "trust_proxy" TBool                     cfg.trustProxy
  , aoTs  "target"    (map targetToTable  (coerce cfg.targets))
  , aoTs  "js_plugin" (map Plugin.jsPluginToTable cfg.jsPlugins)
  , pluginJsKV cfg.pluginJsFiles
  , [ ("plugin_store", TArray (map TString cfg.pluginStores)) | not (null cfg.pluginStores) ]
  , darkThemeEntry
  , lightThemeEntry
  ]
  where
    optKV _ _ Nothing  = []
    optKV k f (Just v) = [(k, f v)]

    aoTs _ []  = []
    aoTs k ts  = [(k, TArrayOfTables ts)]

    pluginJsKV []  = []
    pluginJsKV fs  = [("plugin_js", TArray (map (TString . txt_pack) fs))]

    darkThemeEntry = case join cfg.customThemeDark of
      Nothing -> []
      Just ct -> [("dark-theme",  TTable (themeToTable (coerce ct)))]

    lightThemeEntry = case join cfg.customThemeLight of
      Nothing -> []
      Just ct -> [("light-theme", TTable (themeToTable (coerce ct)))]


targetToTable :: TargetConfig -> TomlTable
targetToTable t = Map.insert "type" (TString t.backend) t.settings


themeToTable :: CustomTheme -> TomlTable
themeToTable ct = Map.fromList
  [ ("frontground", TString ct.frontground)
  , ("background1", TString ct.background1)
  , ("background2", TString ct.background2)
  , ("background3", TString ct.background3)
  , ("primary",     TString ct.primary)
  , ("secondary",   TString ct.secondary)
  , ("tertiary",    TString ct.tertiary)
  , ("dark",        TString ct.dark)
  , ("light",       TString ct.light)
  ]


------------------------------------------------------------
-- Helpers

parseTheme :: Text -> Either TomlError Theme
parseTheme "dark"  = Right Dark
parseTheme "light" = Right Light
parseTheme t       = Left (TomlError ("unknown theme: " <> t))

encodeTheme :: Theme -> Text
encodeTheme Dark  = "dark"
encodeTheme Light = "light"


parseVerbosity :: Text -> Either TomlError LogLevel
parseVerbosity "info"      = Right LogInfo
parseVerbosity "attention" = Right LogAttention
parseVerbosity "trace"     = Right LogTrace
parseVerbosity t           = Left (TomlError ("unknown verbosity: " <> t))

encodeVerbosity :: LogLevel -> Text
encodeVerbosity LogInfo      = "info"
encodeVerbosity LogAttention = "attention"
encodeVerbosity LogTrace     = "trace"


parseLocale :: Text -> Either TomlError Locale
parseLocale t = maybe (Left (TomlError ("unknown locale: " <> t))) Right (Locale.fromCode t)

encodeLocale :: Locale -> Text
encodeLocale = Locale.code
