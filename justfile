default:
  @just --list


build:
    cd noodleos && cabal2nix . > default.nix
    cd noodleos-sidecar && cabal2nix . > default.nix
    cd noodleos-sidecar-contract && cabal2nix . > default.nix
    cd noodleos-oauth && cabal2nix . > default.nix
    cd plugins/storage/gdrive && cabal2nix . > default.nix
    cd plugins/storage/gcs && cabal2nix . > default.nix
    cd plugins/auth/ldap && cabal2nix . > default.nix
    cd plugins/auth/htpasswd && cabal2nix . > default.nix
    cd plugins/auth/oidc && cabal2nix . > default.nix
    cd plugins/storage/dropbox && cabal2nix . > default.nix
    cd plugins/storage/nfs && cabal2nix . > default.nix
    cd plugins/storage/smb && cabal2nix . > default.nix
    cd plugins/storage/onenote && cabal2nix . > default.nix
    cd plugins/storage/sftp && cabal2nix . > default.nix
    cd plugins/storage/webdav && cabal2nix . > default.nix
    cd plugins/storage/s3 && cabal2nix . > default.nix
    nix build


# The Google Drive backend plugin (optional: noodleOS doesn't need it).
build_gdrive:
    nix build .#noodleos-gdrive


buildjs:
    #!/usr/bin/env bash
    rm -rf noodleos/data/noodleos noodleos/data/plugins
    pushd js/ && just build_with_external && popd
    mv -fT js/dist/ noodleos/data/noodleos
    # The plugins that come with noodleOS (js/plugins) are plain scripts: taken as they are.
    cp -r js/plugins noodleos/data/plugins


vis:
    hp2ps -c -M noodleos.hp
    ps2pdf noodleos.ps


clean:
    cabal clean
    rm -f noodleos.hp
    rm -f noodleos.ps
    rm -f noodleos.pdf
    rm -f noodleos.prof
    rm -f noodleos.aux


watch: buildjs
  ghcid -c "cabal --flags=debug repl noodleos:lib:noodleos noodleos:lib:noodleos-core noodleos:lib:noodleos-storage noodleos:lib:noodleos-user noodleos:lib:noodleos-server noodleos:lib:noodleos-templates noodleos:lib:noodleos-utils"


repl: buildjs
  cabal repl all


run: buildjs
  just buildjs
  cabal run --flags=DEBUG exe:noodleos -- --config _cache/config.toml +RTS -s -RTS


test_integration:
  ghcid -c "cabal repl noodleos_test_integration noodleos"  -T "Main.main" -W


test_unit:
  ghcid -c "cabal repl noodleos_test_unit noodleos"  -T "Main.main" -W


# The examples in comments (>>>), run: they say what the code does, so they
# must be true. (A build of their own, so the usual one isn't configured anew.)
doctest:
  cabal repl noodleos:noodleos-utils --with-compiler=doctest --builddir=dist-doctest
  cabal repl lib:noodleos-sidecar    --with-compiler=doctest --builddir=dist-doctest
  cabal repl lib:noodleos-auth-ldap  --with-compiler=doctest --builddir=dist-doctest
  cabal repl lib:noodleos-s3         --with-compiler=doctest --builddir=dist-doctest


# Frontend tests (no npm dependencies). Type-checks, then runs them with Node's
# built-in runner. Reproduce a property failure with PROP_SEED=<seed>.
test_js:
  cd js && tsc -p tsconfig.test.json && node --test test/*.test.ts

alias testjs := test_js


# The plugins of plugins/js, each used through the page as the UI tests are
# run (needs Chromium). The program is the one cabal built, unless NOODLEOS_BIN names another.
test_plugins:
  #!/usr/bin/env bash
  set -euo pipefail
  if [ -z "${NOODLEOS_BIN:-}" ]; then
    just buildjs && cabal build noodleos:exe:noodleos
    export NOODLEOS_BIN="$(cabal list-bin noodleos)"
  fi
  # (The store's own program: the store as plain files is held to what it says.)
  if [ -z "${NOODLEOS_STORE_BIN:-}" ]; then
    cabal build noodleos-plugin-store
    export NOODLEOS_STORE_BIN="$(cabal list-bin noodleos-plugin-store)"
  fi
  export NOODLEOS_CWD="${NOODLEOS_CWD:-$PWD/noodleos}"
  node --test --test-concurrency=2 --test-timeout=180000 plugins/js/*.test.mjs

# The website, into _site/: the front page and the wiki made from doc/ (site/build.mjs).
site:
  node site/build.mjs

# The website's pictures and film, taken again of the program as it is now
# (site/shots.mjs; needs Chromium, curl and ffmpeg, the network for the sample
# photos, and unfsd to show a NAS).
# The programs are the ones cabal built, unless NOODLEOS_BIN and NOODLEOS_PLUGINS
# (the folder the storage plugins are in) name others.
site_shots:
  #!/usr/bin/env bash
  set -euo pipefail
  work="$(mktemp -d)"
  trap 'rm -rf "$work"' EXIT
  if [ -z "${NOODLEOS_BIN:-}" ]; then
    just buildjs && cabal build noodleos:exe:noodleos
    export NOODLEOS_BIN="$(cabal list-bin noodleos)"
  fi
  if [ -z "${NOODLEOS_PLUGINS:-}" ]; then
    export NOODLEOS_PLUGINS="$work/plugins"
    mkdir "$NOODLEOS_PLUGINS"
    for kind in s3 gcs gdrive dropbox onenote webdav sftp smb nfs; do
      cabal build "exe:noodleos-$kind" && ln -s "$(cabal list-bin "exe:noodleos-$kind")" "$NOODLEOS_PLUGINS/"
    done
  fi
  # (Plugins of your own to show on Home, if they're there: Chess and Flappy Bird.)
  export NOODLEOS_EXTRAS="${NOODLEOS_EXTRAS:-$PWD/_cache/plugins}"
  export NOODLEOS_CWD="${NOODLEOS_CWD:-$PWD/noodleos}"
  export NOODLEOS_DEMO="$work/demo"
  mkdir "$NOODLEOS_DEMO"
  site/demo.sh "$NOODLEOS_DEMO"
  node site/shots.mjs

# noodleOS used as a person uses it: the real program, in a headless browser
# (ui-test/). The program is the one cabal built, unless NOODLEOS_BIN names another.
test_ui:
  #!/usr/bin/env bash
  set -euo pipefail
  # (The page's scripts are built into the program: both are made anew first, so what's tested is what's here.)
  if [ -z "${NOODLEOS_BIN:-}" ]; then
    just buildjs && cabal build noodleos:exe:noodleos
    export NOODLEOS_BIN="$(cabal list-bin noodleos)"
  fi
  export NOODLEOS_CWD="${NOODLEOS_CWD:-$PWD/noodleos}"
  # (A file or two at a time: each has a noodleOS and a browser of its own.)
  # (A test that takes minutes has stalled: it's ended, and says so.)
  node --test --test-concurrency=2 --test-timeout=180000 ui-test/*.test.mjs


# The program that keeps a folder on someone's machine the same as one here
# (sync/, C): sync/dist/noodle-sync. Its own tests: the plan, and what's written down.
build_sync:
  cd sync && just build

test_sync:
  cd sync && just test

# Regenerate the merge fixtures shared by the JS and Haskell tests (after changing the merge).
gen_merge_fixtures:
  node js/test/fixtures/merge-fixtures.ts > js/test/fixtures/workspace-merge.json
