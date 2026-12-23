# ui-test

noodleOS used as a person uses it: the real program, in a real (headless) browser, through
the page's own controls. This is the only place a browser is involved; everything else is
tested without one (`noodleos/test`, `js/test`, the plugins' own tests).

- `browser.mjs`: Chromium, driven over the Chrome DevTools Protocol. About 200 lines, no
  packages: go to a page, wait for something, click, type, choose a file, read what's shown.
- `noodleos.mjs`: starts the real program on an empty folder of the test's own.
- `*.test.mjs`: the tests, run by Node's own test runner.

```sh
just test_ui
```

It needs Chromium (`chromium` on the PATH, or `NOODLEOS_CHROMIUM`) and a built noodleOS
(`cabal build noodleos`, or `NOODLEOS_BIN`). `nix develop .#ui-test` has Chromium.

## What belongs here

A test here says something a person relies on, and checks it where it's true: the bytes on
disk, what the browser is given, who is let in. It doesn't check how a page looks, its
wording, or which element holds what, beyond what it must click to get there.

Keep it small. A browser test is slow and the first to turn flaky, so a rule that can be
checked without a browser is checked there. Add one here when something only the page's
JavaScript, the server and the browser together can get wrong did go wrong.
