{ mkDerivation, aeson, base, base64-bytestring, bytestring
, containers, cryptonite, http-client, http-types, jwt, lib, memory
, noodleos-sidecar, text, time
}:
mkDerivation {
  pname = "noodleos-oauth";
  version = "0.1.0.0";
  src = ./.;
  libraryHaskellDepends = [
    aeson base base64-bytestring bytestring containers cryptonite
    http-client http-types jwt memory noodleos-sidecar text time
  ];
  description = "Signing in to services and calling their APIs, for noodleOS backend plugins";
  license = lib.licenses.agpl3Only;
}
