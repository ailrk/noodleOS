# JavaScript plugins

A plugin is JavaScript that the page runs. Put it in a file and load it with `plugin_js`
or `--plugin-js`, or add it in Settings → Plugins (kept in the state file): type it under
Add plugin, or drop its `.js` file on the tab. A dropped file is tried first, and refused
with the reason if it doesn't run or registers no usable plugin.

A plugin added in Settings is edited there too: Edit opens its code in an editor window,
where Try runs what you typed in your page only, and Save makes it the plugin's code for
everyone. Every code a plugin has had is kept as a version, known by the hash of its
content (the plugin's card shows the hash of its code now), and an earlier one can be
restored. A save says which hash it started from, and is refused if someone else saved
meanwhile.

A plugin registers itself, and says what it adds:

```js
window.noodleos.registerPlugin({
  name: 'Photopea',
  description: 'Edit images in Photopea',   // shown in Settings → Plugins

  // In the menu of every image
  contextMenu: [{ mime: 'image', label: 'Edit in Photopea', url: 'https://www.photopea.com#src={share_url}' }],

  // A button in the top bar while a single PDF is selected
  toolbar: [{ mime: 'application/pdf', label: 'Word count', script: (file, ui) => ui.notify(file.fileName) }],

  // What opening a matching file does, instead of the built-in viewer
  viewer: [{ mime: 'application/x-tar', ext: ['tar'], script: async (file, ui) => { /* fetch(file.url), open a window, list what's in it */ } }],

  // Its icon on the Home desktop, and what a click does
  icon: 'bx-wrench',
  desktop: { label: 'Hello', run: (ui) => { const w = ui.window({ title: 'Hello' }); w.body.textContent = 'Hi!'; w.show(); } },
});
```

`mime` matches by prefix (`image` matches `image/png`), and `ext` by the file's ending
(`['docx']`), for kinds a server doesn't always name. An empty `mime` puts a menu entry in
the menu you get by right-clicking empty space. An entry runs its `script`, called with the
file (`filePath`, `fileName`, `mimeType`, the `targetId` of its storage, and `url`, where its
bytes are: `fetch(file.url)`) and `ui` (below), or opens its `url`. URLs can use
`{file_path}`, `{file_name}`, `{mime_type}` and `{share_url}`. `{share_url}` is a public
share link to the file, so the other site can download it; noodleOS reuses an existing link,
or asks you before creating one.

A plugin's `icon` is a [Boxicons](https://boxicons.com) class name, or a picture: a URL or
a `data:` image.

What a plugin may use besides: `window.noodleos.t(text, {name: value})`, its text in the
person's language where there's a translation (`{name}` filled in), and
`window.noodleos.h(tag, attrs, ...children)`, an element: `style` is its CSS, an `on…`
attribute a listener, `true` an attribute with no value, and `null`, `false` and nested
arrays among the children are what you'd expect.

Home is where plugins are: one that opens a window (it has `desktop.run`, or it's a node)
has an icon there without asking, and `desktop: false` keeps it off (a window only another
plugin opens). `desktop: { group: 'Games' }` starts it in a box of that name with the others
of its group, so many tools don't fill the desktop; from there people put it where they like. Menus are for what acts on the thing clicked: a plugin is in one only where
it says so (`contextMenu`).

A plugin can also be a **node**: a window with inputs and an output that you connect to
other nodes by dragging a cable between them, for example a text box feeding a word counter.

```js
window.noodleos.registerPlugin({
  name: 'Shout',
  description: 'Sends its input back in capitals.',   // shown in Settings → Plugins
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
        return { kind: 'text', value: loud };   // passed on to whatever is connected
      });
    },
  },
});
```

Values flowing between nodes have a `kind`: `file`, `text`, `json`, `buffer`, `stream` or
`signal`. A cable only connects to an input that accepts its kind. A cable connected to a
node that has already sent something starts with what it last sent.

A `stream` is `{ kind: 'stream', value, format }`: a `ReadableStream` of bytes, and what
they are (`format`, for whoever reads them). A stream a node sends is live: every cable from
the node gets its own copy, from the moment it's connected, so several nodes can read it and
one connected late joins in. A node that changes a stream as it passes returns another
(`value.pipeThrough(...)`).

A node has one output, by its title. One that holds several things can give each an output
of its own: `const out = output.port(name, { produces, beside })` adds a port level with
`beside` (an element in the window), `out.emit(data)` sends from it, and `out.remove()`
takes it away with its cables.

A `file` is `{ path, name, mime, target, url }`: where it is, and `url` to fetch its bytes
from, as a stream (`(await fetch(url)).body`) or all at once. The window a picture, a video
or a sound opens in is a node too: its output is the file it shows, and whatever is cabled
to it follows as it moves to the next.

JSON also has a `type` that says what it is, named `<plugin>.<what>`. An output declares it
(`output: { produces: 'json', type: 'runner.input' }`) and every JSON value it emits
carries it as `data.type`. An input can list the types it expects
(`{ name: 'players', accepts: ['json'], types: ['runner.input'] }`); leaving `types` out
means any JSON. Each JSON cable shows its type, and a cable into an input that expects
another type is still allowed, but drawn dashed in red.

The `ui` object gives a plugin:

| | |
| --- | --- |
| `ui.window({ title, width, height })` | A window: `body` (an element), `show()`, `close()` |
| `win.state(key, initial)` | A value saved with the window and synced across tabs and devices: `get()`, `set(v)`, `subscribe(cb)` |
| `win.text(key)` | Synced text that several people can edit at once without overwriting each other |
| `ui.notify(message, 'info' \| 'error')` | A notification |
| `ui.fetch(path, options)` | `fetch` against the noodleOS server |
| `ui.selectedFiles()` | Paths of the selected files |
| `ui.refresh()` | Reload the file list |
| `ui.open(kind, subject)` | Have a plugin that opens this kind of thing open it (false if none does) |
| `win.seats({ count, labels, conceal })` | Seats: only those seated use the window, the others watch (see below) |
| `ui.me()`, `ui.people()`, `ui.onPeople(cb)` | Who this is, and the others in the workspace now (one for each of their tabs, with where it is) |
| `ui.channel(name)` | Things said to the others as they happen, kept nowhere: `send(body, { to })`, `on(cb)` |
| `ui.spawn(plugin, { at, into })` | Open another node plugin's window, optionally cabled into one of this window's inputs |

A plugin doesn't call another plugin: it asks for a kind of thing to be opened, and a
plugin that says it opens that kind does it. Neither knows the other, so either can be
replaced; when several open the same kind, each person chooses which.

```js
window.noodleos.registerPlugin({
  name: 'My editor',
  opens: [{ kind: 'plugin-script', label: 'My editor', run(script, ui) { /* … */ } }],
});
```

`plugin-script` is a plugin's code, to edit: `{ name, hash, source, run(source),
save(source) }`, where `run` tries code in this page only and `save` returns a promise. A
plugin that opens it can be chosen as the editor in Settings → Plugins, in place of the
one built in.

`win.state` keeps the last value written. `win.text` merges concurrent edits character by
character, for things like a shared notepad:

```js
const text = win.text('body');
textarea.value = text.get();
textarea.oninput = () => text.set(textarea.value);
text.subscribe((value, moveIndex) => {
  // Someone else edited it: keep the caret where it was.
  const [start, end] = [moveIndex(textarea.selectionStart), moveIndex(textarea.selectionEnd)];
  textarea.value = value;
  textarea.setSelectionRange(start, end);
});
```

A window everyone sees is everyone's to click in. One that only some should use (a
game's players) has **seats**: the first to sit have it, and everyone else watches, without
being able to click or type in it. The seats show in the titlebar, where a free one is
taken with a click; one whose holder has left the room can be taken over.

```js
const seats = win.seats({ count: 2, labels: ['White', 'Black'] });
seats.mine();              // my seat, or -1: I'm watching
seats.subscribe(() => …);  // someone sat down or got up
```

With `conceal`, those not seated see something else than what's in the window: `true` for
a plain cover, or a function that draws it (`conceal: (cover, sitters) => { … }`), like the
back of a hand of cards. This is about what's shown: the window's state is in the
workspace like any other, on every device that has it.

A plugin can also be **ambient**: a part of the desktop that's there all the time, not a
window someone opens. It starts with the desktop and runs until it's switched off in
Settings → Plugins (each browser's own choice).

```js
window.noodleos.registerPlugin({
  name: 'Clock',
  ambient: {
    run(ui) {
      const layer = ui.layer();                 // an element over the desktop to draw in
      ui.hotkey('Alt+T', () => { /* … */ });    // a key, anywhere on the page
      ui.taskbarButton({ icon: 'bx-time', label: 'Clock', run: () => { /* … */ } });
      return () => { /* when it's switched off */ };
    },
  },
});
```

Chat bubbles, which come with noodleOS, are one: Ctrl+Enter opens a line to type in, and
what's said pops up beside whoever said it for everyone showing that workspace. Picking
people first makes it a whisper, which the server sends to them alone.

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
device), Clock (with a stopwatch and a timer), Calendar, Unit Converter, Colour Picker,
Password Generator, Text Toolbox (Base64, URLs, JSON, case, lines, SHA-256), Sketch Pad,
Compare Texts, and the Plugin Store.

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

A store is a folder of plugins, served by `noodleos-store` (a program of its own, in
`store/`):

```
noodleos-store --dir ./plugins --port 5080 --name "My plugins"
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
`store/example` is one to start from.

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

If a plugin fails to load or throws, noodleOS shows the error instead of failing silently. Settings → Debug lists the
problems, and for an admin also the programs the server runs (backend and auth plugins):
whether each is running, and what it last printed. An error from one of those names the
plugin.
