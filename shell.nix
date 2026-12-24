{ pkgs, hspkgs }:
hspkgs.shellFor {
  withHoogle = true;
  doBenchmark = true;   # the benchmarks' packages too: `cabal bench` works here
  packages = p: [ p.noodleos p.noodleos-sidecar p.noodleos-sidecar-contract p.noodleos-oauth p.noodleos-gdrive p.noodleos-gcs p.noodleos-auth-ldap p.noodleos-auth-htpasswd p.noodleos-auth-oidc p.noodleos-dropbox p.noodleos-nfs p.noodleos-smb p.noodleos-onenote p.noodleos-sftp p.noodleos-webdav p.noodleos-s3 p.noodleos-plugin-store ];
  buildInputs = [
    hspkgs.cabal-install
    hspkgs.haskell-language-server
    hspkgs.hlint
    hspkgs.cabal2nix
    hspkgs.doctest          # the examples in comments, run (just doctest)
    hspkgs.eventlog2html
    hspkgs.graphmod
    pkgs.ghcid
    pkgs.ghciwatch
    pkgs.bashInteractive
    pkgs.upx
    pkgs.xdot
    pkgs.nodePackages.typescript
    pkgs.nodejs             # the frontend's tests
    pkgs.just               # the recipes (justfile): CI runs them from this shell, which must bring what they need

    # for tests
    pkgs.tree
    pkgs.python3    # the example plugins, and what stands in for the server in the sync client's tests
    pkgs.curl       # the sync client's tests
    pkgs.samba      # the SMB plugin's, which run smbd
    pkgs.unfs3      # the NFS plugin's, which run unfsd
    pkgs.openldap   # the auth plugins', which run slapd
    pkgs.openssl
  ];

  shellHook = ''
    export LD_LIBRARY_PATH="${pkgs.bzip2}/lib:$LD_LIBRARY_PATH"
  '';
}
