# The NixOS module, evaluated with every kind of thing it can be told: a
# mistake in it (an option that isn't there, a package that isn't built, a
# config line that can't be written) fails here, not on someone's machine.
# Nothing is built: the answer is the command the service would run.
#
#   nix eval --impure --raw --expr 'import ./nix/modules/check.nix { flake = builtins.getFlake (toString ./.); }'
{ flake, system ? "x86_64-linux" }:
let
  machine = flake.inputs.nixpkgs.lib.nixosSystem {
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
          s3 = { enable = true; targets = [ { bucket = "photos"; } ]; };
          gcs = { enable = true; targets = [ { bucket = "backups"; credentials = "/etc/noodleos/gcs.json"; } ]; };
          gdrive = { enable = true; targets = [ { credentials = "/etc/noodleos/gdrive.json"; } ]; };
          webdav = { enable = true; targets = [ { url = "https://dav.example.com/files"; username = "ann"; } ]; };
          sftp = { enable = true; targets = [ { host = "files.example.com"; } ]; };
          smb = { enable = true; targets = [ { host = "nas"; share = "media"; } ]; };
          nfs = { enable = true; targets = [ { host = "nas"; export = "/srv"; } ]; };
          authPlugins = [
            { name = "company"; command = [ "${flake.packages.${system}.noodleos-auth-ldap}/bin/noodleos-auth-ldap" "ldaps://ldap.example.com" "--user-dn" "uid={},ou=people,dc=example,dc=com" ]; }
            { name = "google"; env = [ "NOODLEOS_OIDC_CLIENT_SECRET" ];
              command = [ "${flake.packages.${system}.noodleos-auth-oidc}/bin/noodleos-auth-oidc" "--google" "--client-id" "abc" "--redirect-uri" "https://files.example.com/login/oidc/callback" ]; }
          ];
        };
      }
    ];
  };
in machine.config.systemd.services."noodleos-main".serviceConfig.ExecStart
