# noodleos-dropbox

A Dropbox, or a folder of one. A storage plugin: it adds the target type `dropbox`.

Signs in from noodleOS. Changes others make are picked up as they happen.

```toml
[[backend_plugin]]
type    = "dropbox"
command = ["noodleos-dropbox"]
```

Build: `nix build .#noodleos-dropbox` or `cabal build noodleos-dropbox`.
Settings and details: the main README, [Dropbox](../../../doc/storage.md#dropbox).
