{ mkDerivation, aeson, base, bytestring, cryptohash-sha256, directory
, file-embed, filepath, hspec, http-types, lib, mime-types, text
, wai, wai-extra, warp
}:
mkDerivation {
  pname = "noodleos-plugin-store";
  version = "0.1.0.0";
  src = ./.;
  isLibrary = true;
  isExecutable = true;
  libraryHaskellDepends = [
    aeson base bytestring cryptohash-sha256 directory file-embed
    filepath http-types mime-types text wai
  ];
  executableHaskellDepends = [ base text warp ];
  testHaskellDepends = [
    aeson base bytestring directory filepath hspec http-types text wai
    wai-extra
  ];
  description = "A plugin store for noodleOS: a folder of plugins, served";
  license = lib.licenses.agpl3Only;
  mainProgram = "noodleos-plugin-store";
}
