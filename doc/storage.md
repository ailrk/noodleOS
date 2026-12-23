# Storage

Folders on the machine are built in (`type = "fs"`). Everything else is a plugin: a
separate program that noodleOS starts. Declare the plugin once, then its targets:

```toml
[[backend_plugin]]
type    = "s3"
command = ["noodleos-s3"]          # full path if it isn't on your PATH
env     = ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_REGION"]

[[target]]
type   = "s3"
bucket = "photos"
```

A plugin sees only the environment variables listed in its `env`. Targets can also be
added in the browser, under Settings → Storage. The plugins are in the release archive
and the Docker image; with Nix each is its own package (`nix build .#noodleos-s3`).

## S3

Buckets are served by the `noodleos-s3` plugin (declared as above). It finds AWS credentials the standard way (`AWS_ACCESS_KEY_ID`,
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

## Google Cloud Storage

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

## WebDAV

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

## Google Drive

Google Drive is a backend plugin, [`noodleos-gdrive`](../plugins/storage/gdrive): a separate program,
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

## OneNote

OneNote is a backend plugin, [`noodleos-onenote`](../plugins/storage/onenote)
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

## Dropbox

Dropbox is a backend plugin, [`noodleos-dropbox`](../plugins/storage/dropbox)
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

## SFTP

SFTP is a backend plugin, [`noodleos-sftp`](../plugins/storage/sftp): a folder on a machine reached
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

## SMB

Shares on Windows machines, Samba servers and NAS boxes are served by the
[`noodleos-smb`](../plugins/storage/smb) plugin (`nix build .#noodleos-smb`, or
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

## NFS

Folders other machines export over NFS are served by the [`noodleos-nfs`](../plugins/storage/nfs)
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
