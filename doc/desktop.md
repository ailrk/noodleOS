# The desktop

On a computer, noodleOS works like a small desktop. Files and plugins open in windows with
a taskbar at the bottom. The **Home** tab in the sidebar is the desktop itself: pin any
file or folder there with **Add to Home** in its menu, and arrange the icons however you
like. Workspaces (bottom left) let you keep separate sets of windows.

To keep icons together, put them in a **box**, like a folder on a phone's home screen:
select several (drag a rectangle over them, or Ctrl-click), right-click and choose
**Put in a box**. Click a box to see what's in it; drop icons on it to add them, and drag
one out of the open box to put it back on the desktop. A selection also moves together.

Windows, Home icons and workspaces are synced. Open noodleOS in a second tab and you see
the same desktop; when login is configured, it also follows you to other devices. Each
window's title bar has a small badge saying whether it's local to the tab, synced, or
offline and catching up.

Everyone has a room of their own: their desktop, showing what they themselves may see
(nothing, for someone with no grants). People can also share one, in a **room** (the Users
tool, under Rooms). Everyone in a room has the same windows, Home and workspaces, changing
live for all of them. A room also grants access: an admin makes the room and says what it
grants, like a user's own grants, and whoever is in it may do that, besides what they may do
anyway. So what's pinned or open on the room's desktop is something everyone in it can
open. An admin adds people to a room, to as many rooms as they like; whoever was added goes
in and out when they want (the Rooms tab shows who is in each right now). Go back, and
you're in your own room as you left it, with your own grants only.

With login configured, you also see who else has the desktop open and where they are. Each
other person, tab or device is a small coloured circle on the taskbar; hover it for the
name, browser and place, click it to go there. The same circle sits on the title bar of
the window they have in front, and next to their workspace in the workspace list. It's
live only: nothing about it is stored.

This works without a central lock: every change carries a timestamp and the replicas
merge what they have, so edits made at the same time in two places both survive. The code
is in `js/src/sync/` and `noodleos/server/NoodleOS/Server/WorkspaceDoc.hs`, if you're curious.

## Synced folders

A folder of a storage can be kept the same on a machine of yours, the way
Dropbox keeps one: change a file on either side and the other follows.

In Settings → Sync, make a device: a name, the storage, the folder. You're
shown a line to type on the machine, once:

```
noodle-sync init https://your.server <token> ~/noodle
cd ~/noodle && noodle-sync run
```

`noodle-sync` is a small program of its own (`sync/`, C; `just build_sync`
makes `sync/dist/noodle-sync`). `run` keeps the folder the same until it's
stopped, `once` makes it the same now, `status` says what would be done.

- The token lets its device do, in that one folder, what you may do there,
  and nothing else. Take the device away in Settings and it lets nothing in.
- Nothing is asked again and again: the machine is told by its system when
  a file there changes, and by the server when one here does.
- A file changed on both sides is never written over: what's on the machine
  is kept beside it as "name (conflict, machine, date)", and both are then
  on both sides.
- Files are told apart by size and time; links aren't synced; a file is
  sent whole, several files at once. For `https://` the `curl` program does the talking.
- Linux for now: the rest of the program is written to one small boundary
  (`sync/src/os/os.h`) that the other systems are still to be written for.

## Changing settings from the UI

The gear icon in the bottom right opens the Settings window. There an admin can add and
remove targets and plugins, and set the language of new sign-ins, without restarting. The
changes are kept in the state file (`--state`), with sessions, share links and history, so
they're there after a restart. Your config files are never edited, and what they declare
wins: a language set in the config file is the default after a restart, whatever Settings
chose, and their targets show up in Settings locked. Settings → Export gives the changes as
a config file.

Everyone has a few things of their own there. A picture of themselves (Profile): it's cut
square and small in the browser, kept in the state file, and shown wherever they are, in
the Users tool and on the circles of who's here. Light or dark, which is kept in the browser
(the config's `theme` is only what a browser shows before it has chosen). And their
language, which changes the page in place.

## Themes

Besides `theme = "dark" | "light"`, you can change the colors of either theme:

```toml
[dark-theme]
frontground = "#e0e0e0"
background1 = "#1b2426"
background2 = "#202b2d"
background3 = "#2a3739"
primary     = "#2aa198"
secondary   = "#f06292"
tertiary    = "#b58900"
dark        = "#101618"
light       = "#f4f8f8"
```

All nine colors are needed, as `#rrggbb`.
