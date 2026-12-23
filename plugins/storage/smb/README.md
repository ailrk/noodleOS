# noodleos-smb

A Windows or Samba share. A storage plugin: it adds the target type `smb`.

Speaks SMB 2 and 3 itself, with signing. No system mount is needed.

```toml
[[backend_plugin]]
type    = "smb"
command = ["noodleos-smb"]
```

Build: `nix build .#noodleos-smb` or `cabal build noodleos-smb`.
Settings and details: the main README, [SMB](../../../doc/storage.md#smb).
