# noodleos-gdrive

A Google Drive: someone's My Drive, a folder of it, or a shared drive. A storage plugin: it adds the target type `gdrive`.

Signs in from noodleOS, from a terminal (`noodleos-gdrive login`), or with a service account. Docs, Sheets and Slides appear as Office files.

```toml
[[backend_plugin]]
type    = "gdrive"
command = ["noodleos-gdrive"]
```

Build: `nix build .#noodleos-gdrive` or `cabal build noodleos-gdrive`.
Settings and details: the main README, [Google Drive](../../../doc/storage.md#google-drive).
