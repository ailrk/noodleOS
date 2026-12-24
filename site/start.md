# Getting started

## Install

**Linux.** Download `noodleos-<version>-linux-x86_64.tar.gz` from the
[releases page](https://github.com/ailrk/noodleOS/releases) and unpack it. It brings its
own libraries, so it runs on any x86-64 distribution.

```sh
tar -xzf noodleos-*-linux-x86_64.tar.gz
cd noodleos-*-linux-x86_64
./bin/noodleos --fs ~/Documents
```

**Docker.**

```sh
docker run -d -p 8080:8080 -v noodleos-data:/data -v ~/Documents:/files \
  -e NOODLEOS_FS=/files ghcr.io/ailrk/noodleos
```

More in [Docker](../doc/docker.md).

**Nix.**

```sh
nix run github:ailrk/noodleOS -- --fs ~/Documents
```

There's a NixOS module too: [Nix and NixOS](../doc/nix.md).

**macOS, or from source.** See [Development](../doc/development.md). Windows isn't supported.

## First run

```sh
noodleos --fs ~/Documents --fs ~/Pictures
```

Open <http://localhost:8080>. Each `--fs` adds a folder.

Started like this, nobody has to log in. To require logins, set a setup secret and open
the page. It asks for the secret once and makes you the admin.

```sh
NOODLEOS_SETUP_SECRET="something long" noodleos --fs ~/Documents
```

After that, add people in the Users tool on the desktop. See [Login and users](../doc/login.md).

## Flags

| Flag | |
| --- | --- |
| `--fs <folder>` | Serve a folder (repeatable) |
| `--port <port>` | Port to listen on (default 8080) |
| `--config <file>` | Read a config file (repeatable) |
| `--readonly` | Hide everything that changes files |
| `--theme dark\|light` | Default theme |
| `--locale <code>` | Default language: `en`, `zh_cn`, `zh_tw`, `zh_hk`, `ja`, `es`, `fr`, `de`, `ko`, `ru`, `pt`, `it` |
| `--state <file>` | Where settings, sessions and share links are kept (default `~/.local/state/noodleos/noodleos.db`) |
| `--plugin-js <file>` | Load a JavaScript plugin (repeatable) |
| `--trust-proxy` | Behind a reverse proxy: take client addresses from `X-Forwarded-For` |
| `--recover` | Let the setup secret make one more admin, if you're locked out |
| `--check-config` | Check the config files and exit |
| `--version` | Print the version |
| `-v`, `-vv`, `-vvv` | More logging |

## Config file

```toml
port         = 8080
setup_secret = "something long"    # require logins

[[target]]
type = "fs"
root = "$HOME/Documents"

# Remote storage is a plugin: a separate program that noodleOS starts.
[[backend_plugin]]
type    = "s3"
command = ["noodleos-s3"]           # full path if it isn't on your PATH
env     = ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_REGION"]

[[target]]
type   = "s3"
bucket = "photos"
```

```sh
noodleos --config noodleos.toml
```

A plugin only sees the environment variables listed in its `env`. With several `--config`
files, later ones override single values and add to lists. Flags override files. Most
settings, including storage, can also be changed in the browser under Settings.

Every kind of storage and its settings: [Storage](../doc/storage.md).

## Next

- [How it works](../doc/concepts.md): rooms, workspaces, how the desktop syncs. Read this before the rest.
- [Login and users](../doc/login.md): who may do what.
- [The desktop](../doc/desktop.md): Home, windows, rooms, chat, games.
- [JavaScript plugins](../doc/plugins.md): write a tool, a viewer or a game.
- [Plugins to add](https://ailrk.github.io/noodleOS/store/): the same list the Plugin Store tool on Home shows.
