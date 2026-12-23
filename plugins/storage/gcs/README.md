# noodleos-gcs

A Google Cloud Storage bucket. A storage plugin: it adds the target type `gcs`.

Signs in with a service account or a user's credentials. Changes others make come from a Pub/Sub subscription.

```toml
[[backend_plugin]]
type    = "gcs"
command = ["noodleos-gcs"]
```

Build: `nix build .#noodleos-gcs` or `cabal build noodleos-gcs`.
Settings and details: the main README, [Google Cloud Storage](../../../doc/storage.md#google-cloud-storage).
