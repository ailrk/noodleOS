# Docker

```sh
docker run -d --name noodleos -p 8080:8080 \
  -v noodleos-data:/data \
  -v /srv/files:/files -e NOODLEOS_FS=/files \
  -e NOODLEOS_SETUP_SECRET="something long" \
  ghcr.io/ailrk/noodleos
```

Or start from [`docker/compose.yml`](../docker/compose.yml).

The image has the server and every plugin. To build your own, with only the storage
plugins you use:

```sh
docker build -t noodleos .                                   # everything
docker build -t noodleos --build-arg PLUGINS="s3 webdav" .   # of s3, gcs, webdav, sftp, gdrive, onenote, smb, nfs, dropbox
docker build -t noodleos --build-arg PLUGINS="" .            # the server alone
```

The sign-in plugins (`noodleos-auth-ldap`, `noodleos-auth-htpasswd`, `noodleos-auth-oidc`)
are always included. They run only if a config file names them.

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
