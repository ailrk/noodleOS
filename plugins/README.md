# plugins

The plugins that come with noodleOS. Each is a separate program noodleOS starts, and a
package of its own: build only the ones you use.

- [`storage/`](storage): kinds of storage (a target type each).
- [`auth/`](auth): ways to sign in.

Shared code lives beside this folder: [`noodleos-sidecar`](../noodleos-sidecar) (the
protocol and runtime), [`noodleos-oauth`](../noodleos-oauth) (signing in to a service),
[`noodleos-sidecar-contract`](../noodleos-sidecar-contract) (the test every storage passes).
