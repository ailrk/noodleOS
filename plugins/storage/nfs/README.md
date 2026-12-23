# noodleos-nfs

A folder another machine exports over NFS. A storage plugin: it adds the target type `nfs`.

Speaks NFS 3 itself, from an ordinary user's port. No system mount is needed.

```toml
[[backend_plugin]]
type    = "nfs"
command = ["noodleos-nfs"]
```

Build: `nix build .#noodleos-nfs` or `cabal build noodleos-nfs`.
Settings and details: the main README, [NFS](../../../doc/storage.md#nfs).
