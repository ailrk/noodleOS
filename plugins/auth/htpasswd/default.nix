{ mkDerivation, base, base64-bytestring, bytestring, cryptonite
, directory, filepath, hspec, lib, memory, noodleos-sidecar, text
}:
mkDerivation {
  pname = "noodleos-auth-htpasswd";
  version = "0.1.0.0";
  src = ./.;
  isLibrary = true;
  isExecutable = true;
  libraryHaskellDepends = [
    base base64-bytestring bytestring cryptonite memory text
  ];
  executableHaskellDepends = [ base noodleos-sidecar ];
  testHaskellDepends = [ base directory filepath hspec ];
  description = "An auth plugin for noodleOS: passwords checked against an htpasswd file";
  license = lib.licenses.agpl3Only;
  mainProgram = "noodleos-auth-htpasswd";
}
