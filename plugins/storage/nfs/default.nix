{ mkDerivation, aeson, base, bytestring, containers, directory
, filepath, hspec, lib, mime-types, network, noodleos-sidecar
, noodleos-sidecar-contract, process, QuickCheck, stm, text, time
, unix
}:
mkDerivation {
  pname = "noodleos-nfs";
  version = "0.1.0.0";
  src = ./.;
  isLibrary = true;
  isExecutable = true;
  libraryHaskellDepends = [
    aeson base bytestring containers mime-types network
    noodleos-sidecar stm text time unix
  ];
  executableHaskellDepends = [ base noodleos-sidecar ];
  testHaskellDepends = [
    aeson base bytestring containers directory filepath hspec network
    noodleos-sidecar noodleos-sidecar-contract process QuickCheck stm
    text
  ];
  description = "NFS exports for noodleOS, as a backend plugin";
  license = lib.licenses.agpl3Only;
  mainProgram = "noodleos-nfs";
}
