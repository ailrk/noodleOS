{ mkDerivation, aeson, base, base64-bytestring, bytestring
, crypton-connection, crypton-x509-store, crypton-x509-system
, cryptonite, data-default-class, directory, filepath, hspec, lib
, memory, network, noodleos-sidecar, process, text, tls
}:
mkDerivation {
  pname = "noodleos-auth";
  version = "0.1.0.0";
  src = ./.;
  isLibrary = true;
  isExecutable = true;
  libraryHaskellDepends = [
    aeson base base64-bytestring bytestring crypton-connection
    crypton-x509-store crypton-x509-system cryptonite
    data-default-class memory noodleos-sidecar text tls
  ];
  executableHaskellDepends = [ base text ];
  testHaskellDepends = [
    aeson base bytestring directory filepath hspec network
    noodleos-sidecar process text
  ];
  description = "Auth plugins for noodleOS: passwords checked against LDAP, or an htpasswd file";
  license = "unknown";
}
