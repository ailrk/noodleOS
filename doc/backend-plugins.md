# Writing a storage plugin

Only folders on this machine are built in. Every other kind of storage is a **backend plugin** (a *sidecar*, in the
code: `NoodleOS.Sidecar.*`) adds a target type: a program noodleOS starts and talks to over
its stdin and stdout. It can be written in any
language. [`examples/backend-plugin/folder.py`](../examples/backend-plugin/folder.py) is a
complete one in about 250 lines of standard-library Python.

```toml
[[backend_plugin]]
type    = "folder"                                    # the [[target]] type it provides
command = ["python3", "examples/backend-plugin/folder.py"]
env     = ["FOLDER_TOKEN"]                            # the only variables it sees (plus PATH and HOME)

[[target]]
type = "folder"            # every key but `type` is passed to the plugin as is
root = "/srv/photos"
```

Plugins are started by noodleOS, so it controls their lifetime and resources. They're only
listed in config files: Settings can add targets of a plugin's type, never a plugin. A
plugin that crashes is started again, and its targets reopened.

**Protocol.** Messages are frames: headers, a blank line, a body, as in LSP.

```
Content-Length: 77
Content-Type: application/json

{"jsonrpc":"2.0","id":7,"method":"list","params":{"target":"t1","path":"/a"}}
```

