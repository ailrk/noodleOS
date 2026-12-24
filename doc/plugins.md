# JavaScript plugins

A plugin is JavaScript that the page runs. Viewers, tools, games, chat: everything on Home
is one, and the ones that come with noodleOS are written the same way as yours.

On this page: [loading one](#loading-a-plugin) · [what it can add](#what-a-plugin-can-add) ·
[windows](#windows) · [sync levels](#sync-levels) · [shared state](#shared-state) ·
[nodes and cables](#nodes-and-cables) · [data on a cable](#data-on-a-cable) ·
[people](#people-seats-and-messages) · [working with files](#working-with-files) ·
[the `ui` object](#the-ui-object) ·
[what comes with noodleOS](#what-comes-with-noodleos)

## Loading a plugin

| How | Where it's kept | Who gets it |
| --- | --- | --- |
| `plugin_js = ["/path/hello.js"]` in the config, or `--plugin-js` | The file | Everyone |
| Settings → Plugins → Add plugin (type it, or drop a `.js` file) | The state file | Everyone |
| The Plugin Store tool, from a [store](#plugin-stores) | The state file | Everyone |

A dropped file is tried first, and refused with the reason if it doesn't run or registers
nothing.

A plugin added in Settings is edited there too. Edit opens its code in a window: Try runs
what you typed in your page only, Save makes it the plugin's code for everyone. Every
version is kept, named by the hash of its content, and an earlier one can be restored. A
save says which version it started from, and is refused if someone else saved meanwhile.

If a plugin fails to load or throws, noodleOS shows the error. Settings → Debug lists the
problems, and for an admin also the programs the server runs (storage and auth plugins):
whether each is running, and what it last printed.

## What a plugin can add

A plugin registers itself and says what it adds. Each part is optional.

```js
window.noodleos.registerPlugin({
  name: 'Hello',
  description: 'Says hi.',            // shown in Settings → Plugins
  icon: 'bx-wrench',                  // a Boxicons class, a URL, or a data: image

  contextMenu: [ … ],   // entries in a file's menu
  toolbar:     [ … ],   // buttons in the top bar while a file is selected
  viewer:      [ … ],   // what opening a kind of file does
  desktop:     { … },   // a tool: an icon on Home that opens a window
  node:        { … },   // a window with inputs and an output, joined to others by cables
  ambient:     { … },   // something always there, not in a window
  opens:       [ … ],   // a kind of thing it opens when another plugin asks
});
```

| Part | It is | Example that comes with noodleOS |
| --- | --- | --- |
| `contextMenu` | An entry in the menu of matching files | |
| `toolbar` | A button while one matching file is selected | |
| `viewer` | What opens a matching file, in place of the built-in viewer | PDF, Markdown, CSV, Word, zip |
| `desktop` | An icon on Home; a click runs `desktop.run(ui)` | Calculator, Colour Picker |
| `node` | A window that takes and gives data over cables | Note, Sketch Pad, the games |
| `ambient` | Runs with the desktop until switched off in Settings → Plugins | Chat bubbles |
| `opens` | Answers `ui.open(kind, subject)` from any plugin | The plugin code editor |

### Menu entries, toolbar buttons and viewers

All three are lists of entries that match files and then run a script or open a URL:

```js
contextMenu: [{ mime: 'image', label: 'Edit in Photopea', url: 'https://www.photopea.com#src={share_url}' }],
toolbar:     [{ mime: 'application/pdf', label: 'Word count', script: (file, ui) => ui.notify(file.fileName) }],
viewer:      [{ mime: 'application/x-tar', ext: ['tar'], script: async (file, ui) => { /* fetch(file.url), open a window */ } }],
```

- `mime` matches by prefix (`image` matches `image/png`). `ext` matches the file's ending
  (`['docx']`), for kinds a server doesn't always name.
- A folder's kind is `inode/directory`: an entry with that `mime` is in a folder's menu.
- An empty `mime` in `contextMenu` puts the entry in the menu of an empty spot. Its script
  is given the folder that's open, as a file is: `filePath` is the folder's path (empty at
  the storage's top), `mimeType` is `inode/directory`.
- `script(file, ui)` gets the file: `filePath`, `fileName`, `mimeType`, `targetId` (its
  storage) and `url` (its bytes: `fetch(file.url)`).
- `url` opens in a new tab, with `{file_path}`, `{file_name}`, `{mime_type}` and
  `{share_url}` filled in. `{share_url}` is a public share link, so another site can
  download the file; noodleOS reuses an existing link, or asks before making one.

### Tools

```js
icon: 'bx-wrench',
desktop: {
  label: 'Hello',        // its name on Home (default: the plugin's name)
  group: 'Tools',        // the box on Home it starts in
  run(ui) { const w = ui.window({ title: 'Hello' }); w.body.textContent = 'Hi!'; w.show(); },
},
```

A plugin that opens a window (it has `desktop.run`, or it's a node) gets an icon on Home
without asking. `desktop: false` keeps it off: a window only another plugin opens, like a
game's hand.

### Ambient plugins

Not a window: a part of the desktop that starts with it and runs until it's switched off
in Settings → Plugins (each browser's own choice).

```js
ambient: {
  run(ui) {
    const layer = ui.layer();                 // an element over the desktop to draw in
    ui.hotkey('Alt+T', () => { /* … */ });    // a key, anywhere on the page
    ui.taskbarButton({ icon: 'bx-time', label: 'Clock', run: () => { /* … */ } });
    return () => { /* when it's switched off */ };
  },
},
```

### Opening something with another plugin

A plugin doesn't call another plugin. It asks for a kind of thing to be opened, and a
plugin that says it opens that kind does it. Neither knows the other, so either can be
replaced; when several open the same kind, each person chooses which.

```js
ui.open('plugin-script', script);                       // asks (false if nobody opens it)
registerPlugin({ name: 'My editor',                     // answers
  opens: [{ kind: 'plugin-script', label: 'My editor', run(script, ui) { /* … */ } }] });
```

`file` opens a file as a click in the list does: `ui.open('file', { targetId, path, name, mime })`.
`edit-file` opens it in the text editor (`{ targetId, path, name }`).

`plugin-script` is a plugin's code, to edit: `{ name, hash, source, run(source),
save(source) }`. A plugin that opens it can be chosen as the editor in Settings → Plugins.

## Windows

```js
const win = ui.window({ title: 'Hello', width: 320, height: 200 });
win.body.append(…);   // an element: put anything in it
win.show();
win.close();
```

## Sync levels

How much of a window other tabs, devices and people in the [room](concepts.md#project-room-workspace)
see depends on how the plugin is written. The badge at the left of the title bar says
which it is.

| Level | Badge | The plugin | What is shared |
| --- | --- | --- | --- |
| **Local** | A screen | Opens its window from `desktop.run`, a menu entry or a viewer script | Nothing. It's in this tab only, and gone on reload. |
| **Synced** | A cloud | Is a `node` | The window: that it's open, where, its size, its cables. Each tab runs the plugin itself and starts it fresh. |
| **Live** | A merge sign | Is a `node` and keeps `win.state` or `win.text` | The window and what's in it. Everyone sees the same thing change. |

So: a calculator is fine local. To have a window follow you or be seen by others, make
the plugin a node (it needs no inputs or output to be one). To have its contents follow
too, keep them in `win.state` or `win.text`, not in variables.

`win.state` and `win.text` work in a local window as well, with the same API: they just
stay in the tab.

## Shared state

Both are kept in the room's document, which is a CRDT: see
[How the desktop syncs](concepts.md#how-the-desktop-syncs).

**`win.state(key, initial)`**: a JSON value. The last write wins.

```js
const pattern = win.state('pattern', '');       // key, and its value until first set
input.value = pattern.get();
input.oninput = () => pattern.set(input.value);
pattern.subscribe(v => { input.value = v; });   // changes from elsewhere (not your own sets)
```

Each key is its own value: two people setting different keys at once both win; for one
key the later set wins. Put things that must change together under one key.

**`win.text(key)`**: text several people edit at once. Edits merge character by
character, so nobody's typing is lost.

```js
const text = win.text('body');
textarea.value = text.get();
textarea.oninput = () => text.set(textarea.value);    // records only what changed
text.subscribe((value, move) => {                     // someone else typed: keep the caret
  const [start, end] = [move(textarea.selectionStart), move(textarea.selectionEnd)];
  textarea.value = value;
  textarea.setSelectionRange(start, end);
});
```

**State must say everything.** Another device shows the window from its state alone, not
from what your tab has on screen. The photo viewer keeps `{ targetId, path, mime }` and
loads the file from that; it doesn't rely on which folder you happen to have open.

## Nodes and cables

A node is a window with inputs and an output. People join nodes by dragging a cable from
one window's output (the dot by its title) to another's input.

```js
window.noodleos.registerPlugin({
  name: 'Shout',
  description: 'Sends its input back in capitals.',
  node: {
    inputs: [{ name: 'text', accepts: ['text'] }],
    output: { produces: 'text' },
    run(inputs, output, ui) {
      const win = ui.window({ title: 'Shout', width: 240, height: 120 });
      const out = document.createElement('pre');
      win.body.append(out);
      win.show();
      inputs.on('text', async (data) => {
        const loud = data.value.toUpperCase();
        out.textContent = loud;
        return { kind: 'text', value: loud };   // passed on to whatever is cabled to the output
      });
    },
  },
});
```

- **Inputs** have a `name` and the kinds they `accept`. `inputs.on(name, handler)` is
  called with each thing that arrives. What the handler returns leaves by the output;
  return `null` to send nothing.
- **The output** says what it `produces`. `output.emit(data)` sends at any time, not only
  in answer to an input.
- **A cable** only connects to an input that accepts its kind. One connected to a node
  that has already sent something starts with what it last sent.
- **More outputs.** A node that holds several things can give each its own:
  `const out = output.port(name, { produces, beside })` adds a port level with `beside`
  (an element in the window); `out.emit(data)` sends from it, `out.remove()` takes it away
  with its cables.
- **Opening another node.** `ui.spawn(plugin, { at, into })` opens another node plugin's
  window, optionally already cabled into one of this window's inputs. A game table opens
  its players' hands this way.

The window a photo, a video or a sound opens in is a node too. Its output is the file it
shows, and whatever is cabled to it follows as it moves to the next file.

Cables are part of the workspace, so they're synced like windows are.

## Data on a cable

Everything sent is `{ kind, value }`. Six kinds:

| `kind` | `value` | Also | Use it for |
| --- | --- | --- | --- |
| `file` | `{ path, name, mime, target, url }` | | A file where it is. `url` gives its bytes: `fetch(url)`, as a stream or all at once. |
| `text` | A string | | Text. |
| `json` | Anything JSON | `type`: what it is, named `<plugin>.<what>` | Structured data between plugins that know each other's shapes. |
| `buffer` | An `ArrayBuffer` | | Bytes, all there. |
| `stream` | A `ReadableStream` of bytes | `format`: what the bytes are, for whoever reads them | Bytes as they come: sound, a signal. |
| `signal` | Anything, or nothing | | "It happened": a tick, a trigger. |

**JSON types.** An output declares its type (`output: { produces: 'json', type:
'runner.input' }`) and every value it emits carries it as `data.type`. An input can list
the types it expects (`{ name: 'players', accepts: ['json'], types: ['runner.input'] }`);
leave `types` out to take any JSON. A cable shows its type; one into an input expecting
another type is allowed but drawn dashed in red.

**Streams are live.** Every cable from the node gets its own copy from the moment it's
connected, so several nodes can read one stream and one connected late joins in. A node
that changes a stream as it passes returns another (`value.pipeThrough(…)`).

## People, seats and messages

With logins, a plugin can tell who is in the workspace and act on it.

**Who's here**

```js
ui.me();               // this person
ui.people();           // the others in the workspace now, one for each of their tabs
ui.onPeople(cb);       // called when that changes
```

**Seats.** A synced window is everyone's to click in. One only some should use (a game's
players) has seats: those seated use it, everyone else watches and can't click or type in
it. Seats show in the title bar; a free one is taken with a click, and one whose holder
has left the room can be taken over.

```js
const seats = win.seats({ count: 2, labels: ['White', 'Black'] });
seats.mine();              // my seat, or -1: I'm watching
seats.subscribe(() => …);  // someone sat down or got up
```

With `conceal`, those not seated see something else than what's in the window: `true` for
a plain cover, or a function that draws it (`conceal: (cover, sitters) => { … }`), like
the back of a hand of cards. This is about what's shown: the window's state is in the
document like any other, on every device that has it. Don't keep secrets in it.

**Messages.** `ui.channel(name)` passes things to the others as they happen:
`send(body, { to })` and `on(cb)`. Nothing is kept: someone who opens the room later
never sees them. Use it for what needn't be remembered (a chat line, a cursor), and
`win.state` for what must.

## Working with files

A script is handed one file. To work on more (a folder's files, a new file, a rename),
use `window.noodleos.files`. Everything it does is done as the person using the page, so
it can do no more than they can, and it fails with what the storage said.

A storage is named by its id (`targetId`) and a file by its path as the page writes
paths (`filePath`): from the storage's top, percent-encoded as one piece. The top is `''`.

| | |
| --- | --- |
| `files.list(target, dir)` | What's in a folder: `[{ name, path, dir, size, mtime, mime }]` |
| `files.walk(target, dir, each)` | Every file under a folder, its folders' too |
| `files.read(target, path)` | A file's bytes, as a `Uint8Array` |
| `files.url(target, path)` | Where its bytes are served: for `fetch`, an `<img>`, a `<video>` |
| `files.write(target, path, content)` | Put bytes, a `Blob` or text at a path: a new file, or in place of the one there |
| `files.folder(target, path)` | Make a folder, and those above it that aren't there |
| `files.rename(target, path, name)` | Another name, in the same folder |
| `files.move(target, paths, dir)` | Move files or folders into a folder (a taken name gets another) |
| `files.remove(target, paths)` | Delete files or folders |
| `files.join(dir, ...names)`, `files.name(path)`, `files.parent(path)` | Paths put together and taken apart |
| `files.plain(path)`, `files.path(plain)` | A path as it reads (`my docs/a.txt`), and back |
| `files.size(n)` | A size as people read one (`1.4 MB`) |

`ui.folder()` gives the folder the file view shows (`{ targetId, path, name }`, or null on
Home), `ui.selectedFiles()` the paths selected in it, and `ui.refresh()` shows the folder
again after you've changed it.

```js
const F = window.noodleos.files;
const here = ui.folder();
for (const f of await F.list(here.targetId, here.path))
  if (f.name.endsWith('.tmp')) await F.remove(here.targetId, f.path);
ui.refresh();
```

Zip archives are read and made by `window.noodleos.viewers` (`unzip`, `zip`, `packed`).

## The `ui` object

Every script, tool and node is handed `ui`:

| | |
| --- | --- |
| `ui.window({ title, width, height })` | A window: `body` (an element), `show()`, `close()` |
| `win.state(key, initial)` | A value kept with the window: `get()`, `set(v)`, `subscribe(cb)` |
| `win.text(key)` | Text several people can edit at once: `get()`, `set(v)`, `subscribe(cb)` |
| `win.seats({ count, labels, conceal })` | Seats: only those seated use the window |
| `ui.notify(message, 'info' \| 'error')` | A notification |
| `ui.fetch(path, options)` | `fetch` against the noodleOS server, as the person using it |
| `ui.selectedFiles()` | Paths of the selected files |
| `ui.folder()` | The folder the file view shows: `{ targetId, path, name }`, or null on Home |
| `ui.refresh()` | Show the folder again, as it is now |
| `ui.open(kind, subject)` | Have a plugin that opens this kind of thing open it |
| `ui.spawn(plugin, { at, into })` | Open another node plugin's window |
| `ui.me()`, `ui.people()`, `ui.onPeople(cb)` | Who this is, and who else is in the workspace |
| `ui.channel(name)` | Messages to the others, kept nowhere: `send(body, { to })`, `on(cb)` |
| `ui.layer()`, `ui.hotkey(keys, run)`, `ui.taskbarButton({ icon, label, run })` | For ambient plugins |

Besides `ui`, on `window.noodleos`:

| | |
| --- | --- |
| `t(text, { name: value })` | The text in the person's language where there's a translation, `{name}` filled in |
| `h(tag, attrs, ...children)` | An element. `style` is its CSS, an `on…` attribute a listener, `true` an attribute with no value |
| `files` | Files of a storage: list, read, write, rename, remove ([above](#working-with-files)) |
| `toolkit` | What the bundled tools share: `open(ui, title, w, h)`, `tabs`, `copyButton` (`js/plugins/tools/kit.js`) |
| `viewers` | What the bundled viewers share: a window's frame, reading and saving a file, zip (`js/plugins/viewers/kit.js`) |
| `games` | What the bundled games share: pixel art, cards, a table and its hands (`js/plugins/games/kit.js`) |

## What comes with noodleOS

**Viewers.** Opening a file shows it in a window where noodleOS can read it: Word, Excel
and PowerPoint documents (`.docx`, `.xlsx`, `.pptx`), tables (`.csv`, `.tsv`, which sort
and filter), Markdown, JSON (as a tree that folds, or as it's written: a switch between
the two), web pages, PDFs and zip archives. They're read in the browser, with
no library and nothing sent anywhere: enough to see what a document says and roughly how
it looks, not every feature of it. The older Office formats (`.doc`, `.xls`, `.ppt`) aren't
read. A web page is shown in a frame that can't reach noodleOS, and its scripts stay off
until you turn them on.

**Tools**, each an icon on Home: Calculator, Note (kept with the workspace, on every
device), Clock (with a stopwatch and a timer), Calendar (with a note for each day, and the events of `.ics` files), Unit Converter, Colour Picker,
Password Generator, Text Toolbox (Base64, URLs, JSON, case, lines, SHA-256), Sketch Pad
(one sheet a room draws on together),
Compare Texts, and the Plugin Store.

## More plugins

[`plugins/js`](../plugins/js) is a list of plugins that don't come inside noodleOS,
each a single `.js` file to drop on Settings → Plugins (or to install from a store that
serves the folder):

- **For files:** Checksum, Rename many, Folder sizes, Find duplicates, Zip, Photo info,
  Code viewer, Hex viewer, Music, QR for a share link, Inbox.
- **For rooms:** Checklist, Room timer, Poll, Pins.
- **For cables:** File picker, Save, Inspector.
- **Images:** one plugin of fourteen tools for pictures: crop, resize and convert, adjust,
  Photo Filter, annotate, strip metadata, palette, compare, and batch, contact sheet, PDF
  and GIF for many pictures at once.
- **Signals:** one plugin of 28 windows that pass sound and pictures along cables: sources
  (files, a tone generator, the microphone, the camera), scopes, filters, a mixer, a
  recorder, and codes (touch-tones, Morse, a modem, slow-scan pictures).
- **Games:** Chess, Runner.

They're also the examples to start from: each is 50 to 150 lines using only what's on
this page.

## Telemetry

noodleOS measures itself, for whoever runs it. Every 15 seconds it puts down a sample:
the memory it and its plugins take, its processor time, the requests it served (how many,
how many at once, how many failed, how long they took), how its cache in memory and its
thumbnails on disk did, who's signed in, and what its own files take. Samples are kept for
48 hours, in a file of their own beside the state file (`<state>-telemetry`).

An admin sees it drawn in the Telemetry tool on Home. It's read through one part of the
API, also for other tools to use (admins only):

| | |
|---|---|
| `GET /telemetry/now` | the latest sample |
| `GET /telemetry/history?hours=N` | the samples of the last N hours (1 if not said, 48 at most), oldest first; over many hours neighbours are put together (counts added up, peaks kept), each saying how many seconds it's of (`span`) |

Memory and processor time are read from `/proc`, so they're there on Linux only.

## Plugin stores

A plugin store is a site plugins are got from. noodleOS's **Plugin Store** tool shows the
stores named in the config, and an admin installs a JavaScript plugin from one with a
click (it asks first: a plugin runs in the browser of everyone who uses the noodleOS).

```toml
plugin_store = ["https://plugins.example.org"]
```

With none configured, the tool shows noodleOS's own store,
<https://ailrk.github.io/noodleOS/store/>: the plugins in `plugins/js` of the
repository. The page is only loaded when someone opens the tool. To have no store at all:

```toml
plugin_store = ["none"]
```

A store is a folder of plugins, served by `noodleos-plugin-store` (a program of its own, in
`noodleos-plugin-store/`):

```
noodleos-plugin-store --dir ./plugins --port 5080 --name "My plugins"
```

Each plugin is a folder named by its id, with a `plugin.json` and the files it names:

```
plugins/
  dice/
    plugin.json    { "name": "Dice", "summary": "…", "version": "1.0.0", "author": "…",
                     "license": "MIT", "kind": "js", "tags": ["games"], "entry": "dice.js" }
    dice.js
    README.md      shown on the plugin's page
  ftp/
    plugin.json    { "name": "FTP", "kind": "backend", "source": "ftp-src.tar.gz",
                     "binaries": { "x86_64-linux": "bin/x86_64-linux/noodleos-ftp" },
                     "setup": "[[backend_plugin]]\ntype = \"ftp\"\n…" }
```

A JavaScript plugin (`"kind": "js"`) is one file, its `entry`. A backend plugin
(`"kind": "backend"`) is a program the noodleOS's owner sets up by hand: the store has its
`source`, its `binaries` by platform, or both, and `setup` says what goes in the config.
The folder is the store: a plugin put in it is there the next time someone looks.
`noodleos-plugin-store/example` is one to start from.

A store can also be plain files on any web host, with nothing running. `node site/build.mjs`
writes one from `plugins/js` into `_site/store/`: the page as `index.html`, and beside
it `api/store`, `api/plugins/<id>` and `files/<id>/…` as files. The host has to allow
reading from other sites (`Access-Control-Allow-Origin: *`); GitHub Pages does.

The store's page works by itself in a browser, and inside noodleOS's window. Everything it
serves is for reading by anyone (`/api/store`, `/api/plugins/<id>`, `/files/<id>/…`), so
put only what's meant to be public in it. noodleOS fetches a plugin's file from the store
it was shown by, and checks it against the size and SHA-256 the store gave; that guards
the download, not the store's honesty: install from stores you trust.

## Board games

noodleOS comes with a few board games made from the above: Poker, Crazy Eights, Mahjong
and Gem Diggers, each with an icon on Home. A game is a table everyone sees and a hand for
each player ("Add a player" on the table opens one, cabled in). A hand has one seat, and
shows its back to everyone else. A table's output can be cabled into the Scoreboard.

What they share is there for other games too, as `window.noodleos.games` (see
`js/plugins/games/kit.js`): pixel art by name that can be swapped and animated
(`art.define('card.back', …)`), cards, and the two sides of a game (`table`, `hand`).
