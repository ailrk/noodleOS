{-# LANGUAGE TemplateHaskell #-}
-- | The JavaScript plugins that come with noodleOS: plugin files like the
-- config's (`plugin_js`), kept in the binary.
--
-- Always:
--
--   * the document viewers (viewers/): Word and PowerPoint documents,
--     Markdown, JSON, web pages, PDFs and zips, opened in a window; tables
--     (CSV, Excel workbooks) opened as a sheet that's changed and saved.
--   * the desktop tools (tools/): a calculator, notes, a clock, a photo
--     filter and the like, each an icon on Home; and, for an admin, Telemetry (how this
--     noodleOS is doing).
--
-- They're written in js/plugins, as plain scripts (a plugin is run from its
-- text, as one someone adds in Settings is), and `just buildjs` copies them
-- to data/plugins, from where they're taken in here. (A file added to one of
-- the folders is taken in when this module is next compiled: change
-- something here, a word of this will do.)
--
-- Where there are logins (there's someone to tell from someone else):
--
--   * the Users tool (users.js): everyone sees who's here and the rooms
--     (NoodleOS.Server.People); an admin also manages users and grants
--     (NoodleOS.Server.Admin).
--   * chat bubbles (chat.js): what people in a workspace say to each
--     other, passed on by NoodleOS.Server.Presence.
--   * the board games (games/): a table everyone sees and a hand for
--     each player, which only they see.
module NoodleOS.BuiltinPlugins (always, withLogins) where

import NoodleOS.Prelude
import Data.FileEmbed qualified as FileEmbed
import NoodleOS.Plugin (PluginJsFile(..))


-- | Those of every noodleOS.
always :: [PluginJsFile]
always =
  folder "viewers" $(FileEmbed.makeRelativeToProject "data/plugins/viewers" >>= FileEmbed.embedDir)
  <> folder "tools" $(FileEmbed.makeRelativeToProject "data/plugins/tools" >>= FileEmbed.embedDir)


-- | Those of a noodleOS people sign in to.
withLogins :: [PluginJsFile]
withLogins =
  [ one "users.js" $(FileEmbed.makeRelativeToProject "data/plugins/users.js" >>= FileEmbed.embedFile)
  , one "chat.js"  $(FileEmbed.makeRelativeToProject "data/plugins/chat.js" >>= FileEmbed.embedFile)
  ] <> folder "games" $(FileEmbed.makeRelativeToProject "data/plugins/games" >>= FileEmbed.embedDir)


one :: Text -> ByteString -> PluginJsFile
one name bytes = PluginJsFile { file = name <> " (built in)", source = Right (txt_decode bytes) }


-- | Every file of a folder, the kit the others are made with (kit.js) first.
folder :: Text -> [(FilePath, ByteString)] -> [PluginJsFile]
folder name files =
  [ one (name <> "/" <> txt_pack file) bytes | (file, bytes) <- sortOn (\(file, _) -> (file /= "kit.js", file)) files ]
