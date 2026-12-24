{ mkDerivation, aeson, base, bytestring, containers, cryptonite
, directory, filepath, hspec, lib, memory, mime-types, network
, noodleos-sidecar, noodleos-sidecar-contract, process, QuickCheck
, stm, text, time
}:
mkDerivation {
  pname = "noodleos-smb";
  version = "0.1.0.0";
  src = ./.;
  isLibrary = true;
  isExecutable = true;
  libraryHaskellDepends = [
    aeson base bytestring containers cryptonite memory mime-types
    network noodleos-sidecar stm text time
  ];
  executableHaskellDepends = [ base noodleos-sidecar ];
  testHaskellDepends = [
    aeson base bytestring containers directory filepath hspec network
    noodleos-sidecar noodleos-sidecar-contract process QuickCheck stm
    text
  ];
  description = "SMB shares for noodleOS, as a backend plugin";
  license = lib.licenses.agpl3Only;
  mainProgram = "noodleos-smb";
}
