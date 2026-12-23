<p align="center">
  <img src="./doc/noodleos-chan.png" alt="noodleos chan" width="200" />
</p>

# noodleOS

noodleOS is a self-hosted file browser that runs in your web browser. Point it at local
folders, S3 buckets and WebDAV servers, and it shows them side by side in one interface. You can browse,
preview, upload, move and share files, and copy files from one place to another, for
example from a local folder into a bucket.

It's a single binary with no database. Configure it with command line flags or a TOML file.

## What it does

- **Local folders, S3 buckets, WebDAV servers and Google Drive in one place.** Each one
  shows up as a tab in the sidebar. S3 buckets are browsed by folder, like a normal disk.
- **Backend plugins** for any other storage: a program in any language that noodleOS
  starts and talks to over stdin and stdout.
- **Logins your way:** users with passwords, single sign-on (OpenID Connect), or an
  **auth plugin** that checks passwords against the directory you already have.
- **The usual file operations:** upload (button or drag and drop), new file or folder,
  rename, delete, copy, cut and paste, drag files into folders. Copy and paste works
  between folders and buckets too.
- **Previews** for images, video, audio and PDF, with a slideshow for photos. Text files
  open in an editor.
- **Thumbnail and list views**, sorting by name, date or size, and search as you type.
- **Share links** for a file: permanent, single use, or expiring after some hours, with
  an optional passcode.
- **A desktop.** Files and the viewer open in windows that you can move, resize and
  minimize. Pin files to the Home desktop. Your windows and layout follow you across
  tabs and devices.
- **Plugins**, from a one-line "open in another site" menu entry up to small apps
  written in JavaScript.
- **Login** with usernames and passwords, or with an OpenID Connect provider.
- **A phone layout**, light and dark themes, and 12 languages.
- **Read-only mode**, for when you only want people to look.

## Install

