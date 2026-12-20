{-# LANGUAGE TemplateHaskell #-}
-- | The JavaScript plugins that come with noodleOS: plugin files like the
-- config's (`plugin_js`), kept in the binary.
--
-- Always:
--
--   * the document viewers (data/viewers.js): Word, Excel, PowerPoint, CSV,
--     Markdown, web pages, PDFs and zips, opened in a window.
--   * the desktop tools (data/tools): a calculator, notes, a clock and the
--     like, each an icon on Home; and, for an admin, Telemetry (how this
--     noodleOS is doing).
--
-- (A file added to one of the folders is taken in when this module is next
-- compiled: change something here, a word of this will do.)
--
-- Where there are logins (there's someone to tell from someone else):
--
--   * the Users tool (data/users.js): everyone sees who's here and the rooms
--     (NoodleOS.Server.People); an admin also manages users and grants
--     (NoodleOS.Server.Admin).
--   * chat bubbles (data/chat.js): what people in a workspace say to each
--     other, passed on by NoodleOS.Server.Presence.
--   * the board games (data/games): a table everyone sees and a hand for
--     each player, which only they see.
module NoodleOS.BuiltinPlugins (always, withLogins) where

import NoodleOS.Prelude
import Data.FileEmbed qualified as FileEmbed
import NoodleOS.Plugin (PluginJsFile(..))


-- | Those of every noodleOS.
always :: [PluginJsFile]
always =
  one "viewers.js" $(FileEmbed.makeRelativeToProject "data/viewers.js" >>= FileEmbed.embedFile)
  : folder "tools" $(FileEmbed.makeRelativeToProject "data/tools" >>= FileEmbed.embedDir)


-- | Those of a noodleOS people sign in to.
withLogins :: [PluginJsFile]
withLogins =
  [ one "users.js" $(FileEmbed.makeRelativeToProject "data/users.js" >>= FileEmbed.embedFile)
  , one "chat.js"  $(FileEmbed.makeRelativeToProject "data/chat.js" >>= FileEmbed.embedFile)
  ] <> folder "games" $(FileEmbed.makeRelativeToProject "data/games" >>= FileEmbed.embedDir)


one :: Text -> ByteString -> PluginJsFile
one name bytes = PluginJsFile { file = name <> " (built in)", source = Right (txt_decode bytes) }


-- | Every file of a folder, the kit the others are made with (kit.js) first.
folder :: Text -> [(FilePath, ByteString)] -> [PluginJsFile]
folder name files =
  [ one (name <> "/" <> txt_pack file) bytes | (file, bytes) <- sortOn (\(file, _) -> (file /= "kit.js", file)) files ]
