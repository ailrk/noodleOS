{
  description = "noodleos";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/48652e9d5aea46e555b3df87354280d4f29cd3a3";
    flake-utils.url = "github:numtide/flake-utils";
  };

  outputs = { self, flake-utils, ... }@inputs:
    let
      overlay = final: prev: {
        haskell = prev.haskell // {
          packageOverrides = hfinal: hprev:
            prev.haskell.packageOverrides hfinal hprev // {
              # The backend plugin protocol: noodleOS's side and plugins' share it.
              noodleos-sidecar = hfinal.callPackage ./noodleos-sidecar/default.nix {};
              # What every storage must do, as a property: the plugins' tests run it.
              noodleos-sidecar-contract = hfinal.callPackage ./noodleos-sidecar-contract/default.nix {};

              # Signing in to services and calling their APIs: what the plugins
              # for Google's, Microsoft's and Dropbox's storage share.
              noodleos-oauth = hfinal.callPackage ./plugins/oauth/default.nix {};

              # Optional: Google Drive as a backend plugin, a program of its own.
              # noodleOS never links it; build it only to serve Drive.
              noodleos-gdrive = final.haskell.lib.compose.addTestToolDepends [ final.openssl ]
                (hfinal.callPackage ./plugins/gdrive/default.nix {});

              # SFTP as a backend plugin. Its tests run OpenSSH's sftp-server; the
              # package below brings the `ssh` it runs.
              noodleos-sftp = (hfinal.callPackage ./plugins/sftp/default.nix {}).overrideAttrs (old: {
                preCheck = (old.preCheck or "") + "export NOODLEOS_SFTP_SERVER=${final.openssh}/libexec/sftp-server\n";
              });

              # WebDAV as a backend plugin.
              noodleos-webdav = hfinal.callPackage ./plugins/webdav/default.nix {};

              # The plugin store: a folder of plugins, served (a program of its own).
              noodleos-store = hfinal.callPackage ./store/default.nix {};

              # S3 buckets as a backend plugin.
              noodleos-s3 = hfinal.callPackage ./plugins/s3/default.nix {};

              # Google Cloud Storage buckets as a backend plugin.
              noodleos-gcs = hfinal.callPackage ./plugins/gcs/default.nix {};

              # OneNote notebooks as a backend plugin.
              noodleos-onenote = hfinal.callPackage ./plugins/onenote/default.nix {};

              # SMB shares as a backend plugin. Its tests run Samba's smbd.
              noodleos-smb = final.haskell.lib.compose.addTestToolDepends [ final.samba final.procps ]
                (hfinal.callPackage ./plugins/smb/default.nix {});

              # NFS exports as a backend plugin. Its tests run unfs3's unfsd.
              noodleos-nfs = final.haskell.lib.compose.addTestToolDepends [ final.unfs3 ]
                (hfinal.callPackage ./plugins/nfs/default.nix {});

              # Dropbox as a backend plugin.
              noodleos-dropbox = hfinal.callPackage ./plugins/dropbox/default.nix {};

              # Auth plugins: passwords checked against LDAP, or an htpasswd file. The
              # tests run OpenLDAP's slapd, with a certificate openssl makes.
              noodleos-auth = final.haskell.lib.compose.addTestToolDepends [ final.openldap final.openssl ]
                (hfinal.callPackage ./plugins/auth/default.nix {});

              # The backend plugin tests run the example plugin, in Python.
              noodleos = (final.haskell.lib.compose.addTestToolDepends [ final.python3 ]
                (hfinal.callPackage ./noodleos/default.nix {})).overrideAttrs (old: {
                # The whole repository, built from noodleos/: the tests reach the
                # example plugin (../examples) and the JS fixtures (../js).
                src = builtins.path { path = ./.; name = "noodleos-src"; };
                sourceRoot = "noodleos-src/noodleos";

                nativeBuildInputs = (old.nativeBuildInputs or []) ++ [ final.upx ];

                GIT_REV = if (self ? rev) then self.rev else (self.dirtyRev or "dirty-local");

                # Run upx after install
                postInstall = ''
                  echo "Running UPX on: $out/bin/noodleos"
                  upx --best --lzma $out/bin/noodleos || true
                '';
              });
            };
        };

        noodleos =
          with final.haskell.lib.compose;
          overrideCabal (drv: {
            disallowGhcReference = false;
            enableSeparateDataOutput = false;
            configureFlags = drv.configureFlags or [] ++ [
              "--ghc-options=-optc-O2"
              "--ghc-options=-O2"
              "--ghc-options=-optl=-s"  # Strip via linker
              "--ghc-options=-split-sections"
              "--ghc-options=-fomit-interface-pragmas"
            ];
          }) (justStaticExecutables final.haskellPackages.noodleos);

        noodleos-gdrive =
          final.haskell.lib.compose.justStaticExecutables final.haskellPackages.noodleos-gdrive;

        # It runs `ssh` for each target: the package brings one, ahead of
        # whatever is on the PATH it's started with.
        noodleos-sftp =
          let program = final.haskell.lib.compose.justStaticExecutables final.haskellPackages.noodleos-sftp;
          in final.runCommand "noodleos-sftp-${program.version}"
               { nativeBuildInputs = [ final.makeWrapper ]; meta.mainProgram = "noodleos-sftp"; }
               ''
                 mkdir -p $out/bin
                 makeWrapper ${program}/bin/noodleos-sftp $out/bin/noodleos-sftp --prefix PATH : ${final.openssh}/bin
               '';

        noodleos-webdav =
          final.haskell.lib.compose.justStaticExecutables final.haskellPackages.noodleos-webdav;

        noodleos-s3 =
          final.haskell.lib.compose.justStaticExecutables final.haskellPackages.noodleos-s3;

        noodleos-gcs =
          final.haskell.lib.compose.justStaticExecutables final.haskellPackages.noodleos-gcs;

        noodleos-onenote =
          final.haskell.lib.compose.justStaticExecutables final.haskellPackages.noodleos-onenote;

        noodleos-smb =
          final.haskell.lib.compose.justStaticExecutables final.haskellPackages.noodleos-smb;

        noodleos-nfs =
          final.haskell.lib.compose.justStaticExecutables final.haskellPackages.noodleos-nfs;

        noodleos-dropbox =
          final.haskell.lib.compose.justStaticExecutables final.haskellPackages.noodleos-dropbox;

        noodleos-auth =
          final.haskell.lib.compose.justStaticExecutables final.haskellPackages.noodleos-auth;

        noodleos-store =
          final.haskell.lib.compose.justStaticExecutables final.haskellPackages.noodleos-store;
        };

      perSystem = system:
        let
          pkgs = import inputs.nixpkgs {
            inherit system;
            overlays = [ overlay ];
            config = {
              stripDebugInfo = true; # strip all debug infos
              allowBroken = true;
            };
          };
          hspkgs = pkgs.haskellPackages;
        in
        {
          nixosModules = rec {
            noodleos = import ./nix/modules self;
            default = noodleos;
          };

          devShells = rec {
            default = noodleos-shell;
            noodleos-shell = pkgs.callPackage ./shell.nix { hspkgs = hspkgs; };
          };

          packages = rec {
            default = noodleos;
            noodleos = pkgs.noodleos;
            noodleos-gdrive = pkgs.noodleos-gdrive;
            noodleos-sftp = pkgs.noodleos-sftp;
            noodleos-webdav = pkgs.noodleos-webdav;
            noodleos-store = pkgs.noodleos-store;
            noodleos-s3 = pkgs.noodleos-s3;
            noodleos-gcs = pkgs.noodleos-gcs;
            noodleos-auth = pkgs.noodleos-auth;
            noodleos-dropbox = pkgs.noodleos-dropbox;
            noodleos-nfs = pkgs.noodleos-nfs;
            noodleos-smb = pkgs.noodleos-smb;
            noodleos-onenote = pkgs.noodleos-onenote;
          };
        };
    in
    { inherit overlay; } // flake-utils.lib.eachDefaultSystem perSystem;
}
