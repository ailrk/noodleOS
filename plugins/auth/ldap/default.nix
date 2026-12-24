{ mkDerivation, base, bytestring, crypton-connection
, crypton-x509-store, crypton-x509-system, data-default-class
, directory, filepath, hspec, lib, network, noodleos-sidecar
, process, text, tls
}:
mkDerivation {
  pname = "noodleos-auth-ldap";
  version = "0.1.0.0";
  src = ./.;
  isLibrary = true;
  isExecutable = true;
  libraryHaskellDepends = [
    base bytestring crypton-connection crypton-x509-store
    crypton-x509-system data-default-class text tls
  ];
  executableHaskellDepends = [ base noodleos-sidecar text ];
  testHaskellDepends = [
    base directory filepath hspec network process
  ];
  description = "An auth plugin for noodleOS: passwords checked against an LDAP directory";
  license = lib.licenses.agpl3Only;
  mainProgram = "noodleos-auth-ldap";
}
