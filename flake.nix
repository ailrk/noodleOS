{
  description = "noodleos";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/48652e9d5aea46e555b3df87354280d4f29cd3a3";
    flake-utils.url = "github:numtide/flake-utils";
  };

  outputs = { self, flake-utils, ... }@inputs:
    let
      # noodleOS's own Haskell packages.
      ours = [
        "noodleos" "noodleos-sidecar" "noodleos-sidecar-contract" "noodleos-oauth" "noodleos-plugin-store"
        "noodleos-s3" "noodleos-gcs" "noodleos-webdav" "noodleos-sftp" "noodleos-smb" "noodleos-nfs"
        "noodleos-gdrive" "noodleos-onenote" "noodleos-dropbox"
        "noodleos-auth-ldap" "noodleos-auth-htpasswd" "noodleos-auth-oidc"
      ];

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
              noodleos-oauth = hfinal.callPackage ./noodleos-oauth/default.nix {};

              # Optional: Google Drive as a backend plugin, a program of its own.
              # noodleOS never links it; build it only to serve Drive.
              noodleos-gdrive = final.haskell.lib.compose.addTestToolDepends [ final.openssl ]
                (hfinal.callPackage ./plugins/storage/gdrive/default.nix {});

              # SFTP as a backend plugin. Its tests run OpenSSH's sftp-server; the
              # package below brings the `ssh` it runs.
              noodleos-sftp = (hfinal.callPackage ./plugins/storage/sftp/default.nix {}).overrideAttrs (old: {
                preCheck = (old.preCheck or "") + "export NOODLEOS_SFTP_SERVER=${final.openssh}/libexec/sftp-server\n";
              });

              # WebDAV as a backend plugin.
              noodleos-webdav = hfinal.callPackage ./plugins/storage/webdav/default.nix {};

              # The plugin store: a folder of plugins, served (a program of its own).
              noodleos-plugin-store = hfinal.callPackage ./noodleos-plugin-store/default.nix {};

              # S3 buckets as a backend plugin.
              noodleos-s3 = hfinal.callPackage ./plugins/storage/s3/default.nix {};

              # Google Cloud Storage buckets as a backend plugin.
              noodleos-gcs = hfinal.callPackage ./plugins/storage/gcs/default.nix {};

              # OneNote notebooks as a backend plugin.
              noodleos-onenote = hfinal.callPackage ./plugins/storage/onenote/default.nix {};

              # SMB shares as a backend plugin. Its tests run Samba's smbd.
              noodleos-smb = final.haskell.lib.compose.addTestToolDepends [ final.samba final.procps ]
                (hfinal.callPackage ./plugins/storage/smb/default.nix {});

              # NFS exports as a backend plugin. Its tests run unfs3's unfsd.
              noodleos-nfs = final.haskell.lib.compose.addTestToolDepends [ final.unfs3 ]
                (hfinal.callPackage ./plugins/storage/nfs/default.nix {});

              # Dropbox as a backend plugin.
              noodleos-dropbox = hfinal.callPackage ./plugins/storage/dropbox/default.nix {};

              # Auth plugins, a package each. LDAP's tests run OpenLDAP's slapd, with a
              # certificate openssl makes.
              noodleos-auth-ldap = final.haskell.lib.compose.addTestToolDepends [ final.openldap final.openssl ]
                (hfinal.callPackage ./plugins/auth/ldap/default.nix {});
              noodleos-auth-htpasswd = hfinal.callPackage ./plugins/auth/htpasswd/default.nix {};
              noodleos-auth-oidc = hfinal.callPackage ./plugins/auth/oidc/default.nix {};

              # The backend plugin tests run the example plugin, in Python.
              noodleos = (final.haskell.lib.compose.addTestToolDepends [ final.python3 ]
                (hfinal.callPackage ./noodleos/default.nix {})).overrideAttrs (old: {
                # The whole repository, built from noodleos/: the tests reach the
                # example plugin (../examples) and the JS fixtures (../js).
                src = builtins.path { path = ./.; name = "noodleos-src"; };
                sourceRoot = "noodleos-src/noodleos";

                nativeBuildInputs = (old.nativeBuildInputs or []) ++ [ final.upx ]
                  ++ final.lib.optional final.stdenv.isLinux final.patchelf;

                GIT_REV = if (self ? rev) then self.rev else (self.dirtyRev or "dirty-local");

                # Run upx after install. Packed, the program no longer shows what
                # it runs with (its loader, the libraries it's linked to), and Nix
                # finds what a package needs by looking for those paths in it: so
                # they're written down beside it first. Without that the package
                # needs nothing, as far as Nix knows, and the program doesn't
                # start where only what it needs was brought (a container, a
                # machine after a garbage collection).
                postInstall = ''
                  ${final.lib.optionalString final.stdenv.isLinux ''
                    # (Not under nix-support: what makes the program-only package clears that away.)
                    mkdir -p $out/share/noodleos
                    patchelf --shrink-rpath $out/bin/noodleos
                    { patchelf --print-interpreter $out/bin/noodleos
                      patchelf --print-rpath $out/bin/noodleos | tr ':' '\n'
                    } > $out/share/noodleos/runs-with
                  ''}
                  echo "Running UPX on: $out/bin/noodleos"
                  upx --best --lzma $out/bin/noodleos || true
                '';
              });
            };
        };

        # The packages above, without their tests: what's installed from. Whoever
        # installs noodleOS builds it; they shouldn't have to run Samba and an LDAP
        # server to do so, nor have a slow machine fail a test and with it the
        # install. The tests are `checks` (below), which CI builds.
        noodleosPrograms = final.haskellPackages.extend (hfinal: hprev:
          final.lib.genAttrs ours (name: final.haskell.lib.compose.dontCheck hprev.${name}));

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
          }) (justStaticExecutables final.noodleosPrograms.noodleos);

        noodleos-gdrive =
          final.haskell.lib.compose.justStaticExecutables final.noodleosPrograms.noodleos-gdrive;

        # It runs `ssh` for each target: the package brings one, ahead of
        # whatever is on the PATH it's started with.
        noodleos-sftp =
          let program = final.haskell.lib.compose.justStaticExecutables final.noodleosPrograms.noodleos-sftp;
          in final.runCommand "noodleos-sftp-${program.version}"
               { nativeBuildInputs = [ final.makeWrapper ]; meta.mainProgram = "noodleos-sftp"; }
               ''
                 mkdir -p $out/bin
                 makeWrapper ${program}/bin/noodleos-sftp $out/bin/noodleos-sftp --prefix PATH : ${final.openssh}/bin
               '';

        noodleos-webdav =
          final.haskell.lib.compose.justStaticExecutables final.noodleosPrograms.noodleos-webdav;

        noodleos-s3 =
          final.haskell.lib.compose.justStaticExecutables final.noodleosPrograms.noodleos-s3;

        noodleos-gcs =
          final.haskell.lib.compose.justStaticExecutables final.noodleosPrograms.noodleos-gcs;

        noodleos-onenote =
          final.haskell.lib.compose.justStaticExecutables final.noodleosPrograms.noodleos-onenote;

        noodleos-smb =
          final.haskell.lib.compose.justStaticExecutables final.noodleosPrograms.noodleos-smb;

        noodleos-nfs =
          final.haskell.lib.compose.justStaticExecutables final.noodleosPrograms.noodleos-nfs;

        noodleos-dropbox =
          final.haskell.lib.compose.justStaticExecutables final.noodleosPrograms.noodleos-dropbox;

        noodleos-auth-ldap =
          final.haskell.lib.compose.justStaticExecutables final.noodleosPrograms.noodleos-auth-ldap;

        noodleos-auth-htpasswd =
          final.haskell.lib.compose.justStaticExecutables final.noodleosPrograms.noodleos-auth-htpasswd;

        noodleos-auth-oidc =
          final.haskell.lib.compose.justStaticExecutables final.noodleosPrograms.noodleos-auth-oidc;

        noodleos-plugin-store =
          final.haskell.lib.compose.justStaticExecutables final.noodleosPrograms.noodleos-plugin-store;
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
            # For the UI tests alone (ui-test/): a browser to drive, and what runs them.
            # (Apart from the shell above: a browser is a lot to fetch for whoever doesn't run these.)
            ui-test = pkgs.mkShell { packages = [ pkgs.chromium pkgs.nodejs pkgs.just pkgs.python3 pkgs.zbar ]; };
          };

          # Each package built with its tests run. `nix flake check` builds them all; CI, a few at a time.
          checks = pkgs.lib.genAttrs ours (name: hspkgs.${name});

          packages = rec {
            # What's put on the releases page: every program, to unpack and run on a Linux without Nix.
            release = pkgs.callPackage ./nix/release.nix {
              version = pkgs.noodleos.version;
              programs = [
                # (Not packed small, as the Nix package is: a packed program can't be started through a loader.)
                (pkgs.haskell.lib.compose.justStaticExecutables (pkgs.noodleosPrograms.noodleos.overrideAttrs (_: { postInstall = ""; })))
                (pkgs.haskell.lib.compose.justStaticExecutables pkgs.noodleosPrograms.noodleos-sftp)
                noodleos-s3 noodleos-gcs noodleos-webdav noodleos-smb noodleos-nfs noodleos-gdrive noodleos-onenote noodleos-dropbox
                noodleos-auth-ldap noodleos-auth-htpasswd noodleos-auth-oidc
              ];
            };

            default = noodleos;
            noodleos = pkgs.noodleos;
            noodleos-gdrive = pkgs.noodleos-gdrive;
            noodleos-sftp = pkgs.noodleos-sftp;
            noodleos-webdav = pkgs.noodleos-webdav;
            noodleos-plugin-store = pkgs.noodleos-plugin-store;
            noodleos-s3 = pkgs.noodleos-s3;
            noodleos-gcs = pkgs.noodleos-gcs;
            noodleos-auth-ldap = pkgs.noodleos-auth-ldap;
            noodleos-auth-htpasswd = pkgs.noodleos-auth-htpasswd;
            noodleos-auth-oidc = pkgs.noodleos-auth-oidc;
            noodleos-dropbox = pkgs.noodleos-dropbox;
            noodleos-nfs = pkgs.noodleos-nfs;
            noodleos-smb = pkgs.noodleos-smb;
            noodleos-onenote = pkgs.noodleos-onenote;
          };
        };
    in
    { inherit overlay; } // flake-utils.lib.eachDefaultSystem perSystem;
}
