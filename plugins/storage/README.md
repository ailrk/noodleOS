# Storage plugins

Each adds a kind of storage to noodleOS, as a target type. Only folders on the machine
are built in; everything else is one of these.

| Plugin | Storage |
|---|---|
| [`s3`](s3) | S3 buckets, and anything that speaks S3 |
| [`gcs`](gcs) | Google Cloud Storage buckets |
| [`gdrive`](gdrive) | Google Drive |
| [`onenote`](onenote) | OneNote notebooks |
| [`dropbox`](dropbox) | Dropbox |
| [`webdav`](webdav) | WebDAV servers |
| [`sftp`](sftp) | folders over SSH |
| [`smb`](smb) | Windows and Samba shares |
| [`nfs`](nfs) | NFS exports |

All of them pass the same test of what a storage must do
([`noodleos-sidecar-contract`](../../noodleos-sidecar-contract)), except OneNote, which
isn't a general file store. How to write one: the main README,
[Backend plugins](../../doc/backend-plugins.md#backend-plugins).
