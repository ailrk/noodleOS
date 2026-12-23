# Changelog

## Unreleased

Upgrading from 0.1.3.0:

- **`[[oidc]]` is gone.** Signing in through a provider is a plugin now. Replace each
  `[[oidc]]` table with an `[[auth_plugin]]` of the same name:

  ```toml
  [[auth_plugin]]
  name    = "work"
  command = ["noodleos-auth-oidc", "https://auth.example.com",
             "--client-id", "noodleos",
             "--redirect-uri", "https://files.example.com/login/oidc/callback"]
  env     = ["NOODLEOS_OIDC_CLIENT_SECRET"]
  ```

  The client secret goes in that environment variable. Existing users keep working if
  the plugin has the name the table had. `allowed_users` and `grant_type` are no longer
  read. See [doc/login.md](doc/login.md#signing-in-through-a-provider).
- **`--port` is optional** and defaults to 8080.
- **Storage plugins moved** to `plugins/storage/`. Package and program names are the same.
- **The `noodleos-auth` package was split** into `noodleos-auth-ldap` and
  `noodleos-auth-htpasswd`.

Added:

- Storage plugins: Google Cloud Storage, OneNote, SMB, NFS, Dropbox.
- Sign-in plugins: LDAP, htpasswd files, and OpenID Connect with shortcuts for Google and
  Microsoft.
- A Linux archive that runs without Nix, and a published Docker image.
- `--check-config` and `--version`.
- NixOS module options for sign-in: `auth.ldap`, `auth.htpasswd`, `auth.oidc`.
- A warning at startup when no login is required.

Fixed:

- A single-use share link refused its file to the person who opened it, and could be
  downloaded without being used up.
- Moving a file onto a name that was taken replaced the file there. It now gets a new
  name ("report (1).txt").
- S3: moving, renaming or deleting a folder only touched one object.
- A folder listing could show another folder's contents for a few seconds after a move
  or delete.
- An upload could finish without appearing in the page.
- Share link pages showed visitors a "session expired" notice.
- The Nix package didn't declare the libraries the binary needs.
- Startup errors no longer come with a stack trace.
