{ mkDerivation, aeson, base, bytestring, containers, hspec, lib
, process, stm, text, time
}:
mkDerivation {
  pname = "noodleos-sidecar";
  version = "0.1.0.0";
  src = ./.;
  libraryHaskellDepends = [
    aeson base bytestring containers stm text time
  ];
  testHaskellDepends = [
    aeson base bytestring hspec process stm text
  ];
  description = "The noodleOS backend plugin protocol, and a runtime for plugins written in Haskell";
  license = lib.licenses.agpl3Only;
}
