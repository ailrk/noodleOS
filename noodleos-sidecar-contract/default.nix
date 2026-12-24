{ mkDerivation, aeson, base, bytestring, containers, lib
, noodleos-sidecar, QuickCheck, text
}:
mkDerivation {
  pname = "noodleos-sidecar-contract";
  version = "0.1.0.0";
  src = ./.;
  libraryHaskellDepends = [
    aeson base bytestring containers noodleos-sidecar QuickCheck text
  ];
  description = "What every noodleOS storage must do, as a property its tests run";
  license = lib.licenses.agpl3Only;
}
