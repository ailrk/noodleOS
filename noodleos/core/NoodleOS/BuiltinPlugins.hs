{-# LANGUAGE TemplateHaskell #-}
-- | The JavaScript plugins that come with noodleOS: plugin files like the
-- config's (`plugin_js`), kept in the binary.
--
-- Where there are logins (there's someone to tell from someone else):
--
--   * the Users tool (data/users.js): everyone sees who's here and the rooms
--     (NoodleOS.Server.People); an admin also manages users and grants
--     (NoodleOS.Server.Admin).
--   * chat bubbles (data/chat.js): what people in a workspace say to each
--     other, passed on by NoodleOS.Server.Presence.
--   * the board games (data/games): a table everyone sees and a hand for
--     each player, which only they see. The kit they share comes first.
module NoodleOS.BuiltinPlugins (withLogins) where

import NoodleOS.Prelude
import Data.FileEmbed qualified as FileEmbed
import NoodleOS.Plugin (PluginJsFile(..))


-- | Those of a noodleOS people sign in to.
withLogins :: [PluginJsFile]
withLogins =
  [ PluginJsFile { file = "users.js (built in)", source = Right (txt_decode $(FileEmbed.makeRelativeToProject "data/users.js" >>= FileEmbed.embedFile)) }
  , PluginJsFile { file = "chat.js (built in)",  source = Right (txt_decode $(FileEmbed.makeRelativeToProject "data/chat.js" >>= FileEmbed.embedFile)) }
  ] <> games
  where
    -- Every file in data/games, the kit the others are made with first.
    games = [ PluginJsFile { file = "games/" <> txt_pack name <> " (built in)", source = Right (txt_decode bytes) }
            | (name, bytes) <- sortOn (\(name, _) -> (name /= "kit.js", name)) $(FileEmbed.makeRelativeToProject "data/games" >>= FileEmbed.embedDir) ]
