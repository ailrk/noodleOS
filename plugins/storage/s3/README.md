# noodleos-s3

An S3 bucket, or anything that speaks S3 (R2, MinIO, Ceph). A storage plugin: it adds the target type `s3`.

A folder is the keys under a prefix; there are no empty folders. Changes others make are picked up from the bucket's event notifications (SQS, a Cloudflare Queue, or a webhook).

```toml
[[backend_plugin]]
type    = "s3"
command = ["noodleos-s3"]
```

Build: `nix build .#noodleos-s3` or `cabal build noodleos-s3`.
Settings and details: the main README, [S3](../../../doc/storage.md#s3).
