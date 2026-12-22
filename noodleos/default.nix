{ mkDerivation, aeson, base, base64-bytestring, bcrypt, binary
, breakpoint, bytestring, case-insensitive, conduit, conduit-extra
, containers, cookie, cryptohash-sha256, cryptonite, deepseq
, directory, file-embed, filepath, fsnotify, hashable, hspec
, hspec-wai, http-api-data, http-client, http-client-tls
, http-types, JuicyPixels, jwt, lib, log-base, lucid, mime-types
, mtl, network-uri, noodleos-sidecar, noodleos-sidecar-contract
, optparse-applicative, process, psqueues, QuickCheck, random
, resourcet, scientific, servant, servant-client, servant-conduit
, servant-event-stream, servant-lucid, servant-multipart
, servant-server, split, sqlite-simple, stb, stm
, string-interpolate, suspend, tasty-bench, template-haskell, text
, time, timers, transformers, transformers-base, unix, unliftio
, uri-encode, uuid, vector, wai, wai-extra, warp, zlib
}:
mkDerivation {
  pname = "noodleos";
  version = "0.1.3.0";
  src = ./.;
  isLibrary = true;
  isExecutable = true;
  enableSeparateDataOutput = true;
  libraryHaskellDepends = [
    aeson base base64-bytestring bcrypt binary breakpoint bytestring
    case-insensitive conduit conduit-extra containers cookie
    cryptohash-sha256 cryptonite deepseq directory file-embed filepath
    fsnotify hashable http-api-data http-client http-client-tls
    http-types jwt log-base lucid mime-types mtl network-uri
    noodleos-sidecar optparse-applicative process psqueues random
    resourcet scientific servant servant-client servant-conduit
    servant-event-stream servant-lucid servant-multipart servant-server
    split sqlite-simple stm string-interpolate suspend template-haskell
    text time timers transformers transformers-base unix unliftio
    uri-encode uuid vector wai wai-extra warp zlib
  ];
  libraryPkgconfigDepends = [ stb ];
  executableHaskellDepends = [
    aeson base breakpoint bytestring text
  ];
  testHaskellDepends = [
    aeson base base64-bytestring breakpoint bytestring conduit
    containers cookie cryptohash-sha256 cryptonite deepseq directory
    filepath hspec hspec-wai http-api-data http-client-tls http-types
    JuicyPixels jwt log-base lucid network-uri noodleos-sidecar
    noodleos-sidecar-contract process QuickCheck servant-server
    sqlite-simple tasty-bench text time unliftio uri-encode uuid wai
    wai-extra warp
  ];
  benchmarkHaskellDepends = [
    aeson base breakpoint bytestring containers deepseq lucid
    tasty-bench text time unliftio uuid
  ];
  doHaddock = false;
  license = "unknown";
  mainProgram = "noodleos";
}
