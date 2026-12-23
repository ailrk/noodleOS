# noodleos-onenote

OneNote notebooks, through Microsoft Graph. A storage plugin: it adds the target type `onenote`.

Notebooks, section groups and sections are folders; pages are `.html` files. Signs in from noodleOS.

```toml
[[backend_plugin]]
type    = "onenote"
command = ["noodleos-onenote"]
```

Build: `nix build .#noodleos-onenote` or `cabal build noodleos-onenote`.
Settings and details: the main README, [OneNote](../../../doc/storage.md#onenote).
