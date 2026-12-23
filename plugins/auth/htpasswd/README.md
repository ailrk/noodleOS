# noodleos-auth-htpasswd

Signs people in against an htpasswd file, as Apache and nginx keep them, so one file can
serve them and noodleOS. An auth plugin of the password kind.

Reads bcrypt, Apache's MD5 and SHA-1 lines; use bcrypt. The file is read at each login.

```toml
[[auth_plugin]]
name    = "htpasswd"
command = ["noodleos-auth-htpasswd", "/etc/noodleos/htpasswd"]
```

Build: `nix build .#noodleos-auth-htpasswd` or `cabal build noodleos-auth-htpasswd`.
Details: the main README, [A password file](../../../doc/login.md#a-password-file).
