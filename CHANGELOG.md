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

- The sync client builds for macOS and Windows as well as Linux.
- **A public plugin store.** The Plugin Store tool now shows
  <https://ailrk.github.io/noodleOS/store/> when no `plugin_store` is configured, so the
  plugins in `store/plugins` install with a click. `plugin_store = ["none"]` turns it off.
  A store can also be plain files on any web host (`just site` writes one).
- Nineteen more plugins in the store. For rooms: Watch together, Slides, Shared document,
  Board, Queue. For files: Compare and mirror, Sort photos by date, Find in files, Encrypt,
  Large and old files, Stars, Record (screen, voice, camera, a frame of a video, a part of
  a sound). For data: Chart, JSON tools, Notebook, Log viewer, Contacts. Board games (Four
  in a row, Checkers, Go, Sea battle, Sudoku, Mines, Solitaire). Desk clock.
- Calendar shows calendar files (`.ics`). A picture's menu has **Set as wallpaper**.
- For plugins: `files.move`, and `ui.open('file', …)` opens a file as a click does.
- Signals, a plugin of 28 windows for sound and pictures as signals on cables (in
  `store/plugins/signals`).
- Twenty more plugins to add, in `store/plugins`: file tools (checksum, batch rename, folder
  sizes, duplicates, zip, photo info, code and hex viewers, music, QR for a share link,
  inbox), room tools (checklist, timer, poll, pins), cable tools (file picker, save,
  inspector), and Chess and Runner.
- For plugins: `window.noodleos.files` (list, read, write, rename, remove), `ui.folder()`,
  menu entries on folders (`mime: 'inode/directory'`), and empty-spot entries are given
  the folder.
- Images, a plugin of fourteen tools for pictures (in `store/plugins/images`). Photo Filter
  is part of it now, not built in.
- Sketch Pad is one sheet a room draws on. Calendar keeps a note for each day. Compare
  Texts takes files.
- Storage plugins: Google Cloud Storage, OneNote, SMB, NFS, Dropbox.
- Sign-in plugins: LDAP, htpasswd files, and OpenID Connect with shortcuts for Google and
  Microsoft.
- A Linux archive that runs without Nix, and a published Docker image.
- `--check-config` and `--version`.
- NixOS module options for sign-in: `auth.ldap`, `auth.htpasswd`, `auth.oidc`.
- A warning at startup when no login is required.

Fixed:

- A plugin added by a file or in Settings couldn't use what the built-in ones share
  (`window.noodleos.toolkit`): they were run in the wrong order.
- A second cable couldn't be started from an output that already had one.
- A plugin's `ui.refresh()` didn't show the folder again.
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
