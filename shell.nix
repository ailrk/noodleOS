{ pkgs, hspkgs }:
hspkgs.shellFor {
  withHoogle = true;
  packages = p: [ p.noodleos p.noodleos-sidecar p.noodleos-oauth p.noodleos-gdrive p.noodleos-gcs p.noodleos-smb p.noodleos-onenote p.noodleos-sftp p.noodleos-webdav p.noodleos-s3 p.noodleos-store ];
  buildInputs = [
    hspkgs.cabal-install
    hspkgs.haskell-language-server
    hspkgs.hlint
    hspkgs.cabal2nix
    hspkgs.eventlog2html
    hspkgs.graphmod
    pkgs.ghcid
    pkgs.ghciwatch
    pkgs.bashInteractive
    pkgs.upx
    pkgs.xdot
    pkgs.nodePackages.typescript

    # for tests
    pkgs.tree
    pkgs.samba      # the SMB plugin's, which run smbd
  ];

  shellHook = ''
    export LD_LIBRARY_PATH="${pkgs.bzip2}/lib:$LD_LIBRARY_PATH"
  '';
}
