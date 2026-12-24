{ mkDerivation, aeson, base, base64-bytestring, bytestring
, containers, directory, filepath, hspec, http-client
, http-client-tls, http-types, lib, mime-types, network
, noodleos-oauth, noodleos-sidecar, noodleos-sidecar-contract
, process, QuickCheck, stm, text, time, unix, wai, warp
}:
mkDerivation {
  pname = "noodleos-gdrive";
  version = "0.1.0.0";
  src = ./.;
  isLibrary = true;
  isExecutable = true;
  libraryHaskellDepends = [
    aeson base base64-bytestring bytestring containers http-client
    http-types mime-types network noodleos-oauth noodleos-sidecar stm
    text time unix
  ];
  executableHaskellDepends = [
    base http-client-tls noodleos-sidecar
  ];
  testHaskellDepends = [
    aeson base base64-bytestring bytestring containers directory
    filepath hspec http-client http-types noodleos-sidecar
    noodleos-sidecar-contract process QuickCheck stm text time wai warp
  ];
  description = "Google Drive for noodleOS, as a backend plugin";
  license = lib.licenses.agpl3Only;
  mainProgram = "noodleos-gdrive";
}
