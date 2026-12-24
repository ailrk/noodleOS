# Development

noodleOS is written in Haskell (server, HTML rendering with htmx) and TypeScript (the
desktop). `nix develop` gives you GHC, cabal and TypeScript. You also need
[just](https://github.com/casey/just), and Node.js for the frontend tests.

```sh
just buildjs                 # everything in js/ into noodleos/data
just run                     # build and run with _cache/config.toml
cabal test all               # Haskell tests (some need Samba, unfs3, OpenLDAP: the dev shell has them)
just doctest                 # the examples in comments
just test_js                 # frontend tests
just test_ui                 # the real program in a headless browser (ui-test/; needs Chromium)
```

Everything written for the browser is in `js/`: the desktop itself, in TypeScript, and
the plugins that come with noodleOS (`js/plugins`: the viewers, tools and games), which
are plain scripts, run from their text as a plugin someone adds is. `just buildjs` puts
both where the server takes them from at compile time: the compiled desktop in
`noodleos/data/noodleos`, the plugins as they are in `noodleos/data/plugins`. Both are
checked in. Run `just buildjs` after changing anything in `js/`; nothing under
`noodleos/data` but the translations (`messages/`) is written by hand.

`js/` is laid out like the server, each folder built only on the ones before it:

- `src/lib`: what has no screen of its own (the page's text in the person's language,
  requests to the server, the types of what the server says);
- `src/ui`: parts any page uses (windows, modals, balloons, the viewer and its player);
- `src/sync`: the workspace document everyone on a desktop shares, and keeping it in step;
- `src/desktop`: the desktop, by what it's of: `windows/` (the windows open, who's at
  them, cables), `home/` (the icons on Home), `plugins/` (running, listing and editing
  plugins), `files/` (the file view: menus, dragging, selecting, thumbnails);
- `src/mobile`: the phone's page;
- `src/main.ts`, which starts it all; `theme.ts` and `serviceWorker.ts`, loaded by themselves;
- `plugins/`: the plugins that come with noodleOS; `assets/`: styles, icons, fonts and
  the libraries used as they are (`vendor/`); `test/`: the tests.

The server is the `noodleos` package, in `noodleos/`, split into libraries by folder,
each built only on the ones before it:

- `prelude`: the prelude, the errors every layer raises, and what the state file looks
  like to them.
- `utils`: general-purpose pieces (paths, files, cache, locks, TOML).
- `storage`: where files are. The storage interface, the built-in storages, targets,
  backends, and the client side of backend plugins. It knows nothing of users, sessions
  or the web.
- `user`: who people are and what they may do. Accounts, how a password is checked,
  grants and what they allow, pictures. It knows nothing of sessions or the web; what it
  keeps, it's handed.
- `core`: sessions and everything bound to them (signing in, who's signed in, rooms), the
  environment, the state file's SQLite, routes, history, shared links.
- `templates` (HTML), `server` (request handlers and route guards), and `lib`
  (configuration and startup).

`app`, `test/unit`, `test/integration`, `benchmark`, and `data` (static files) sit beside them. Next to the package: `noodleos-sidecar` (the plugin protocol, and a runtime for plugins
written in Haskell), `noodleos-sidecar-contract` (what every storage must do, as a test
its plugins run), `noodleos-oauth` (signing in to a service, shared by the plugins that
do), `plugins/storage` and `plugins/auth` (the plugins that come with noodleOS, a
package each), `examples/`, `sync/` (the sync client), and the frontend in `js/`.

In GHCi (`cabal repl`), noodleOS runs from `noodleos/`: give paths from there, e.g.
`mainDev "--config=../_cache/config.toml"`.

## The website

`site/` is the front page and the builder; the wiki pages are `doc/*.md` and
`CHANGELOG.md`. It's published to GitHub Pages when any of those change on master.

```sh
just site                    # build into _site/
just site_shots              # retake the screenshots and the film from the running program
```

## Releasing

Push a version tag (`0.2.0.0`). The release workflow builds the Linux archive and the
Docker image, checks that both start, and publishes them. Add the version to
`CHANGELOG.md` first.

```sh
nix build .#release          # the Linux archive, locally
```
