{ mkDerivation, aeson, base, base64-bytestring, bytestring
, containers, cryptohash-sha256, cryptonite, hspec, http-client
, http-client-tls, http-types, jwt, lib, noodleos-oauth
, noodleos-sidecar, text, time, wai, warp
}:
mkDerivation {
  pname = "noodleos-auth-oidc";
  version = "0.1.0.0";
  src = ./.;
  isLibrary = true;
  isExecutable = true;
  libraryHaskellDepends = [
    aeson base base64-bytestring bytestring containers cryptonite
    http-client http-types jwt noodleos-oauth noodleos-sidecar text
    time
  ];
  executableHaskellDepends = [
    base http-client-tls noodleos-sidecar text
  ];
  testHaskellDepends = [
    aeson base base64-bytestring bytestring containers
    cryptohash-sha256 cryptonite hspec http-client http-types jwt
    noodleos-sidecar text time wai warp
  ];
  description = "An auth plugin for noodleOS: signing in through an OpenID Connect provider (Google, Microsoft, any other)";
  license = lib.licenses.agpl3Only;
  mainProgram = "noodleos-auth-oidc";
}
