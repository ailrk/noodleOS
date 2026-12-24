# Nix and NixOS

```sh
nix run github:ailrk/noodleOS -- --fs ~/Documents       # try it
nix build github:ailrk/noodleOS#noodleos-s3             # a plugin
```

There's no binary cache, so the first build compiles noodleOS (about ten minutes). Tests
aren't run when you install; `nix flake check` runs them.

## NixOS

The module runs one systemd service per entry in `services.noodleos`:

```nix
{
  inputs.noodleos.url = "github:ailrk/noodleOS";

  outputs = { nixpkgs, noodleos, ... }: {
    nixosConfigurations.myhost = nixpkgs.lib.nixosSystem {
      system = "x86_64-linux";
      modules = [
        noodleos.nixosModules.x86_64-linux.default
        {
          services.noodleos.home = {
            enable      = true;
            port        = 8080;
            fs          = [ "/srv/files" ];
            theme       = "dark";
            readonly    = false;
            environment = "/run/secrets/noodleos.env";   # AWS keys, AWS_ENDPOINT_URL, passwords, tokens
            configFile  = ./noodleos.toml;               # optional

            # Storage that isn't a folder on this machine: each kind is a
            # plugin, enabled the same way, with its targets beside it.
            s3.enable      = true;
            s3.targets     = [ { bucket = "photos"; } ];
            webdav.enable  = true;
            webdav.targets = [ { url = "https://cloud.example.com/remote.php/dav/files/alice"; username = "alice"; passwordEnv = "DAV_PASS"; } ];
            sftp.enable    = true;
            sftp.targets   = [ { host = "files.example.com"; folder = "/srv/files"; } ];
            gdrive.enable  = true;
            gdrive.targets = [ { credentials = "/var/lib/noodleos/gdrive.json"; } ];
          };
        }
      ];
    };
  };
}
```

The server and the storage plugins are separate packages: `noodleos`, and `noodleos-s3`,
`noodleos-gcs`, `noodleos-webdav`, `noodleos-sftp`, `noodleos-smb`, `noodleos-nfs`, `noodleos-gdrive`, `noodleos-onenote` and `noodleos-dropbox` (`nix build .#noodleos-s3`, and
so on). The module's `<plugin>.enable` starts the plugin with the server, and
`<plugin>.targets` are its targets, with the same settings as in a config file (in Nix's
spelling: `passwordEnv`, `eventsQueue`, `cloudflareQueue`, `webhookTokenEnv`, …). A
plugin is given only the variables of `environment` it needs: those its targets name, and
for S3 the AWS ones; `<plugin>.env` adds to them. The SFTP package brings its own `ssh`.

Ways to sign in are under `auth`, each by the name its users are bound to:

```nix
services.noodleos.home = {
  auth.oidc.google  = { provider = "google"; clientId = "…"; redirectUri = "https://files.example.com/login/oidc/callback"; };
  auth.oidc.work    = { provider = "microsoft"; tenant = "contoso.onmicrosoft.com"; clientId = "…";
                        redirectUri = "https://files.example.com/login/oidc/callback"; clientSecretEnv = "WORK_SECRET"; };
  auth.ldap.company = { url = "ldaps://ldap.example.com"; userDn = "uid={},ou=people,dc=example,dc=com"; };
  auth.htpasswd.file = { file = "/etc/noodleos/htpasswd"; };
};
```

The options are the [auth plugins'](login.md#auth-plugins) own, in Nix's spelling (`userDn`,
`memberOf`, `bindDn`, `startTls`, `clientSecretEnv`, `unverifiedEmailOk`, …). Secrets
stay out of the Nix store: the client secret and a searching account's password are read
from `environment`, by the variable named. `authPlugins` declares any other auth plugin,
as `{ name; command; env; }`.

`extraConfigs` adds more TOML files, and `plugins` lists JavaScript plugin files.
`backendPlugins` declares any other [storage plugin](backend-plugins.md), whose targets go
in a config file.
