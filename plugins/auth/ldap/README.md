# noodleos-auth-ldap

Signs people in with their directory password: OpenLDAP, Active Directory, FreeIPA, lldap.
An auth plugin of the password kind.

A password is someone's if the directory lets them sign in with it. It speaks LDAP itself,
over TLS, and refuses to send passwords in the clear to another machine.

```toml
[[auth_plugin]]
name    = "ldap"
command = ["noodleos-auth-ldap", "ldaps://ldap.example.com", "--user-dn", "uid={},ou=people,dc=example,dc=com"]
```

Build: `nix build .#noodleos-auth-ldap` or `cabal build noodleos-auth-ldap`.
Options: the main README, [LDAP](../../../doc/login.md#ldap).
