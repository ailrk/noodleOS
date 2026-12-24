{ mkDerivation, aeson, async, base, bytestring, containers
, directory, filepath, hspec, http-client, http-client-tls
, http-types, lib, mime-types, noodleos-oauth, noodleos-sidecar
, noodleos-sidecar-contract, QuickCheck, stm, text, time, wai, warp
}:
mkDerivation {
  pname = "noodleos-gcs";
  version = "0.1.0.0";
  src = ./.;
  isLibrary = true;
  isExecutable = true;
  libraryHaskellDepends = [
    aeson async base bytestring containers http-client http-types
    mime-types noodleos-oauth noodleos-sidecar stm text time
  ];
  executableHaskellDepends = [
    base http-client-tls noodleos-sidecar
  ];
  testHaskellDepends = [
    aeson base bytestring containers directory filepath hspec
    http-client http-types noodleos-sidecar noodleos-sidecar-contract
    QuickCheck stm text wai warp
  ];
  description = "Google Cloud Storage buckets for noodleOS, as a backend plugin";
  license = lib.licenses.agpl3Only;
  mainProgram = "noodleos-gcs";
}
