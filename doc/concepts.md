# How it works

The pieces noodleOS is made of, and how they fit. Read this once and the other pages make
sense.

## The pieces

| | |
| --- | --- |
| **Storage** | A place files are kept: a folder, a bucket, a share. Called a *target* in the config. Each is one entry in the sidebar. |
| **Storage plugin** | A program that serves one kind of storage (S3, SFTP, …). noodleOS starts it and talks to it over a pipe. Folders on the machine need none. |
| **Auth plugin** | A program that says who someone is (LDAP, a password file, Google). Also started by noodleOS. |
| **JavaScript plugin** | Code the page runs: a viewer, a tool, a game, a menu entry. Everything on Home is one. |
| **User** | Someone who can log in, with *grants*: what they may list, read, write, delete and share, per storage and folder. |
| **Room** | A desktop that several people share, with grants of its own. |
| **Workspace** | One set of windows and its Home. A room has as many as you make. |
| **Window** | A file's viewer, a tool, a game. Windows can be joined by *cables*. |

noodleOS itself is one program. It serves the page, keeps the state file, and runs the
storage and auth plugins as child processes. Nothing else needs to be running.

## Project, room, workspace

Three levels, each inside the one before:

```
project                      everything this noodleOS holds
├── your room                your own desktop: only you are in it
│   ├── Workspace 1          windows, cables, Home
│   └── Workspace 2
├── a room "Game night"      a desktop its members share
│   └── Workspace 1
└── everyone else's own room
```

**A room** is a desktop. Everyone has one of their own ("My room" on the taskbar), which
shows the storage they themselves may see. An admin makes other rooms in the Users tool,
says what each grants, and adds people. Whoever was added goes in and out when they like
(the room's name on the taskbar, or Users → Rooms).

In a room, everyone has the same workspaces, windows and Home, changing live for all of
them. The room's grants are added to each person's own while they are in it, so what is
pinned or open there is something everyone there can open. Back in your own room you have
your own grants only.

**A workspace** is one screen of a room: its windows, the cables between them, and its
Home (pinned files, where the tool icons are, boxes). Switch between them at the bottom
left. Which workspace you are looking at is yours alone: two people in a room can be on
different ones.

**The project** is all of it. Settings → State saves any of the three levels to a file
and takes one back in: a workspace (anyone), a room or the whole project (admins). What
is taken in is added beside what is there, never over it.

Without logins there is one person and one room, and it stays in that browser.

## How the desktop syncs

A room's desktop is one document: its workspaces, windows, cables, Home, and what plugins
keep in their windows. Every browser that has the room open holds a copy, and so does the
server. They stay the same without any of them being in charge.

**The document is a CRDT.** Each field of each thing is kept with a stamp saying when it
was written. Merging two copies keeps, field by field, the one with the later stamp. Since
that gives the same answer in any order and any number of times, copies that have seen the
same changes are equal. Two people moving different windows at once both keep their move.
Two people moving the same window: the later one wins.

- **Stamps** come from a hybrid logical clock (wall time, a counter, the copy's id). A
  change made after seeing a document always beats what was in it, even when device clocks
  disagree.
- **Deleting** is a field too (`alive`), so closing and reopening follow the same rule.
- **Text** that several people type into is different: it merges character by character
  (a Fugue sequence CRDT), so two people typing in one note both keep their words.

**How a change travels:**

1. You move a window. The page stamps the change and merges it into its copy.
2. It saves the copy in the browser (IndexedDB) and posts it to your other tabs.
3. It sends it to the server (`PUT /workspace/state`). The server merges, keeps the result
   in the state file, and answers with what it has.
4. The server tells everyone else who has the room open, over the page's event stream.
   Their pages fetch and merge.

Offline, changes are kept in the browser and sent when the server answers again. The
window's badge says so.

**What is not synced:** which workspace a tab shows, which window is in front, and how
windows are stacked. Those are each tab's own.

The code is small and separate: `js/src/sync/doc.ts` (the document), `text.ts` (shared
text), `sync.ts` (when to send what, as a state machine), and the server's side in
`noodleos/core/NoodleOS/WorkspaceDoc.hs`. Both sides run the same test cases so they
always pick the same winner.

## How far a window syncs

Each window has a badge at the left of its title bar:

| Badge | Level | What follows you to other tabs, devices and people in the room |
| --- | --- | --- |
| A screen | **Local** | Nothing. The window is in this tab only. |
| A cloud | **Synced** | That it is open, where it is, its size, its cables. |
| A merge sign | **Live** | All of that, and what is in it: the plugin keeps its state in the document. |
| Wi-fi off | Offline | Synced or live, waiting for the server. |

Which level a window has depends on how its plugin is written, see
[JavaScript plugins](plugins.md#sync-levels). A photo's window is synced (everyone sees
the same photo open). A note or a game table is live. The calculator is local.

## Who's here

With logins, the page also shows who else has the room open: a coloured circle per person
and tab on the taskbar, on the window they have in front, and beside their workspace.
Chat bubbles and a game's passing moves travel the same way.

This is separate from the document and kept nowhere. The server passes it on as it
happens and forgets a tab it has not heard from for a minute.

## What is kept where

| | |
| --- | --- |
| **Your files** | In the storage, untouched. noodleOS adds no database or metadata of its own to them. |
| **The state file** (`--state`) | Users and grants, rooms, every desktop document, sessions, share links, settings changed in the browser, plugins added there. One SQLite file. |
| **Config files** | What you wrote. Never edited by noodleOS; what they say wins over Settings. |
| **The browser** | Its copy of the desktop, the theme, which workspace it shows. |
| **Memory only** | Who's here, chat, the cache of folder listings. |

Back up the state file and your config and you have everything but the files themselves.
