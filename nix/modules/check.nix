# The NixOS module, tried with every kind of thing it can be told.
#
#   command   the command the service would run, with the packages as they
#             are: evaluating it finds an option that isn't there, a package
#             that isn't one. Nothing is built.
#   accepted  noodleOS itself reading the config the module writes
#             (`--check-config`): a setting written wrongly fails here, not
#             on someone's machine. Built with stand-ins for the plugins, so
#             only noodleOS is needed (the one CI has just built and tested).
#
#   nix eval  --impure --raw --expr '(import ./nix/modules/check.nix { flake = builtins.getFlake (toString ./.); }).command'
#   nix build --impure -L    --expr '(import ./nix/modules/check.nix { flake = builtins.getFlake (toString ./.); }).accepted'
{ flake, system ? "x86_64-linux" }:
let
  lib  = flake.inputs.nixpkgs.lib;
  pkgs = flake.inputs.nixpkgs.legacyPackages.${system};

  # `standIn`: null for the packages as they are; else what's put in place of every plugin's.
  machine = standIn:
    let package = lib.optionalAttrs (standIn != null) { package = standIn; };
    in lib.nixosSystem {
      inherit system;
      modules = [
        flake.nixosModules.${system}.default
        {
          boot.loader.grub.device = "nodev";
          fileSystems."/" = { device = "none"; fsType = "tmpfs"; };
          system.stateVersion = "24.11";

          services.noodleos.main = {
            enable = true;
            fs = [ "/srv/files" ];
            environment = "/etc/noodleos/env";
            s3 = package // { enable = true; targets = [ { bucket = "photos"; eventsQueue = "https://sqs.eu-west-1.amazonaws.com/1/q"; } ]; };
            gcs = package // { enable = true; targets = [ { bucket = "backups"; credentials = "/etc/noodleos/gcs.json"; } ]; };
            gdrive = package // { enable = true; targets = [ { credentials = "/etc/noodleos/gdrive.json"; trash = false; } ]; };
            onenote = package // { enable = true; targets = [ { clientId = "abc"; } ]; };
            dropbox = package // { enable = true; targets = [ { appKey = "abc"; } ]; };
            webdav = package // { enable = true; targets = [ { url = "https://dav.example.com/files"; username = "ann \"the\" admin"; } ]; };
            sftp = package // { enable = true; targets = [ { host = "files.example.com"; port = 2222; } ]; };
            smb = package // { enable = true; targets = [ { host = "nas"; share = "media"; username = "ann"; } ]; };
            nfs = package // { enable = true; targets = [ { host = "nas"; export = "/srv"; } ]; };
            auth.ldap.company = package // { url = "ldaps://ldap.example.com"; base = "dc=example,dc=com"; attribute = "sAMAccountName"; bindDn = "cn=noodleos,dc=example,dc=com"; };
            auth.htpasswd.file = package // { file = "/etc/noodleos/htpasswd"; };
            auth.oidc.google = package // { provider = "google"; clientId = "abc"; redirectUri = "https://files.example.com/login/oidc/callback"; };
            auth.oidc.work = package // { provider = "microsoft"; tenant = "contoso.onmicrosoft.com"; clientId = "abc"; redirectUri = "https://files.example.com/login/oidc/callback"; clientSecretEnv = "WORK_SECRET"; };
            authPlugins = [ { name = "other"; command = [ "/usr/local/bin/some-auth-plugin" "--flag" ]; } ];
          };
        }
      ];
    };

  commandOf = m: m.config.systemd.services."noodleos-main".serviceConfig.ExecStart;

in
{
  command = commandOf (machine null);

  # (The command is handed over whole: it's what brings the config file it names along.)
  accepted = pkgs.runCommand "noodleos-module-config-accepted" { command = commandOf (machine pkgs.emptyDirectory); } ''
    written=$(printf '%s' "$command" | sed -n "s/.*--config=\([^' ]*noodleos-backends[.]toml\).*/\1/p")
    test -n "$written"
    ${flake.checks.${system}.noodleos}/bin/noodleos --check-config --config "$written" | tee $out
  '';
}