**Binary.** Download a build for your platform from the
[releases page](https://github.com/ailrk/filehub/releases) and put `noodleos` somewhere
on your `PATH`.

**Nix.** The flake provides the package (`packages.default`) and a NixOS module
(`nixosModules.default`). See [Nix](#nix) below.

**Docker.** `docker build -t noodleos .` makes an image with the server and the storage
plugins. See [Docker](#docker) below.

## Quick start

```sh
noodleos --port 8080 --fs ~/Documents --fs ~/Pictures
```

Then open <http://localhost:8080>. Each `--fs` adds a folder; `--port` is the only
required option. Buckets, WebDAV servers and drives are added in a config file (below),
each through its backend plugin.

Other useful flags:

| Flag | What it does |
| --- | --- |
| `--theme dark\|light` | Default theme (dark if not set) |
| `--locale <code>` | Default language: `en`, `zh_cn`, `zh_tw`, `zh_hk`, `ja`, `es`, `fr`, `de`, `ko`, `ru`, `pt`, `it` |
| `--readonly` | Hide everything that changes files |
| `--recover` | Let the setup secret make one more admin (a forgotten password) |
| `--check-config` | Read the config files, say whether they're right, and stop: for trying a config before putting it in place |
| `--plugin-js <file>` | Load a JavaScript plugin (repeatable) |
| `--config <file>` | Read a TOML config file (repeatable) |
| `--trust-proxy` | noodleOS is behind a reverse proxy: take clients' addresses from `X-Forwarded-For` (or `trust_proxy = true`). Without it the header is ignored, so rate limits can't be dodged with it |
| `--state <file>` | The state file (SQLite): Settings changes, sessions, share links, history. Or `state = "<file>"` in the config file; default `~/.local/state/noodleos/noodleos.db`; `:memory:` keeps nothing |
| `-v`, `-vv`, `-vvv` | More logging |

## Config file

Anything beyond a quick test is easier to keep in a file:

```toml
port      = 8080
theme     = "light"        # or "dark"
locale    = "en"
readonly  = false
verbosity = "info"         # "attention", "info" or "trace"

# Load JavaScript plugins
plugin_js = ["/etc/noodleos/plugins/word-count.js"]

[[target]]
type = "fs"
root = "$HOME/Documents"   # environment variables are expanded

# Storage that isn't a folder on this machine comes from a backend plugin: a
# program noodleOS starts. `env` names the environment variables it's given.
[[backend_plugin]]
type    = "s3"
command = ["noodleos-s3"]
env     = ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_ENDPOINT_URL", "AWS_REGION", "AWS_DEFAULT_REGION"]

[[backend_plugin]]
type    = "webdav"
command = ["noodleos-webdav"]
env     = ["NOODLEOS_DAV_PASS"]

[[target]]
type   = "s3"
bucket = "photos"

[[target]]
type         = "webdav"
url          = "https://cloud.example.com/remote.php/dav/files/alice"
username     = "alice"
password_env = "NOODLEOS_DAV_PASS"   # the environment variable holding the password

# Ask for logins: whoever has this makes the first admin, in the browser (see Login)
setup_secret = "a long random string"
```

```sh
noodleos --config noodleos.toml
```

You can pass `--config` more than once. Later files override single values and add to
lists (targets, logins, plugins). Command line flags override the files.

### S3

Buckets are served by the `noodleos-s3` plugin (`nix build .#noodleos-s3`; declare it as
above). It finds AWS credentials the standard way (`AWS_ACCESS_KEY_ID`,
`AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN`, or your AWS config files): name the
variables it needs in the plugin's `env`. For other S3-compatible services such as
Cloudflare R2, MinIO or SeaweedFS, also set `AWS_ENDPOINT_URL`
(`https://<account>.r2.cloudflarestorage.com`).

S3 has no real folders. A `/` in an object's key is taken as a folder separator, so a
bucket looks and behaves like a disk: open folders, move files between them, download a
folder as a zip, and so on. The one thing you can't make is an empty folder. Listing a
folder only asks S3 for that folder's contents, so large buckets stay fast.

Others write to a bucket too. noodleOS walks a bucket every six hours to keep up, and
sees a folder afresh whenever someone opens it. To be told as it happens instead, have the
bucket send its event notifications (objects created and removed) to an SQS queue, and
give the queue's URL as `events_queue`:

```toml
[[target]]
type         = "s3"
bucket       = "photos"
events_queue = "https://sqs.eu-west-1.amazonaws.com/123456789012/photos-events"
```

The queue is read with the same AWS credentials (they need `sqs:ReceiveMessage` and
`sqs:DeleteMessage` on it), in the region its URL names. Events sent through an SNS topic
work too. If the queue can't be read, the plugin says so in its log (Settings → Debug) and
keeps trying; the six-hourly walk goes on meanwhile.

Who runs the bucket decides where its events can go, so there's a setting for each:

| The bucket is on | Its events go to | Settings on the target |
|---|---|---|
| AWS | an SQS queue | `events_queue`: the queue's URL |
| Cloudflare R2 | a Cloudflare Queue with an HTTP pull consumer | `cloudflare_queue = "<the queue's name or id>"` (after `<account id>/` if the account isn't the one in `AWS_ENDPOINT_URL`), and `cloudflare_token_env`: the variable with an API token that may read the account's queues, pull from this one and acknowledge (default `CLOUDFLARE_API_TOKEN`) |
| MinIO, Ceph (anything that sends S3's events to an address) | noodleOS's webhook for the target | `webhook_token_env`: the variable with the token the events come with |

A variable named there must be among the plugin's `env`. The webhook of a target is
`POST /targets/<the target's id>/webhook` on noodleOS, which the store must be able to
reach; it takes S3's event JSON, with the token as `Authorization: Bearer <token>` (MinIO:
the webhook target's `auth_token`). A target's id is in its address in the browser.

### Google Cloud Storage

Buckets on Google Cloud are served by the `noodleos-gcs` plugin (`nix build .#noodleos-gcs`,
or `cabal build exe:noodleos-gcs`), which speaks Cloud Storage's own API as a service
account:

```toml
[[backend_plugin]]
type    = "gcs"
command = ["noodleos-gcs"]
env     = ["GOOGLE_APPLICATION_CREDENTIALS"]

[[target]]
type        = "gcs"
bucket      = "photos"
credentials = "/var/lib/noodleos/gcs-key.json"   # or leave out, for the file GOOGLE_APPLICATION_CREDENTIALS names
```

The key file is a service account's JSON key from the Cloud console; the account needs
*Storage Object Admin* on the bucket (*Storage Object Viewer* to only read), and
`storage.buckets.get`, which *Storage Legacy Bucket Reader* has.

As with S3, a `/` in an object's name is a folder separator. Unlike S3, empty folders can
be made: one is an empty object whose name ends in `/`, as the Cloud console makes them.
Moving or deleting a folder moves or deletes every object under it. Uploads stream in
8 MiB chunks and resume if a chunk fails.

To be told of others' changes as they happen, send the bucket's notifications to a Pub/Sub
topic, make a pull subscription of it, and name it as `subscription`:

```sh
gcloud storage buckets notifications create gs://photos --topic=photos-events
gcloud pubsub subscriptions create noodleos-photos --topic=photos-events
```

```toml
subscription = "projects/my-project/subscriptions/noodleos-photos"
```

The service account needs *Pub/Sub Subscriber* on the subscription. Without one, the bucket
is walked every six hours.

### WebDAV

A WebDAV target is a folder on a WebDAV server, served by the `noodleos-webdav` plugin
(`nix build .#noodleos-webdav`; declare it as above): Nextcloud and ownCloud, most NAS
boxes, Fastmail, and anything [rclone](https://rclone.org) can reach, through
`rclone serve webdav` (Dropbox, OneDrive, B2, …):

```sh
rclone serve webdav remote: --addr 127.0.0.1:8090 --user me --pass "$PASS"
NOODLEOS_DAV_PASS="$PASS" noodleos --config noodleos.toml   # with a [[target]] like the one above
```

The password never goes in the config file: `password_env` names the environment
variable that holds it (`NOODLEOS_WEBDAV_PASSWORD` if you don't name one), and that
variable must be among the plugin's `env`. The username can also go in the URL
(`https://alice@cloud.example.com/…`).

Settings → Storage asks for the URL, the username and the name of the password
variable. A target is checked when you add it, so a wrong login or URL is reported right
away. Usage shows in the sidebar if the server reports a quota.

On Nextcloud and ownCloud, what others change on the server shows up within a minute or
so: a folder there says when anything under it changed, so looking costs one request
when nothing did. Other WebDAV servers can't say, and are walked every six hours.

### Backend plugins

Only folders on this machine are built in. Every other kind of storage is a **backend plugin** (a *sidecar*, in the
code: `NoodleOS.Sidecar.*`) adds a target type: a program noodleOS starts and talks to over
its stdin and stdout. It can be written in any
language. [`examples/backend-plugin/folder.py`](examples/backend-plugin/folder.py) is a
complete one in about 250 lines of standard-library Python.

```toml
[[backend_plugin]]
type    = "folder"                                    # the [[target]] type it provides
command = ["python3", "examples/backend-plugin/folder.py"]
env     = ["FOLDER_TOKEN"]                            # the only variables it sees (plus PATH and HOME)

[[target]]
type = "folder"            # every key but `type` is passed to the plugin as is
root = "/srv/photos"
```

Plugins are started by noodleOS, so it controls their lifetime and resources. They're only
listed in config files: Settings can add targets of a plugin's type, never a plugin. A
plugin that crashes is started again, and its targets reopened.

**Protocol.** Messages are frames: headers, a blank line, a body, as in LSP.

```
Content-Length: 77
Content-Type: application/json

{"jsonrpc":"2.0","id":7,"method":"list","params":{"target":"t1","path":"/a"}}
```

JSON bodies are [JSON-RPC 2.0](https://www.jsonrpc.org/specification). File contents
travel in binary frames (`Content-Type: application/octet-stream`, with a `Stream: n`
header), ending with an empty one. noodleOS may send several requests without waiting; a
plugin may answer in any order, or one at a time.

1. `initialize {protocol: 1}`: the plugin answers with its `label`, an `icon` (a
   [Boxicons](https://boxicons.com) class), the `fields` Settings asks for
   (`{key, label, placeholder, required}`), and what it `supports`:
   `{folders, symlinks, usage, zip, concurrent}`. With `concurrent`, a plugin takes the
   frames of several requests mixed (an upload's data between other requests), so one
   upload doesn't hold up the rest; without it, a `write`'s data follows it unbroken.
2. `target/open {target, config}`: check a target's settings; answer `{name, location}`.
3. Storage requests. Paths are always inside the target, `/a/b` from its root:

| Method      | Params                        | Answer                          |
|-------------|-------------------------------|---------------------------------|
| `stat`      | `path`                        | a file                          |
| `list`      | `path`                        | the files in a folder           |
| `read`      | `path`, `offset?`, `length?`, `stream` | data frames of `stream`, an empty one, then the answer |
| `write`     | `path`, `stream`, `size`?     | noodleOS sends the data frames right after the request, then an empty one (`size`: how many bytes, when it knows) |
| `move`      | `moves: [[from, to]]`         |                                 |
| `rename`    | `path`, `name`                |                                 |
| `delete`    | `path`                        |                                 |
| `newFile`   | `path`                        | the file                        |
| `newFolder` | `path`                        | the folder (if `folders`)       |
| `copyLink`  | `from`, `to`                  | (if `symlinks`)                 |
| `zip`       | `path`, `stream`              | a folder as a zip (if `zip`; otherwise noodleOS zips it) |
| `usage`     |                               | `{used, total?}` (if `usage`)   |
| `changes/since` | `cursor`                  | `{cursor, changes: [{path, below?}]}` (if `changes`) |

Every request but `initialize` and `ping` has `target`. A file is
`{path, type: "file"|"dir", size?, mtime?, atime?, mime?, link?: "none"|"link"|"broken"}`.
Errors are JSON-RPC errors whose `data.kind` is `not_found`, `exists`, `invalid_path`,
`denied`, `unsupported`, `sign_in` or `internal`; their message is shown to the user. What a plugin
may send unasked are notifications: `log`, `changed`, `credential` and `window` (below); noodleOS sends `window` and `cancel`. A plugin exits when its stdin
closes.

A plugin whose files are behind a sign-in says `"signIn": true` in `supports`, and
answers `target/open` with a `sign_in` error while nobody is signed in. The target is then
kept, signed out; when an admin clicks it, noodleOS asks `auth/begin {target, config,
redirect}` for `{url}`, the address to send the browser to, where `redirect` is where the
service must send it back. What comes back (`code`, `state`, `error`) is given to
`auth/finish {target, config, query}`, which answers `{credential}`: anything the plugin
needs to open the target later. noodleOS keeps it in the state file and sends it as
`credential` with every `target/open`; the plugin keeps nothing itself. Where a service
replaces the credential as it's used (a refresh token good for one renewal), the plugin
sends the notification `credential {target, credential}` and noodleOS keeps the new one
in place of the old.

Others write to the same storage, so noodleOS keeps up with it: what it knows of a folder
(what a search finds, what a page shows) is put right when the folder changes. A plugin
that says `"changes": true` in `supports` is asked `changes/since {target, cursor}` every
minute: it answers the folders that aren't what they were since `cursor` (`below: true`:
nor is anything under it), and the cursor for next time. Asked with no cursor, it answers
the cursor for now and no changes. A plugin that can't go on from a cursor (too old) says
everything changed: `{path: "/", below: true}`. noodleOS keeps the cursor across restarts.
What a service sends to an address when something happens can come through noodleOS: a
plugin that says `"webhook": true` in `supports` is handed, as `webhook {target,
authorization, body}`, the JSON posted to `/targets/<id>/webhook` and the `Authorization`
header it came with. It's the plugin that knows whether that's really from its service:
an error refuses it (noodleOS answers 403). That address isn't behind a login.

A plugin that knows the moment something changes (it's told by its service) needn't wait
to be asked: it sends the notification `changed {target}`, and noodleOS asks
`changes/since` at once. A plugin that doesn't say `changes` is walked whole every six
hours instead; so is a target `changes/since` answers `unsupported` for.

Bytes are counted by the stream, if the plugin says `"window": true` in `supports` (the
handshake's `initialize` has `window: true` when noodleOS counts too). Then each side may
have 4 MiB of a stream on their way that the other hasn't taken, and waits to send more
until told so: the taker sends the notification `window {stream, bytes}` as it takes them,
a megabyte or so at a time. A slow download or upload then holds up only itself, never the
frames of other requests behind it. A plugin that doesn't count is sent, and may send,
bytes as fast as the pipe takes them.

noodleOS waits a minute for an answer (and a minute between the pieces of a file). A
request it has stopped waiting for (the minute passed, or whoever was downloading went
away) is given up with the notification `cancel {id}`: a plugin that works on several
requests at once should stop working on that one, and needn't answer it. One that ignores
`cancel` keeps a hand busy for nothing.

Every 10 seconds noodleOS sends `ping`, with no params, to see that the plugin still
answers; a running program can be stuck. Any answer counts, an error for an unknown method
too, but answer it at once, not behind other work. After a request has gone unanswered,
the target is shown as away, what's asked of it fails at once, and the heartbeat asks for
real work as well (`stat` of `/`) until that's answered. A plugin that fails the heartbeat
three times running, with no file moving either way meanwhile, is stopped and started
again, and its targets reopened. Settings → Debug → Plugins shows whether each plugin is running and
how long ago it answered.

noodleOS checks every answer: a path outside the folder asked about, a name that isn't
valid, oversized frames and requests that take too long are refused, so a plugin can't
reach past its own targets.

The plugins noodleOS ships are in [`plugins/storage`](plugins/storage).

A whole conversation, with every method in it, is written out in
[`noodleos-sidecar/test/golden/backend-plugin.txt`](noodleos-sidecar/test/golden/backend-plugin.txt)
(and [`auth-plugin.txt`](noodleos-sidecar/test/golden/auth-plugin.txt) for auth plugins).
noodleOS and the Haskell runtime are both tested against it, message for message, so it's
what a plugin can count on.

In Haskell, the [`noodleos-sidecar`](noodleos-sidecar) library has the protocol and a
runtime (`NoodleOS.Sidecar.Plugin`): give it the handshake answer and a handler, and it
does the framing, concurrency and streaming.

### Google Drive

Google Drive is a backend plugin, [`noodleos-gdrive`](plugins/storage/gdrive): a separate program,
so noodleOS doesn't link Google's code and doesn't need it to build. Build it with
`nix build .#noodleos-gdrive` (or `cabal build exe:noodleos-gdrive`).

```toml
[[backend_plugin]]
type    = "gdrive"
command = ["/path/to/noodleos-gdrive"]

[[target]]
type        = "gdrive"
credentials = "/var/lib/noodleos/gdrive.json"
# folder       = "https://drive.google.com/drive/folders/…"   # a folder, not all of My Drive
# shared_drive = "0AB…"                                       # a shared drive (its link or id)
# trash        = false                                        # delete for good, not to the trash
```

Who the target is in Drive comes from signing in, or from a credentials file:

- **Your own Drive, signed in from noodleOS:** in the
  [Cloud console](https://console.cloud.google.com), enable the Drive API, make an OAuth
  client of type *Desktop app* and download its JSON. Name it as the target's `client`
  (`client = "/var/lib/noodleos/client.json"`) with no `credentials`. The target shows
  signed out; an admin clicks it, signs in to Google, and comes back to it connected.
  noodleOS keeps what the sign-in gave in its state file. Google only sends the browser
  back to an `http://localhost` or `http://127.0.0.1` address, or one registered with the
  client, so sign in from a browser that reaches noodleOS that way (an ssh tunnel does).
- **Your own Drive, signed in from a terminal:** `noodleos-gdrive login client.json
  gdrive.json` prints a link to sign in with (on a server, forward the port it names over
  ssh), and saves your refresh token to `gdrive.json`, to name as `credentials`.
- **A service account:** its JSON key. It sees what's shared with it; in a Workspace
  domain with domain-wide delegation, `subject = "user@example.com"` acts as that user.

How Drive appears as files:

- Google Docs, Sheets, Slides and Drawings appear as `.docx`, `.xlsx`, `.pptx` and `.png`,
  exported when read. They can be renamed, moved and deleted, but not overwritten. Forms
  and Sites have no file to give, so they aren't shown.
- Shortcuts are links, to files or folders.
- Drive allows two files of one name in a folder; the oldest keeps the name and the
  others get part of their id: `photo.jpg`, `photo (~1a2B3c4D).jpg`. A `/` in a name
  shows as `∕`.
- Uploads stream in 8 MiB chunks and resume if a chunk fails. Requests Google turns away
  for being busy are retried, and deletes go to Drive's trash unless `trash = false`.
- Folder listings are kept for 20 seconds, so a change made elsewhere in Drive can take
  that long to show.

On NixOS:

```nix
services.noodleos.main = {
  enable = true;
  gdrive.enable = true;
  gdrive.targets = [ { credentials = "/var/lib/noodleos/gdrive.json"; } ];
};
```

### OneNote

OneNote is a backend plugin, [`noodleos-onenote`](plugins/storage/onenote)
(`nix build .#noodleos-onenote`, or `cabal build exe:noodleos-onenote`): a person's
notebooks, through Microsoft Graph.

```toml
[[backend_plugin]]
type    = "onenote"
command = ["noodleos-onenote"]
env     = ["ONENOTE_CLIENT_SECRET"]

[[target]]
type              = "onenote"
client_id         = "00000000-0000-0000-0000-000000000000"
client_secret_env = "ONENOTE_CLIENT_SECRET"
# tenant          = "consumers"   # personal accounts only; a tenant's id for one organisation (default "common": any)
```

noodleOS signs in as an app of yours. In the [Entra admin centre](https://entra.microsoft.com),
register an app; under *Authentication* add the *Web* redirect address
`https://<where noodleOS is>/targets/<the target's id>/signed-in` (a target's id is in its
address in the browser, once it's added); under *API permissions* add Microsoft Graph's
delegated `Notes.ReadWrite` and `offline_access`; and under *Certificates & secrets* make a
client secret, put in the variable `client_secret_env` names. The target shows signed
out: an admin clicks it, signs in to Microsoft, and comes back to it connected. Microsoft
replaces the sign-in's token each time it's used; noodleOS keeps the newest, so the
sign-in lasts as long as it's used at least every 90 days.

How OneNote appears as files:

- Notebooks are the folders at the top. In a notebook are its sections and section
  groups, also folders. In a section are its pages, each a `.html` file:
  `/Work/Meetings/Monday.html`.
- Pages of one section may share a title; the oldest keeps the name and the others get
  part of their id: `Monday.html`, `Monday (~1a2b3c4d).html`. A page with no title is
  `Untitled.html`, and a `/` in a name shows as `∕`.
- Only pages are files: a file that isn't `.html`, or isn't in a section, is refused.
  Writing a page that's there replaces it with a new page of the same name. Images in a
  page are addresses at Microsoft that need the sign-in, so they don't show when the HTML
  is opened elsewhere.
- A new folder is a new notebook (at the top) or a new section (in a notebook or a section
  group). OneNote's API can't rename, move or delete notebooks and sections, so that's
  done in OneNote itself. Pages can be renamed, moved between sections and deleted.
- Listings are kept for 20 seconds, and OneNote says nothing of changes made elsewhere, so
  they show when a folder is next opened after that.

### Dropbox

Dropbox is a backend plugin, [`noodleos-dropbox`](plugins/storage/dropbox)
(`nix build .#noodleos-dropbox`, or `cabal build exe:noodleos-dropbox`).

```toml
[[backend_plugin]]
type    = "dropbox"
command = ["noodleos-dropbox"]

[[target]]
type    = "dropbox"
app_key = "abc123def456ghi"
# folder         = "/Photos"              # a folder of the Dropbox, not all of it
# app_secret_env = "DROPBOX_APP_SECRET"   # the variable with the app's secret, to send it too (it must be in the plugin's `env`)
```

noodleOS signs in as an app of yours. In Dropbox's [App Console](https://www.dropbox.com/developers/apps),
make an app (scoped access; *Full Dropbox*, or *App folder* to keep noodleOS to a folder
of its own), give it the permissions `files.metadata.read`, `files.content.read`,
`files.content.write` and `account_info.read`, and add the redirect address
`https://<where noodleOS is>/targets/<the target's id>/signed-in` (`http://localhost…`
works too). The target shows signed out: an admin clicks it, signs in to Dropbox, and
comes back to it connected. noodleOS keeps what the sign-in gave in its state file; it
lasts until access is taken back in Dropbox.

- Dropbox takes `Report.pdf` and `report.PDF` for one name: a new file can't differ from
  one that's there by the case of its letters alone.
- Dropbox tells of changes as they happen, so what's done elsewhere (another device, the
  website) shows at once.
- Uploads stream in 8 MiB chunks. Folder listings are kept for 20 seconds, and dropped
  when Dropbox says the folder changed.

### SFTP

SFTP is a backend plugin, [`noodleos-sftp`](plugins/storage/sftp): a folder on a machine reached
over SSH. Build it with `nix build .#noodleos-sftp` (or `cabal build exe:noodleos-sftp`).

```toml
[[backend_plugin]]
type    = "sftp"
command = ["/path/to/noodleos-sftp"]
env     = ["SSH_AUTH_SOCK"]          # if keys come from an agent

[[target]]
type     = "sftp"
host     = "files.example.com"       # or a Host from ~/.ssh/config
user     = "ann"                     # optional
port     = "2222"                    # optional
folder   = "/srv/files"              # optional: the home folder otherwise
identity = "/etc/noodleos/id_ed25519"  # optional: a private key file
```

The plugin runs `ssh` (it must be on the PATH) for each target, as whoever runs noodleOS,
with their keys, known hosts and `~/.ssh/config`. Sign-in is by key only: `ssh` is never
asked for a password, and it refuses a host whose key it doesn't know yet, so connect
once by hand first (`ssh ann@files.example.com`) to accept it. The connection is made
when first needed and again if it drops. Links show as what they point to; uploads are
written beside the file and put in place when whole, where the server can do that.

### SMB

Shares on Windows machines, Samba servers and NAS boxes are served by the
[`noodleos-smb`](plugins/storage/smb) plugin (`nix build .#noodleos-smb`, or
`cabal build exe:noodleos-smb`). It speaks SMB itself (SMB 2.0.2 to 3.0.2), so nothing
needs mounting and no other program is run.

```toml
[[backend_plugin]]
type    = "smb"
command = ["noodleos-smb"]
env     = ["NOODLEOS_SMB_PASSWORD"]

[[target]]
type     = "smb"
host     = "nas.local"
share    = "photos"
username = "alice"            # or "WORKGROUP\\alice"; leave out to come as a guest
# folder       = "2026/trips"            # a folder in the share, not all of it
# password_env = "NAS_PASSWORD"          # default NOODLEOS_SMB_PASSWORD
# port         = 445
```

The password never goes in the config file: `password_env` names the environment variable
that holds it, and that variable must be among the plugin's `env`. It isn't sent to the
server either: signing in is NTLMv2, which proves the password is known without saying it.

- Every packet of a signed-in session is signed, and an answer that isn't signed by the
  server is refused, so nothing between the two can change what's said. The contents
  aren't encrypted: a share that insists on encryption, or on SMB 3.1.1, or on Kerberos,
  can't be opened.
- The server tells of changes as they happen (the share is watched, with everything under
  it), so what others do shows at once. A server that won't watch is walked every six
  hours instead. Samba tells of what's done through it anywhere in the share, but of
  what's done on its own disk only at the top of the share.
- One connection serves all requests to a target, many at once; it's made again if it
  drops. Files move a megabyte at a time where the server allows.
- Links in a share are shown as what they lead to, and deleted as themselves.

### NFS

Folders other machines export over NFS are served by the [`noodleos-nfs`](plugins/storage/nfs)
plugin (`nix build .#noodleos-nfs`, or `cabal build exe:noodleos-nfs`). It speaks NFS
version 3 itself: nothing is mounted, and it needn't be root.

```toml
[[backend_plugin]]
type    = "nfs"
command = ["noodleos-nfs"]

[[target]]
type   = "nfs"
host   = "nas.local"
export = "/srv/files"
# uid = 1000          # the user to act as there, by number (default: the one noodleOS runs as)
# gid = 100           # and the group
# port       = 2049   # default: as the server's port mapper says
# mount_port = 20048
```

- A program that isn't root calls from a port above 1023, which NFS servers refuse unless
  told otherwise: export the folder with `insecure`
  (`/srv/files 192.168.1.0/24(rw,insecure)` in `/etc/exports`).
- NFS takes the caller's word for who it is: `uid` and `gid` are who noodleOS says it is,
  and the server's own rules (`root_squash`, `all_squash`, which machines may ask) are
  what limit it. Nothing is encrypted or signed, as with any NFS 3: keep it to a network
  you trust.
- Links are shown as what they lead to, and followed. One that leads out of the export
  (above it, or from `/`) is shown broken.
- NFS says nothing of what others change, so an export is walked every six hours, and a
  folder is seen afresh whenever it's opened.

### Login

Out of the box, anyone who can reach the server can use it. To have people log in, give
noodleOS a **setup secret**: `setup_secret = "…"` in the config file, or the
`NOODLEOS_SETUP_SECRET` environment variable (not a flag: those show in process lists).

The first time you open noodleOS after that, the login page is a setup page. Enter the
secret, a name and a password, and you're the admin. From then on the secret does
nothing, and everyone else is added by an admin, in the Users tool (see below). No one's
password is in the config file.

- **The last admin can't be removed** or made an ordinary user: make someone else an admin first.
- **Forgot the password?** Stop noodleOS and start it once with `--recover`: the setup page
  is back, and the secret makes one more admin. Only someone who can run noodleOS and knows
  the secret can do this.

People can also sign in somewhere else: with passwords kept in a directory or a file, or
through a provider such as Google or Microsoft. Each of those is an
[auth plugin](#auth-plugins), a small program noodleOS starts. You pick the ones you use.

Logging in also turns on desktop sync between devices (see [The desktop](#the-desktop)).

### Auth plugins

An **auth plugin** says who someone is, so noodleOS needn't keep a password for them.
Like a backend plugin, it's a program in any language that noodleOS starts and talks to
over its stdin and stdout. Each is listed in the config file:

```toml
[[auth_plugin]]
name    = "company"                   # what the users made through it are bound to
command = ["noodleos-auth-ldap", "ldaps://ldap.example.com", "--user-dn", "uid={},ou=people,dc=example,dc=com"]
env     = []                          # the only variables it sees (plus PATH and HOME)
```

There are two kinds, by how people sign in:

| Kind | How someone signs in | The ones that come with noodleOS |
|---|---|---|
| password | A name and a password on noodleOS's login page; the plugin says whether the password is theirs. | [`noodleos-auth-ldap`](#ldap), [`noodleos-auth-htpasswd`](#a-password-file) |
| redirect | A button on the login page sends the browser somewhere else to sign in; it comes back with who they are. | [`noodleos-auth-oidc`](#signing-in-through-a-provider): Google, Microsoft, any OpenID Connect provider |

Either way, in the Users tool an admin adds someone and picks the plugin as how they sign
in: by their name for a password plugin, by their email for a redirect one.

- **The plugin only says who someone is.** Who exists, who is an admin and what each may
  do is still said in noodleOS: someone the plugin knows but no admin added doesn't get in.
- **Each user has one way in.** A user made through a plugin signs in through that plugin
  only; everyone else is checked by noodleOS as before.
- **If the plugin is down**, its users are told they couldn't be signed in, and noodleOS
  starts the plugin again. Keep an admin with a password of noodleOS's own, so you're
  never locked out.

The ones that come with noodleOS are in [`plugins/auth`](plugins/auth), a package each:
you build the one you use (`nix build .#noodleos-auth-ldap`, or `cabal build noodleos-auth-ldap`).

**Writing one.** The protocol is the backend plugins' (frames of JSON-RPC 2.0, see
[Backend plugins](#backend-plugins)). The handshake says which kind it is:

| Request | Params | Result |
|---|---|---|
| `initialize` | `{"protocol": 1}` | `{"protocol": 1, "kind": "auth", "flow": "password", "label": "Company directory", "icon": "bx-id-card"}` (`flow` is `"password"` if left out; `icon` is optional) |

A **password** plugin answers one more request:

| Request | Params | Result |
|---|---|---|
| `verify` | `{"username": "alice", "password": "…"}` | `{"ok": true}` or `{"ok": false}` |

Only `{"ok": true}` lets someone in. An error, or any other answer, counts as "couldn't be
checked", never as a yes.
[`examples/auth-plugin/passwords.py`](examples/auth-plugin/passwords.py) is a complete one
in about 120 lines of standard-library Python.

A **redirect** plugin (`"flow": "redirect"`) answers two:

| Request | Params | Result |
|---|---|---|
| `begin` | `{}` | `{"url": "https://…", "keep": …}`: where to send the browser, and anything the plugin wants back when it returns |
| `finish` | `{"keep": …, "query": {"code": "…", "state": "…"}}` | `{"claims": {"email": "alice@example.com", "name": "Alice"}}` |

The browser returns to noodleOS at `/login/oidc/callback`; `query` is what its address
carried (`code`, `state`, `error`, `error_description`). The plugin keeps nothing between
the two requests: `keep` is held by noodleOS with the browser's session, and given back
once. Who signed in is the `email` in `claims`, which must be one the plugin knows to be
theirs: noodleOS takes the plugin's word, so a sign-in the plugin can't vouch for must be
an error, never claims. `name` and `picture`, where given, are shown on their profile.

Whole conversations of both kinds are written out in
[`noodleos-sidecar/test/golden`](noodleos-sidecar/test/golden) (`auth-plugin.txt`,
`auth-redirect-plugin.txt`). In Haskell, `NoodleOS.Sidecar.Auth` in the
[`noodleos-sidecar`](noodleos-sidecar) library serves either kind from a function.
Auth plugins are set in the config file only.

#### Signing in through a provider

`noodleos-auth-oidc` signs people in through any OpenID Connect provider: Google,
Microsoft, Authelia, Authentik, Keycloak and the like. Register noodleOS with the provider
as a web application whose redirect address is `https://<your noodleOS>/login/oidc/callback`;
it gives you a client id and a client secret.

```toml
# Google accounts
[[auth_plugin]]
name    = "google"
command = ["noodleos-auth-oidc", "--google",
           "--client-id", "1234-abc.apps.googleusercontent.com",
           "--redirect-uri", "https://files.example.com/login/oidc/callback"]
env     = ["NOODLEOS_OIDC_CLIENT_SECRET"]     # the client secret

# Microsoft accounts of one organisation (its tenant id, or its domain)
[[auth_plugin]]
name    = "microsoft"
command = ["noodleos-auth-oidc", "--microsoft", "contoso.onmicrosoft.com",
           "--client-id", "…", "--redirect-uri", "https://files.example.com/login/oidc/callback",
           "--client-secret-env", "MICROSOFT_CLIENT_SECRET"]
env     = ["MICROSOFT_CLIENT_SECRET"]

# Any other provider, by its issuer
[[auth_plugin]]
name    = "authelia"
command = ["noodleos-auth-oidc", "https://auth.example.com", "--label", "Company login",
           "--client-id", "noodleos", "--redirect-uri", "https://files.example.com/login/oidc/callback"]
env     = ["NOODLEOS_OIDC_CLIENT_SECRET"]
```

| Option | What it says |
|---|---|
| `--google`, `--microsoft TENANT`, or an issuer address | Which provider. The issuer is the address its `/.well-known/openid-configuration` is under, exactly as the provider gives it. |
| `--client-id ID` | noodleOS's id at the provider. |
| `--redirect-uri URL` | Where the provider sends the browser back: noodleOS's `/login/oidc/callback`, as registered with the provider. |
| `--client-secret-env VAR` | The variable with the client secret (default `NOODLEOS_OIDC_CLIENT_SECRET`). It must be among the plugin's `env`. |
| `--unverified-email-ok` | Take an email the provider doesn't say it checked. Only for a provider that checks its users' emails without saying so. |
| `--label TEXT`, `--icon CLASS` | What the button on the login page says, and its icon. |

- Each one is a button on the login page. Several can be set at once.
- Who someone is, to noodleOS, is the **email** the provider reports, so it has to be one
  the provider checked: a sign-in is taken only if it says `email_verified: true`. Some
  providers never send that claim; `--unverified-email-ok` takes their word, and an
  explicit "not verified" is refused either way.
- The provider's token is checked before anything is believed: it must be signed by the
  provider's own key, be the provider's, be made for this client, and not have expired.
- The client secret is never in the config file or on the command line.

Before this was a plugin it was an `[[oidc]]` table in the config. That table is refused
now, with a message saying what to write instead; the users made for it sign in as
before if the plugin has the name the table had.

#### LDAP

`noodleos-auth-ldap` asks an LDAP directory (OpenLDAP, Active Directory, FreeIPA, lldap,
Authentik's or Authelia's LDAP): a password is someone's if the directory lets them sign
in with it. It speaks LDAP itself, over TLS.

```toml
# Someone's entry is written from their name:
[[auth_plugin]]
name    = "ldap"
command = ["noodleos-auth-ldap", "ldaps://ldap.example.com", "--user-dn", "uid={},ou=people,dc=example,dc=com"]
env     = []

# Or searched for, as an account that may search, among the members of a group:
[[auth_plugin]]
name    = "company"
command = ["noodleos-auth-ldap", "ldaps://dc.example.com", "--label", "Company login",
           "--base", "dc=example,dc=com", "--attribute", "sAMAccountName",
           "--member-of", "cn=files,ou=groups,dc=example,dc=com",
           "--bind-dn", "cn=noodleos,ou=services,dc=example,dc=com"]
env     = ["NOODLEOS_LDAP_PASSWORD"]      # the searching account's password
```

| Option | What it says |
|---|---|
| `--user-dn PATTERN` | Someone's DN, with `{}` where their name goes. Active Directory also takes `{}@example.com`. |
| `--base DN` | Instead: search under this for the one entry that has their name. |
| `--attribute NAME` | The attribute their name is in: `uid` (the default), `sAMAccountName`, `mail`. |
| `--member-of DN` | Only members of this group (the directory must keep `memberOf`). |
| `--bind-dn DN` | Who searches, where the directory doesn't let anyone. Its password is in `NOODLEOS_LDAP_PASSWORD`, or the variable `--bind-password-env` names. |
| `--starttls` | Start TLS on an `ldap://` connection. `ldaps://` is TLS from the start. |
| `--ca FILE` | Trust these certificates (PEM) instead of the system's: for a directory with a certificate authority of its own. |
| `--insecure` | Let passwords cross the network as they are. Without it, `ldap://` with no `--starttls` is taken only for a directory on this machine. |
| `--label TEXT` | What the Users tool calls it (default "LDAP"). |

- The server's certificate is checked: it must be for the name in the address, by an
  authority that's trusted. A directory that fails this is never sent a password.
- A name is only ever a name: what would mean something in a DN or a search is escaped.
  Where two entries have the name, neither gets in.
- An empty password is refused before the directory is asked (LDAP takes one for
  "anyone", and says yes).
- If the directory can't be reached, or won't be searched, people are told their password
  couldn't be checked. It's never taken for a yes or a no.

#### A password file

`noodleos-auth-htpasswd` checks against an htpasswd file, as Apache and nginx keep them,
so one file can serve them and noodleOS:

```toml
[[auth_plugin]]
name    = "htpasswd"
command = ["noodleos-auth-htpasswd", "/etc/noodleos/htpasswd"]
env     = []
```

```sh
htpasswd -B /etc/noodleos/htpasswd alice      # -B: bcrypt
```

It reads bcrypt (`$2y$`), Apache's MD5 (`$apr1$`, what `htpasswd` makes without `-B`)
and SHA-1 (`{SHA}`) lines. Use bcrypt: the other two are fast to guess for anyone who
gets the file. The file is read at each login, so a line added or changed works at once.

### Users and permissions

**Admins** may do everything, and they manage everyone else. The first is made with the
setup secret (see Login), and is **root**: any admin can make someone an admin, but only
root changes or removes another admin, and root always stays one. Everyone has a **Users** tool on the Home desktop: it lists who's
here (with a search) and the rooms (see [The desktop](#the-desktop)). For an admin it's also
where users are added, made admins, and given what each may do. Users and their grants are
kept in the state file.

A user can do nothing until granted something, or added to a room that grants it (see
[The desktop](#the-desktop)). A grant names a target, a folder in it, and
rights that hold there and below:

| Right | Allows |
| --- | --- |
| `list` | Seeing what's in a folder |
| `read` | Opening and downloading files |
| `write` | Uploading, creating, renaming, moving in: adding files, never replacing one |
| `delete` | Deleting, moving out, and (with `write`) saving over or replacing a file |
| `share` | Making share links (and managing those of files they may share) |

A user sees only the targets they hold a grant in, and inside one only the way down to what
they were granted. Every request is checked where it reaches storage, whatever the backend,
plugins' included. A symlink in a granted folder doesn't lead out of the grant: what it
points to must be granted too. Settings (targets, plugins, defaults) is for admins.

- **Share links** can do no more than whoever made them. A link reads its file or folder
  and nothing else, and stops working when its maker may no longer share that file (the
  right was taken away, or they were removed).
- **History** shows a user their own operations. Admins see everyone's, and whose each was.
- **Sessions:** the Users tool shows where each user is signed in, and can log them out
  everywhere. Removing a user, or changing their password, does that too.

A user signs in with a password the admin sets (or one an [auth plugin](#auth-plugins) checks), or through a provider ([`noodleos-auth-oidc`](#signing-in-through-a-provider)): then the admin adds them by
**email**, and only emails added get in. With several providers, the admin says which one
a user signs in through, so the same email at another provider isn't them. (To be the
first admin through a provider, give your email instead of a password on the setup page.) A
user's name can't be changed once made: it's what they log in with, and no two people
have the same one.

Without a setup secret, users or an auth plugin, noodleOS asks no one who they are, and everyone
may do everything.

### Changing settings from the UI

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

### Themes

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

## The desktop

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

## Plugins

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

### What comes with noodleOS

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

### Telemetry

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

### Plugin stores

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

### Board games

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

## Nix

The NixOS module runs one systemd service per entry in `services.noodleos`:

```nix
{
  inputs.noodleos.url = "github:ailrk/filehub";

  outputs = { nixpkgs, noodleos, ... }: {
    nixosConfigurations.myhost = nixpkgs.lib.nixosSystem {
      system = "x86_64-linux";
      modules = [
        noodleos.nixosModules.x86_64-linux.default
        {
          services.noodleos.home = {
            enable      = true;
            port        = 8080;
            fs          = [ "/srv/files" ];
            theme       = "dark";
            readonly    = false;
            environment = "/run/secrets/noodleos.env";   # AWS keys, AWS_ENDPOINT_URL, passwords, tokens
            configFile  = ./noodleos.toml;               # optional

            # Storage that isn't a folder on this machine: each kind is a
            # plugin, enabled the same way, with its targets beside it.
            s3.enable      = true;
            s3.targets     = [ { bucket = "photos"; } ];
            webdav.enable  = true;
            webdav.targets = [ { url = "https://cloud.example.com/remote.php/dav/files/alice"; username = "alice"; passwordEnv = "DAV_PASS"; } ];
            sftp.enable    = true;
            sftp.targets   = [ { host = "files.example.com"; folder = "/srv/files"; } ];
            gdrive.enable  = true;
            gdrive.targets = [ { credentials = "/var/lib/noodleos/gdrive.json"; } ];
          };
        }
      ];
    };
  };
}
```

The server and the storage plugins are separate packages: `noodleos`, and `noodleos-s3`,
`noodleos-gcs`, `noodleos-webdav`, `noodleos-sftp`, `noodleos-smb`, `noodleos-nfs`, `noodleos-gdrive`, `noodleos-onenote` and `noodleos-dropbox` (`nix build .#noodleos-s3`, and
so on). The module's `<plugin>.enable` starts the plugin with the server, and
`<plugin>.targets` are its targets, with the same settings as in a config file (in Nix's
spelling: `passwordEnv`, `eventsQueue`, `cloudflareQueue`, `webhookTokenEnv`, …). A
plugin is given only the variables of `environment` it needs: those its targets name, and
for S3 the AWS ones; `<plugin>.env` adds to them. The SFTP package brings its own `ssh`.

Ways to sign in are under `auth`, each by the name its users are bound to:

```nix
services.noodleos.home = {
  auth.oidc.google  = { provider = "google"; clientId = "…"; redirectUri = "https://files.example.com/login/oidc/callback"; };
  auth.oidc.work    = { provider = "microsoft"; tenant = "contoso.onmicrosoft.com"; clientId = "…";
                        redirectUri = "https://files.example.com/login/oidc/callback"; clientSecretEnv = "WORK_SECRET"; };
  auth.ldap.company = { url = "ldaps://ldap.example.com"; userDn = "uid={},ou=people,dc=example,dc=com"; };
  auth.htpasswd.file = { file = "/etc/noodleos/htpasswd"; };
};
```

The options are the [auth plugins'](#auth-plugins) own, in Nix's spelling (`userDn`,
`memberOf`, `bindDn`, `startTls`, `clientSecretEnv`, `unverifiedEmailOk`, …). Secrets
stay out of the Nix store: the client secret and a searching account's password are read
from `environment`, by the variable named. `authPlugins` declares any other auth plugin,
as `{ name; command; env; }`.

`extraConfigs` adds more TOML files, and `plugins` lists JavaScript plugin files.
`backendPlugins` declares any other [backend plugin](#backend-plugins), whose targets go
in a config file.

## Docker

The image has the server and, unless you leave them out, the storage plugins: the same
separate programs as everywhere else. The auth plugins (`noodleos-auth-ldap`,
`noodleos-auth-htpasswd`, `noodleos-auth-oidc`) are always in it, for an `[[auth_plugin]]`
in a config file to name; pass the variables they need to the container (`-e NOODLEOS_OIDC_CLIENT_SECRET`).

```sh
docker build -t noodleos .                                   # the server and every plugin
docker build -t noodleos --build-arg PLUGINS="s3 webdav" .   # the server and these (of s3, gcs, webdav, sftp, gdrive, onenote, smb, nfs, dropbox)
docker build -t noodleos --build-arg PLUGINS="" .            # the server alone
```

A container starts every plugin its image has; `NOODLEOS_PLUGINS` names the ones to start
instead. What it keeps is in `/data`: put a volume there.

```sh
docker run -d --name noodleos -p 8080:8080 \
  -v noodleos-data:/data \
  -v /srv/files:/files -e NOODLEOS_FS="/files" \
  -e NOODLEOS_PLUGINS="s3 webdav" \
  -e AWS_ACCESS_KEY_ID -e AWS_SECRET_ACCESS_KEY -e AWS_ENDPOINT_URL \
  -e NOODLEOS_WEBDAV_PASSWORD \
  noodleos
```

| Variable | What it does |
|---|---|
| `NOODLEOS_PLUGINS` | The plugins to start, of those in the image (`"s3 webdav"`). Unset: all of them. Empty: none. |
| `NOODLEOS_FS` | Folders to serve, as they're mounted in the container (`"/files /photos"`) |
| `NOODLEOS_PLUGIN_ENV` | More variables to give the plugins, by name: a WebDAV target's own password variable, a webhook token |
| `NOODLEOS_PORT` | The port inside the container (8080) |
| `NOODLEOS_STATE` | The state file (`/data/noodleos.db`) |

A plugin sees only the variables it's given. The S3 plugin is given the AWS ones (and
`CLOUDFLARE_API_TOKEN`), the WebDAV plugin `NOODLEOS_WEBDAV_PASSWORD`; name any other in
`NOODLEOS_PLUGIN_ENV`.

Buckets, WebDAV folders and the rest are added in Settings → Storage, or in a config
file: every `*.toml` mounted in `/config` is read (`-v ./noodleos.toml:/config/noodleos.toml`).
The plugins are already declared; a config file needs only its `[[target]]`s. Anything
after the image name is passed to noodleOS as an option.

`/data` is also the home folder: the SFTP plugin's `ssh` looks for keys and known hosts in
`/data/.ssh`, and the S3 plugin for AWS's config files in `/data/.aws`. The container runs
as root unless you say otherwise (`--user`); then `/data` and the folders you mount must
be that user's to use.

## Development

noodleOS is written in Haskell (server, HTML rendering with htmx) and TypeScript (the
desktop). `nix develop` gives you GHC, cabal and TypeScript. You also need
[just](https://github.com/casey/just), and Node.js for the frontend tests.

```sh
just buildjs                 # everything in js/ into noodleos/data
just run                     # build and run with _cache/config.toml
cabal test all               # Haskell unit and integration tests
just test_js                 # frontend tests
just test_ui                 # the real program in a headless browser (ui-test/; needs Chromium)
```

Everything written for the browser is in `js/`: the desktop itself, in TypeScript, and
the plugins that come with noodleOS (`js/plugins`: the viewers, tools and games), which
are plain scripts, run from their text as a plugin someone adds is. `just buildjs` puts
both where the server takes them from at compile time: the compiled desktop in
`noodleos/data/noodleos`, the plugins as they are in `noodleos/data/plugins`. Both are
checked in. Run `just buildjs` after changing anything in `js/`; nothing under
`noodleos/data` but the translations (`messages/`) is written by hand.

`js/` is laid out like the server, each folder built only on the ones before it:

- `src/lib`: what has no screen of its own (the page's text in the person's language,
  requests to the server, the types of what the server says);
- `src/ui`: parts any page uses (windows, modals, balloons, the viewer and its player);
- `src/sync`: the workspace document everyone on a desktop shares, and keeping it in step;
- `src/desktop`: the desktop, by what it's of: `windows/` (the windows open, who's at
  them, cables), `home/` (the icons on Home), `plugins/` (running, listing and editing
  plugins), `files/` (the file view: menus, dragging, selecting, thumbnails);
- `src/mobile`: the phone's page;
- `src/main.ts`, which starts it all; `theme.ts` and `serviceWorker.ts`, loaded by themselves;
- `plugins/`: the plugins that come with noodleOS; `assets/`: styles, icons, fonts and
  the libraries used as they are (`vendor/`); `test/`: the tests.

The server is the `noodleos` package, in `noodleos/`, split into libraries by folder,
each built only on the ones before it:

- `prelude`: the prelude, the errors every layer raises, and what the state file looks
  like to them.
- `utils`: general-purpose pieces (paths, files, cache, locks, TOML).
- `storage`: where files are. The storage interface, the built-in storages, targets,
  backends, and the client side of backend plugins. It knows nothing of users, sessions
  or the web.
- `user`: who people are and what they may do. Accounts, how a password is checked,
  grants and what they allow, pictures. It knows nothing of sessions or the web; what it
  keeps, it's handed.
- `core`: sessions and everything bound to them (signing in, who's signed in, rooms), the
  environment, the state file's SQLite, routes, history, shared links.
- `templates` (HTML), `server` (request handlers and route guards), and `lib`
  (configuration and startup).

`app`, `test/unit`, `test/integration`, `benchmark`, and `data` (static files) sit beside them. Next to the package: `noodleos-sidecar` (the plugin protocol, and a runtime for plugins
written in Haskell), `noodleos-sidecar-contract` (what every storage must do, as a test
its plugins run), `noodleos-oauth` (signing in to a service, shared by the plugins that
do), `plugins/storage` and `plugins/auth` (the plugins that come with noodleOS, a
package each), `examples/`, `sync/` (the sync client), and the frontend in `js/`.

In GHCi (`cabal repl`), noodleOS runs from `noodleos/`: give paths from there, e.g.
`mainDev "--config=../_cache/config.toml"`.

## License

See [LICENSE](./LICENSE).
