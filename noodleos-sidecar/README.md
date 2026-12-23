# noodleos-sidecar

The plugin protocol, and a runtime for plugins written in Haskell.

A plugin is a program noodleOS starts and talks to over stdin and stdout. This library is
what both ends share: noodleOS links it for the protocol, and a Haskell plugin links it to
get the framing, concurrency and streaming done for it.

- `NoodleOS.Sidecar.Protocol`: frames and JSON-RPC messages.
- `NoodleOS.Sidecar.Plugin`: run a storage plugin from a handler.
- `NoodleOS.Sidecar.Auth`: run an auth plugin (passwords checked, or sign-in elsewhere).
- `NoodleOS.Sidecar.Kept`, `NoodleOS.Sidecar.Get`: a short-lived cache, a byte reader.

`test/golden/` holds whole conversations, written out. noodleOS and this runtime are both
tested against them, so they are what a plugin in any language can count on.

Docs: the main README, [Backend plugins](../doc/backend-plugins.md#backend-plugins) and
[Auth plugins](../doc/login.md#auth-plugins).
