<p align="center">
  <img src="./doc/noodleos-chan.png" alt="noodleos chan" width="200" />
</p>

# noodleOS

**[Website and wiki](https://ailrk.github.io/noodleOS/)**

A desktop for your server, in the browser. Manage files wherever they're kept (local
folders, S3, a NAS, a cloud drive), open them in windows, run small apps, and share a room
with other people. One program you host yourself.

- Local folders are built in. S3, Google Cloud Storage, Google Drive, Dropbox, OneNote,
  WebDAV, SFTP, SMB and NFS come as plugins.
- Copy and move between any of them, for example from a folder into a bucket.
- Previews for images, video, audio and PDF. Text files open in an editor.
- Share links: permanent, single use or expiring, with an optional passcode.
- Users and permissions per folder. Sign in with a password, LDAP, an htpasswd file, or
  Google, Microsoft and any other OpenID Connect provider.
- A desktop with windows, which follows you across tabs and devices. A phone layout too.
- Small apps and menu entries as JavaScript plugins.
- No database to set up. Light and dark themes, 12 languages.

## Install

**Linux.** Download `noodleos-<version>-linux-x86_64.tar.gz` from the
[releases page](https://github.com/ailrk/noodleOS/releases), unpack it and run it. It
brings its own libraries, so it works on any x86-64 distribution.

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

There's a [compose file](docker/compose.yml) to start from. More in [doc/docker.md](doc/docker.md).

**Nix.**

```sh
nix run github:ailrk/noodleOS -- --fs ~/Documents
```

The flake also has a NixOS module: [doc/nix.md](doc/nix.md).

**macOS, or from source.** Build it with Nix or cabal: [doc/development.md](doc/development.md).
Windows isn't supported.

## Quick start

```sh
noodleos --fs ~/Documents --fs ~/Pictures
```

Open <http://localhost:8080>. Each `--fs` adds a folder.

Started like this, noodleOS asks nobody to log in. To require logins, set a setup secret
and open the page: it asks for the secret once and makes you the admin.

```sh
NOODLEOS_SETUP_SECRET="something long" noodleos --fs ~/Documents
```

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

## Documentation

| | |
| --- | --- |
| [How it works](doc/concepts.md) | Rooms, workspaces, how the desktop syncs, what's kept where |
| [Storage](doc/storage.md) | Settings for S3, Cloud Storage, Drive, Dropbox, OneNote, WebDAV, SFTP, SMB, NFS |
| [Login and users](doc/login.md) | Passwords, LDAP, htpasswd, Google and Microsoft sign-in, permissions |
| [The desktop](doc/desktop.md) | Windows, synced folders, settings, themes |
| [JavaScript plugins](doc/plugins.md) | Writing and installing plugins, plugin stores |
| [Docker](doc/docker.md), [Nix](doc/nix.md) | Running it in a container or on NixOS |
| [Writing a storage plugin](doc/backend-plugins.md) | The plugin protocol, for a storage of your own |
| [Development](doc/development.md) | Building from source, tests |
| [Changelog](CHANGELOG.md) | What changed, and what to do when upgrading |

## License

[AGPL-3.0](./LICENSE). If you run a changed noodleOS for other people, you owe them its source.
