# Auth plugins

Each is a way to sign in to noodleOS without noodleOS keeping the password. A plugin only
says who someone is; who exists and what they may do is still set in noodleOS.

| Plugin | Kind | Signs in with |
|---|---|---|
| [`ldap`](ldap) | password | a directory: OpenLDAP, Active Directory, FreeIPA |
| [`htpasswd`](htpasswd) | password | an htpasswd file, as Apache and nginx keep |
| [`oidc`](oidc) | redirect | Google, Microsoft, or any OpenID Connect provider |

A **password** plugin checks the name and password typed on noodleOS's login page. A
**redirect** plugin sends the browser elsewhere to sign in. Pick the ones you need; each
is its own package. How to write one: the main README,
[Auth plugins](../../doc/login.md#auth-plugins).
