# noodleos-plugin-store

Serves a folder of plugins as a plugin store: the place noodleOS's Plugin Store tool lists
and installs plugins from. It's a program of its own and only reads the folder.

```sh
noodleos-plugin-store --dir ./plugins --port 5080 --name "My plugins"
```

Then name it in a noodleOS's config:

```toml
plugin_store = ["http://localhost:5080"]
```

| Flag | |
| --- | --- |
| `--dir <folder>` | The folder of plugins (default: the current one) |
| `--port <port>` | Port to listen on (default 5080) |
| `--name <name>` | What the store is called |
| `--about <text>` | A line about it |

## The folder

One folder per plugin, named by its id (lowercase letters, digits, `-`, `.`, `_`), with a
`plugin.json` and the files it names. [`example/`](example) has one of each kind.

```
plugins/
  dice/
    plugin.json
    dice.js
    README.md      shown on the plugin's page
```

```json
{
  "name": "Dice",
  "summary": "Roll dice: one to six of them, with four to twenty sides.",
  "version": "1.0.0",
  "author": "noodleOS",
  "license": "MIT",
  "kind": "js",
  "tags": ["games"],
  "entry": "dice.js"
}
```

`kind` is `js` (one file, its `entry`, installed with a click) or `backend` (a storage
plugin the owner sets up by hand: `source`, `binaries` by platform, and `setup`, the lines
for the config). Also read: `description`, `homepage`, `icon`.

A plugin put in the folder is in the store the next time someone looks.

## What it serves

| | |
| --- | --- |
| `/` | The store's page, for a browser and for noodleOS's window |
| `/api/store` | The store's name and its plugins, in short |
| `/api/plugins/<id>` | One plugin in full: its README, and each file's size and SHA-256 |
| `/files/<id>/<file>` | A plugin's file |

All of it is readable by anyone, from any site. Put only what's public in the folder.

## Without the program

The same store can be plain files on any web host. `node site/build.mjs` writes one from
[`plugins/js`](../plugins/js) into `_site/store/`, which is how
<https://ailrk.github.io/noodleOS/store/> is served. A test holds the two to the same
answers (`plugins/js/store.test.mjs`).

More on stores and installing from them: [doc/plugins.md](../doc/plugins.md#plugin-stores).
