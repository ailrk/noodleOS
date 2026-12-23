# Login, sign-in and users

## Login

Out of the box, anyone who can reach the server can use it. To have people log in, give
noodleOS a **setup secret**: `setup_secret = "…"` in the config file, or the
`NOODLEOS_SETUP_SECRET` environment variable (not a flag: those show in process lists).

The first time you open noodleOS after that, the login page is a setup page. Enter the
secret, a name and a password, and you're the admin. From then on the secret does
nothing, and everyone else is added by an admin, in the Users tool (see below). No one's
password is in the config file.

- **The last admin can't be removed** or made an ordinary user: make someone else an admin first.
- **Forgot the password?** Stop noodleOS and start it once with `--recover`: the setup page
  is back, and the secret makes one more admin. Only someone who can run noodleOS and knows
  the secret can do this.

People can also sign in somewhere else: with passwords kept in a directory or a file, or
through a provider such as Google or Microsoft. Each of those is an
[auth plugin](#auth-plugins), a small program noodleOS starts. You pick the ones you use.

Logging in also turns on desktop sync between devices (see [The desktop](desktop.md#the-desktop)).

## Auth plugins

An **auth plugin** says who someone is, so noodleOS needn't keep a password for them.
Like a backend plugin, it's a program in any language that noodleOS starts and talks to
over its stdin and stdout. Each is listed in the config file:

```toml
[[auth_plugin]]
name    = "company"                   # what the users made through it are bound to
command = ["noodleos-auth-ldap", "ldaps://ldap.example.com", "--user-dn", "uid={},ou=people,dc=example,dc=com"]
env     = []                          # the only variables it sees (plus PATH and HOME)
```

There are two kinds, by how people sign in:

| Kind | How someone signs in | The ones that come with noodleOS |
|---|---|---|
| password | A name and a password on noodleOS's login page; the plugin says whether the password is theirs. | [`noodleos-auth-ldap`](#ldap), [`noodleos-auth-htpasswd`](#a-password-file) |
| redirect | A button on the login page sends the browser somewhere else to sign in; it comes back with who they are. | [`noodleos-auth-oidc`](#signing-in-through-a-provider): Google, Microsoft, any OpenID Connect provider |

Either way, in the Users tool an admin adds someone and picks the plugin as how they sign
in: by their name for a password plugin, by their email for a redirect one.

- **The plugin only says who someone is.** Who exists, who is an admin and what each may
  do is still said in noodleOS: someone the plugin knows but no admin added doesn't get in.
- **Each user has one way in.** A user made through a plugin signs in through that plugin
  only; everyone else is checked by noodleOS as before.
- **If the plugin is down**, its users are told they couldn't be signed in, and noodleOS
  starts the plugin again. Keep an admin with a password of noodleOS's own, so you're
  never locked out.

The ones that come with noodleOS are in [`plugins/auth`](../plugins/auth), a package each:
you build the one you use (`nix build .#noodleos-auth-ldap`, or `cabal build noodleos-auth-ldap`).

**Writing one.** The protocol is the backend plugins' (frames of JSON-RPC 2.0, see
[Backend plugins](backend-plugins.md#backend-plugins)). The handshake says which kind it is:

| Request | Params | Result |
|---|---|---|
| `initialize` | `{"protocol": 1}` | `{"protocol": 1, "kind": "auth", "flow": "password", "label": "Company directory", "icon": "bx-id-card"}` (`flow` is `"password"` if left out; `icon` is optional) |

A **password** plugin answers one more request:

| Request | Params | Result |
|---|---|---|
| `verify` | `{"username": "alice", "password": "…"}` | `{"ok": true}` or `{"ok": false}` |

Only `{"ok": true}` lets someone in. An error, or any other answer, counts as "couldn't be
checked", never as a yes.
[`examples/auth-plugin/passwords.py`](../examples/auth-plugin/passwords.py) is a complete one
in about 120 lines of standard-library Python.

A **redirect** plugin (`"flow": "redirect"`) answers two:

| Request | Params | Result |
|---|---|---|
| `begin` | `{}` | `{"url": "https://…", "keep": …}`: where to send the browser, and anything the plugin wants back when it returns |
| `finish` | `{"keep": …, "query": {"code": "…", "state": "…"}}` | `{"claims": {"email": "alice@example.com", "name": "Alice"}}` |

The browser returns to noodleOS at `/login/oidc/callback`; `query` is what its address
carried (`code`, `state`, `error`, `error_description`). The plugin keeps nothing between
the two requests: `keep` is held by noodleOS with the browser's session, and given back
once. Who signed in is the `email` in `claims`, which must be one the plugin knows to be
theirs: noodleOS takes the plugin's word, so a sign-in the plugin can't vouch for must be
an error, never claims. `name` and `picture`, where given, are shown on their profile.

Whole conversations of both kinds are written out in
[`noodleos-sidecar/test/golden`](../noodleos-sidecar/test/golden) (`auth-plugin.txt`,
`auth-redirect-plugin.txt`). In Haskell, `NoodleOS.Sidecar.Auth` in the
[`noodleos-sidecar`](../noodleos-sidecar) library serves either kind from a function.
Auth plugins are set in the config file only.

### Signing in through a provider

`noodleos-auth-oidc` signs people in through any OpenID Connect provider: Google,
Microsoft, Authelia, Authentik, Keycloak and the like. Register noodleOS with the provider
as a web application whose redirect address is `https://<your noodleOS>/login/oidc/callback`;
it gives you a client id and a client secret.

```toml
# Google accounts
[[auth_plugin]]
name    = "google"
command = ["noodleos-auth-oidc", "--google",
           "--client-id", "1234-abc.apps.googleusercontent.com",
           "--redirect-uri", "https://files.example.com/login/oidc/callback"]
env     = ["NOODLEOS_OIDC_CLIENT_SECRET"]     # the client secret

# Microsoft accounts of one organisation (its tenant id, or its domain)
[[auth_plugin]]
name    = "microsoft"
command = ["noodleos-auth-oidc", "--microsoft", "contoso.onmicrosoft.com",
           "--client-id", "…", "--redirect-uri", "https://files.example.com/login/oidc/callback",
           "--client-secret-env", "MICROSOFT_CLIENT_SECRET"]
env     = ["MICROSOFT_CLIENT_SECRET"]

# Any other provider, by its issuer
[[auth_plugin]]
name    = "authelia"
command = ["noodleos-auth-oidc", "https://auth.example.com", "--label", "Company login",
           "--client-id", "noodleos", "--redirect-uri", "https://files.example.com/login/oidc/callback"]
env     = ["NOODLEOS_OIDC_CLIENT_SECRET"]
```

| Option | What it says |
|---|---|
| `--google`, `--microsoft TENANT`, or an issuer address | Which provider. The issuer is the address its `/.well-known/openid-configuration` is under, exactly as the provider gives it. |
| `--client-id ID` | noodleOS's id at the provider. |
| `--redirect-uri URL` | Where the provider sends the browser back: noodleOS's `/login/oidc/callback`, as registered with the provider. |
| `--client-secret-env VAR` | The variable with the client secret (default `NOODLEOS_OIDC_CLIENT_SECRET`). It must be among the plugin's `env`. |
| `--unverified-email-ok` | Take an email the provider doesn't say it checked. Only for a provider that checks its users' emails without saying so. |
| `--label TEXT`, `--icon CLASS` | What the button on the login page says, and its icon. |

- Each one is a button on the login page. Several can be set at once.
- Who someone is, to noodleOS, is the **email** the provider reports, so it has to be one
  the provider checked: a sign-in is taken only if it says `email_verified: true`. Some
  providers never send that claim; `--unverified-email-ok` takes their word, and an
  explicit "not verified" is refused either way.
- The provider's token is checked before anything is believed: it must be signed by the
  provider's own key, be the provider's, be made for this client, and not have expired.
- The client secret is never in the config file or on the command line.

Before this was a plugin it was an `[[oidc]]` table in the config. That table is refused
now, with a message saying what to write instead; the users made for it sign in as
before if the plugin has the name the table had.

### LDAP

`noodleos-auth-ldap` asks an LDAP directory (OpenLDAP, Active Directory, FreeIPA, lldap,
Authentik's or Authelia's LDAP): a password is someone's if the directory lets them sign
in with it. It speaks LDAP itself, over TLS.

```toml
# Someone's entry is written from their name:
[[auth_plugin]]
name    = "ldap"
command = ["noodleos-auth-ldap", "ldaps://ldap.example.com", "--user-dn", "uid={},ou=people,dc=example,dc=com"]
env     = []

# Or searched for, as an account that may search, among the members of a group:
[[auth_plugin]]
name    = "company"
command = ["noodleos-auth-ldap", "ldaps://dc.example.com", "--label", "Company login",
           "--base", "dc=example,dc=com", "--attribute", "sAMAccountName",
           "--member-of", "cn=files,ou=groups,dc=example,dc=com",
           "--bind-dn", "cn=noodleos,ou=services,dc=example,dc=com"]
env     = ["NOODLEOS_LDAP_PASSWORD"]      # the searching account's password
```

| Option | What it says |
|---|---|
| `--user-dn PATTERN` | Someone's DN, with `{}` where their name goes. Active Directory also takes `{}@example.com`. |
| `--base DN` | Instead: search under this for the one entry that has their name. |
| `--attribute NAME` | The attribute their name is in: `uid` (the default), `sAMAccountName`, `mail`. |
| `--member-of DN` | Only members of this group (the directory must keep `memberOf`). |
| `--bind-dn DN` | Who searches, where the directory doesn't let anyone. Its password is in `NOODLEOS_LDAP_PASSWORD`, or the variable `--bind-password-env` names. |
| `--starttls` | Start TLS on an `ldap://` connection. `ldaps://` is TLS from the start. |
| `--ca FILE` | Trust these certificates (PEM) instead of the system's: for a directory with a certificate authority of its own. |
| `--insecure` | Let passwords cross the network as they are. Without it, `ldap://` with no `--starttls` is taken only for a directory on this machine. |
| `--label TEXT` | What the Users tool calls it (default "LDAP"). |

- The server's certificate is checked: it must be for the name in the address, by an
  authority that's trusted. A directory that fails this is never sent a password.
- A name is only ever a name: what would mean something in a DN or a search is escaped.
  Where two entries have the name, neither gets in.
- An empty password is refused before the directory is asked (LDAP takes one for
  "anyone", and says yes).
- If the directory can't be reached, or won't be searched, people are told their password
  couldn't be checked. It's never taken for a yes or a no.

### A password file

`noodleos-auth-htpasswd` checks against an htpasswd file, as Apache and nginx keep them,
so one file can serve them and noodleOS:

```toml
[[auth_plugin]]
name    = "htpasswd"
command = ["noodleos-auth-htpasswd", "/etc/noodleos/htpasswd"]
env     = []
```

```sh
htpasswd -B /etc/noodleos/htpasswd alice      # -B: bcrypt
```

It reads bcrypt (`$2y$`), Apache's MD5 (`$apr1$`, what `htpasswd` makes without `-B`)
and SHA-1 (`{SHA}`) lines. Use bcrypt: the other two are fast to guess for anyone who
gets the file. The file is read at each login, so a line added or changed works at once.

## Users and permissions

**Admins** may do everything, and they manage everyone else. The first is made with the
setup secret (see Login), and is **root**: any admin can make someone an admin, but only
root changes or removes another admin, and root always stays one. Everyone has a **Users** tool on the Home desktop: it lists who's
here (with a search) and the rooms (see [The desktop](desktop.md#the-desktop)). For an admin it's also
where users are added, made admins, and given what each may do. Users and their grants are
kept in the state file.

A user can do nothing until granted something, or added to a room that grants it (see
[The desktop](desktop.md#the-desktop)). A grant names a target, a folder in it, and
rights that hold there and below:

| Right | Allows |
| --- | --- |
| `list` | Seeing what's in a folder |
| `read` | Opening and downloading files |
| `write` | Uploading, creating, renaming, moving in: adding files, never replacing one |
| `delete` | Deleting, moving out, and (with `write`) saving over or replacing a file |
| `share` | Making share links (and managing those of files they may share) |

A user sees only the targets they hold a grant in, and inside one only the way down to what
they were granted. Every request is checked where it reaches storage, whatever the backend,
plugins' included. A symlink in a granted folder doesn't lead out of the grant: what it
points to must be granted too. Settings (targets, plugins, defaults) is for admins.

- **Share links** can do no more than whoever made them. A link reads its file or folder
  and nothing else, and stops working when its maker may no longer share that file (the
  right was taken away, or they were removed).
- **History** shows a user their own operations. Admins see everyone's, and whose each was.
- **Sessions:** the Users tool shows where each user is signed in, and can log them out
  everywhere. Removing a user, or changing their password, does that too.

A user signs in with a password the admin sets (or one an [auth plugin](#auth-plugins) checks), or through a provider ([`noodleos-auth-oidc`](#signing-in-through-a-provider)): then the admin adds them by
**email**, and only emails added get in. With several providers, the admin says which one
a user signs in through, so the same email at another provider isn't them. (To be the
first admin through a provider, give your email instead of a password on the setup page.) A
user's name can't be changed once made: it's what they log in with, and no two people
have the same one.

Without a setup secret, users or an auth plugin, noodleOS asks no one who they are, and everyone
may do everything.