JSON bodies are [JSON-RPC 2.0](https://www.jsonrpc.org/specification). File contents
travel in binary frames (`Content-Type: application/octet-stream`, with a `Stream: n`
header), ending with an empty one. noodleOS may send several requests without waiting; a
plugin may answer in any order, or one at a time.

1. `initialize {protocol: 1}`: the plugin answers with its `label`, an `icon` (a
   [Boxicons](https://boxicons.com) class), the `fields` Settings asks for
   (`{key, label, placeholder, required}`), and what it `supports`:
   `{folders, symlinks, usage, zip, concurrent}`. With `concurrent`, a plugin takes the
   frames of several requests mixed (an upload's data between other requests), so one
   upload doesn't hold up the rest; without it, a `write`'s data follows it unbroken.
2. `target/open {target, config}`: check a target's settings; answer `{name, location}`.
3. Storage requests. Paths are always inside the target, `/a/b` from its root:

| Method      | Params                        | Answer                          |
|-------------|-------------------------------|---------------------------------|
| `stat`      | `path`                        | a file                          |
| `list`      | `path`                        | the files in a folder           |
| `read`      | `path`, `offset?`, `length?`, `stream` | data frames of `stream`, an empty one, then the answer |
| `write`     | `path`, `stream`, `size`?     | noodleOS sends the data frames right after the request, then an empty one (`size`: how many bytes, when it knows) |
| `move`      | `moves: [[from, to]]`         |                                 |
| `rename`    | `path`, `name`                |                                 |
| `delete`    | `path`                        |                                 |
| `newFile`   | `path`                        | the file                        |
| `newFolder` | `path`                        | the folder (if `folders`)       |
| `copyLink`  | `from`, `to`                  | (if `symlinks`)                 |
| `zip`       | `path`, `stream`              | a folder as a zip (if `zip`; otherwise noodleOS zips it) |
| `usage`     |                               | `{used, total?}` (if `usage`)   |
| `changes/since` | `cursor`                  | `{cursor, changes: [{path, below?}]}` (if `changes`) |

Every request but `initialize` and `ping` has `target`. A file is
`{path, type: "file"|"dir", size?, mtime?, atime?, mime?, link?: "none"|"link"|"broken"}`.
Errors are JSON-RPC errors whose `data.kind` is `not_found`, `exists`, `invalid_path`,
`denied`, `unsupported`, `sign_in` or `internal`; their message is shown to the user. What a plugin
may send unasked are notifications: `log`, `changed`, `credential` and `window` (below); noodleOS sends `window` and `cancel`. A plugin exits when its stdin
closes.

A plugin whose files are behind a sign-in says `"signIn": true` in `supports`, and
answers `target/open` with a `sign_in` error while nobody is signed in. The target is then
kept, signed out; when an admin clicks it, noodleOS asks `auth/begin {target, config,
redirect}` for `{url}`, the address to send the browser to, where `redirect` is where the
service must send it back. What comes back (`code`, `state`, `error`) is given to
`auth/finish {target, config, query}`, which answers `{credential}`: anything the plugin
needs to open the target later. noodleOS keeps it in the state file and sends it as
`credential` with every `target/open`; the plugin keeps nothing itself. Where a service
replaces the credential as it's used (a refresh token good for one renewal), the plugin
sends the notification `credential {target, credential}` and noodleOS keeps the new one
in place of the old.

Others write to the same storage, so noodleOS keeps up with it: what it knows of a folder
(what a search finds, what a page shows) is put right when the folder changes. A plugin
that says `"changes": true` in `supports` is asked `changes/since {target, cursor}` every
minute: it answers the folders that aren't what they were since `cursor` (`below: true`:
nor is anything under it), and the cursor for next time. Asked with no cursor, it answers
the cursor for now and no changes. A plugin that can't go on from a cursor (too old) says
everything changed: `{path: "/", below: true}`. noodleOS keeps the cursor across restarts.
What a service sends to an address when something happens can come through noodleOS: a
plugin that says `"webhook": true` in `supports` is handed, as `webhook {target,
authorization, body}`, the JSON posted to `/targets/<id>/webhook` and the `Authorization`
header it came with. It's the plugin that knows whether that's really from its service:
an error refuses it (noodleOS answers 403). That address isn't behind a login.

A plugin that knows the moment something changes (it's told by its service) needn't wait
to be asked: it sends the notification `changed {target}`, and noodleOS asks
`changes/since` at once. A plugin that doesn't say `changes` is walked whole every six
hours instead; so is a target `changes/since` answers `unsupported` for.

Bytes are counted by the stream, if the plugin says `"window": true` in `supports` (the
handshake's `initialize` has `window: true` when noodleOS counts too). Then each side may
have 4 MiB of a stream on their way that the other hasn't taken, and waits to send more
until told so: the taker sends the notification `window {stream, bytes}` as it takes them,
a megabyte or so at a time. A slow download or upload then holds up only itself, never the
frames of other requests behind it. A plugin that doesn't count is sent, and may send,
bytes as fast as the pipe takes them.

noodleOS waits a minute for an answer (and a minute between the pieces of a file). A
request it has stopped waiting for (the minute passed, or whoever was downloading went
away) is given up with the notification `cancel {id}`: a plugin that works on several
requests at once should stop working on that one, and needn't answer it. One that ignores
`cancel` keeps a hand busy for nothing.

Every 10 seconds noodleOS sends `ping`, with no params, to see that the plugin still
answers; a running program can be stuck. Any answer counts, an error for an unknown method
too, but answer it at once, not behind other work. After a request has gone unanswered,
the target is shown as away, what's asked of it fails at once, and the heartbeat asks for
real work as well (`stat` of `/`) until that's answered. A plugin that fails the heartbeat
three times running, with no file moving either way meanwhile, is stopped and started
again, and its targets reopened. Settings → Debug → Plugins shows whether each plugin is running and
how long ago it answered.

noodleOS checks every answer: a path outside the folder asked about, a name that isn't
valid, oversized frames and requests that take too long are refused, so a plugin can't
reach past its own targets.

The plugins noodleOS ships are in [`plugins/storage`](../plugins/storage).

A whole conversation, with every method in it, is written out in
[`noodleos-sidecar/test/golden/backend-plugin.txt`](../noodleos-sidecar/test/golden/backend-plugin.txt)
(and [`auth-plugin.txt`](../noodleos-sidecar/test/golden/auth-plugin.txt) for auth plugins).
noodleOS and the Haskell runtime are both tested against it, message for message, so it's
what a plugin can count on.

In Haskell, the [`noodleos-sidecar`](../noodleos-sidecar) library has the protocol and a
runtime (`NoodleOS.Sidecar.Plugin`): give it the handshake answer and a handler, and it
does the framing, concurrency and streaming.
