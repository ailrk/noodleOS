# noodleos-sftp

A folder on a machine reached over SSH. A storage plugin: it adds the target type `sftp`.

Runs the system's `ssh` and speaks SFTP over it, so keys, agents and `~/.ssh/config` work as usual.

```toml
[[backend_plugin]]
type    = "sftp"
command = ["noodleos-sftp"]
```

Build: `nix build .#noodleos-sftp` or `cabal build noodleos-sftp`.
Settings and details: the main README, [SFTP](../../../doc/storage.md#sftp).
