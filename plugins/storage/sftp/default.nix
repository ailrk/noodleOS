{ mkDerivation, aeson, base, bytestring, containers, directory
, filepath, hspec, lib, mime-types, noodleos-sidecar
, noodleos-sidecar-contract, process, QuickCheck, stm, text, time
, unix, vector
}:
mkDerivation {
  pname = "noodleos-sftp";
  version = "0.1.0.0";
  src = ./.;
  isLibrary = true;
  isExecutable = true;
  libraryHaskellDepends = [
    aeson base bytestring containers mime-types noodleos-sidecar
    process stm text time
  ];
  executableHaskellDepends = [ base noodleos-sidecar ];
  testHaskellDepends = [
    aeson base bytestring containers directory filepath hspec
    noodleos-sidecar noodleos-sidecar-contract QuickCheck stm text unix
    vector
  ];
  description = "SFTP for noodleOS, as a backend plugin";
  license = lib.licenses.agpl3Only;
  mainProgram = "noodleos-sftp";
}
