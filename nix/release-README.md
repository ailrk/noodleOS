# noodleOS

Unpack this anywhere and run it from there:

    ./bin/noodleos --fs ~/Documents

Then open http://localhost:8080.

`bin/` also has the plugins: storage (`noodleos-s3`, `noodleos-webdav`, …) and
sign-in (`noodleos-auth-ldap`, `noodleos-auth-oidc`, …). A plugin runs only if a config
file names it, with its full path:

    [[backend_plugin]]
    type    = "s3"
    command = ["/opt/noodleos/bin/noodleos-s3"]

    [[target]]
    type   = "s3"
    bucket = "photos"

    ./bin/noodleos --config noodleos.toml

Keep `bin/`, `libexec/` and `lib/` together: the programs use the libraries in `lib/`,
not the system's. Documentation: https://github.com/ailrk/noodleOS
