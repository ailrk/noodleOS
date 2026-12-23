# noodleos-webdav

A WebDAV server (Nextcloud, ownCloud, a NAS). A storage plugin: it adds the target type `webdav`.

Signs in with a username and a password from an environment variable.

```toml
[[backend_plugin]]
type    = "webdav"
command = ["noodleos-webdav"]
```

Build: `nix build .#noodleos-webdav` or `cabal build noodleos-webdav`.
Settings and details: the main README, [WebDAV](../../../doc/storage.md#webdav).
