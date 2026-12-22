{-# OPTIONS_GHC -Wno-unrecognised-pragmas #-}
module Main where

import Test.Api.File qualified
import Test.Api.Login qualified
import Test.AuthPlugin qualified
import Test.Api.Setup qualified
import Test.Api.Workspace qualified
import Test.Api.Sync qualified
import Test.Invariants qualified
import Test.Api.Settings qualified
import Test.Api.Storage qualified
import Test.Cache qualified
import Test.Hspec.Runner
import Test.Middleware qualified
import Test.Oidc qualified
import Test.RateLimit qualified
import Test.SharedLink qualified
import Test.SharedLinkServed qualified
import Test.Contract qualified
import Test.Golden qualified
import Test.Sidecar qualified
import Test.State qualified
import Test.Stored qualified
import Test.Zip qualified
import Test.FileIndex qualified
import Test.Follow qualified
import Test.Access qualified


main :: IO ()
main = hspecWith
  (defaultConfig
    { configPrettyPrint = True
    , configPrintCpuTime = True
    }
  ) do
    Test.Api.File.spec
    Test.Api.Login.spec
    Test.AuthPlugin.spec
    Test.Api.Setup.spec
    Test.Api.Workspace.spec
    Test.Api.Sync.spec
    Test.Invariants.spec
    Test.Api.Settings.spec
    Test.Api.Storage.spec
    Test.Middleware.spec
    Test.Oidc.spec
    Test.Cache.spec
    Test.SharedLink.spec
    Test.SharedLinkServed.spec
    Test.RateLimit.spec
    Test.Contract.spec
    Test.Golden.spec
    Test.Sidecar.spec
    Test.State.spec
    Test.Stored.spec
    Test.Zip.spec
    Test.FileIndex.spec
    Test.FileIndex.locations
    Test.FileIndex.thumbnails
    Test.Follow.spec
    Test.Access.spec
