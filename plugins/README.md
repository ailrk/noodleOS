# plugins

The plugins made alongside noodleOS. None is part of it: add the ones you use.

- [`storage/`](storage): kinds of storage (a target type each).
- [`auth/`](auth): ways to sign in.
- [`js/`](js): tools, viewers and games that run in the page.

A storage or auth plugin is a separate program noodleOS starts, and a package of its own.
A JavaScript plugin is one file, installed from the Plugin Store tool on Home; the website
hosts these as a [store](https://ailrk.github.io/noodleOS/store/).

Shared code lives beside this folder: [`noodleos-sidecar`](../noodleos-sidecar) (the
protocol and runtime), [`noodleos-oauth`](../noodleos-oauth) (signing in to a service),
[`noodleos-sidecar-contract`](../noodleos-sidecar-contract) (the test every storage passes).
