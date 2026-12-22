{-# LANGUAGE LambdaCase #-}
{-# LANGUAGE NumericUnderscores #-}
-- | What mustn't get slower by much, kept as a test: each cost is held to a
-- few times another cost measured in the same run, never to seconds, so it
-- says the same on a laptop and on a busy build machine.
--
-- These catch a change of kind, not a few percent: something that grew with
-- the square of what it's given, a lookup that started walking everything, a
-- copy made per byte. The bounds are a few times what's measured today (the
-- numbers beside each); a failure names the two costs and their ratio.
--
-- Run alone, with the numbers: cabal test noodleos_test_perf --test-show-details=direct
module Main (main) where

import NoodleOS.Prelude
import Data.ByteString qualified as BS
import Data.ClientPath (AbsPath(..), Root(..))
import Data.File (File(..), FileType)
import Gen
import Lucid (renderBS)
import NoodleOS.FileIndex qualified as FileIndex
import NoodleOS.Location qualified as Location
import NoodleOS.Target.File (Target(..))
import NoodleOS.SharedLink
import NoodleOS.Sidecar.Protocol (Frame(..), dataPieces, decodeFrame, encodeFrame)
import NoodleOS.Sort (SortFileBy(..), sortFiles)
import NoodleOS.Store (Store(..), CollectionName(..))
import NoodleOS.Store.SQLite qualified as Store.SQLite
import NoodleOS.Target.Types (AnyTarget(..), TargetId(..))
import NoodleOS.Template (runTemplate)
import NoodleOS.Template.Desktop (table)
import Data.UUID qualified as UUID
import Test.Tasty.Bench


-- | A cost, held to at most `times` another's (named as it's written below).
atMost :: Double -> String -> Benchmark -> Benchmark
atMost times other = bcompareWithin 0 times ("$NF == \"" <> other <> "\"")


main :: IO ()
main = do
  let files n = mkFiles n
  fewLinks  <- linksOf 10
  manyLinks <- linksOf 2000
  small <- indexOf 1_000
  large <- indexOf 20_000
  let megabytes = BS.replicate (16 * 1024 * 1024) 7
      framed    = mconcat [ encodeFrame (DataFrame 1 piece) | piece <- dataPieces megabytes ]

  defaultMain
    [ bgroup "a folder's files, sorted"
        [ bench "sort 1000" (nf (sortFiles ByNameUp) (files 1_000))
        -- n log n: about 16 times.
        , atMost 50 "sort 1000" (bench "sort 10000" (nf (sortFiles ByNameUp) (files 10_000)))
        ]

    , bgroup "a folder's files, as the page's table"
        [ bench "table of 100" (nf (renderBS . runTemplate benchCtx . table) (files 100))
        -- A row each: about 10 times.
        , atMost 30 "table of 100" (bench "table of 1000" (nf (renderBS . runTemplate benchCtx . table) (files 1_000)))
        ]

    , bgroup "a share link, looked up"
        [ bench "among 10 links" (nfIO (uncurry lookupSharedLink fewLinks))
        -- By its hash: hardly dearer for there being more (about twice).
        , atMost 6 "among 10 links" (bench "among 2000 links" (nfIO (uncurry lookupSharedLink manyLinks)))
        ]

    , bgroup "a file's name, searched for"
        [ bench "in 1000 files" (nfIO (length <$> FileIndex.search (fst small) [snd small] ["file_77"] 50))
        -- Every name is read (a word may be anywhere in one): about 20 times for 20 times the names, never their square.
        , atMost 60 "in 1000 files" (bench "in 20000 files" (nfIO (length <$> FileIndex.search (fst large) [snd large] ["file_77"] 50)))
        ]

    , bgroup "a file's bytes, on their way to or from a plugin"
        [ bench "copying 16 MiB" (nf BS.copy megabytes)
        -- Framing is headers and a few copies, whatever the size: about 7 times one copy.
        , atMost 25 "copying 16 MiB" (bench "framing 16 MiB" (nf (BS.length . mconcat . map (encodeFrame . DataFrame 1) . dataPieces) megabytes))
        -- Taking frames apart copies nothing: each piece is a slice of what came.
        , atMost 2 "copying 16 MiB" (bench "unframing 16 MiB" (nf unframed framed))
        ]
    ]


-- | How many bytes of files a run of frames carries.
unframed :: ByteString -> Int
unframed = go 0
  where
    go n buf = case decodeFrame buf of
      Right (Just (DataFrame _ bytes, rest)) -> go (n + BS.length bytes) rest
      _                                      -> n


-- | A pool of this many share links, and the hash of one of them.
linksOf :: Int -> IO (SharedLinkHash, SharedLinkPool)
linksOf n = do
  store <- Store.SQLite.open ":memory:"
  pool  <- newShareLinkPool (\_ -> pure ()) (store.collection SharedLinks)
  links <- for [1 .. n] \k -> do
    link <- createSharedLink (mkFileInfo k) target Indefinite False Nothing
    link <$ addSharedLink link pool
  pure ((last links).hash, pool)


-- | An index of this many files, a hundred to a folder, and the target they're in.
indexOf :: Int -> IO (FileIndex.FileIndex, TargetId)
indexOf n = do
  idx <- FileIndex.open ":memory:"
  for_ (chunks 100 [1 .. n]) \is -> do
    let dir = "/bench/folder_" <> show (headOr 0 is)
        named k = (mkFileInfo k :: File FileType) { path = AbsPath (dir <> "/file_" <> show k <> ".txt") }
    for_ (Location.inside folder (AbsPath dir)) \at -> FileIndex.replaceFolder idx at Nothing (map named is)
  pure (idx, target)
  where
    folder = AnyTarget FileBackend { targetId = target, targetName = Nothing, root = Root (AbsPath "/bench") }
    chunks k xs = if null xs then [] else take k xs : chunks k (drop k xs)
    headOr d = \case { x : _ -> x; [] -> d }


target :: TargetId
target = TargetId UUID.nil
