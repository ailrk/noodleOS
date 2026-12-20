{-# LANGUAGE LambdaCase #-}
-- | The index of file names (NoodleOS.FileIndex): what a folder holds is
-- kept, searched by name, and gone when the folder no longer holds it.
module Test.FileIndex (spec, locations, thumbnails) where

import NoodleOS.Prelude
import Data.ClientPath (AbsPath(..))
import Data.File (File(..), FileInfo, FileType(..), defaultFileInfo)
import NoodleOS.FileIndex (Entry(..))
import NoodleOS.FileIndex qualified as FileIndex
import NoodleOS.Location (Location)
import NoodleOS.Location qualified as Location
import Data.List (nub, sort)
import System.Process (callProcess)
import Data.Maybe (fromJust)
import NoodleOS.Env (Env(..))
import NoodleOS.Freshness qualified as Freshness
import NoodleOS.Monad (runNoodleOS)
import NoodleOS.Target.Types qualified as Target
import System.Directory (createDirectoryIfMissing, getTemporaryDirectory, removePathForcibly)
import NoodleOS.Storage.Changes (Change(..))
import NoodleOS.Storage.File qualified as File
import Control.Concurrent.MVar (withMVar)
import System.Timeout (timeout)
import Codec.Picture (DynamicImage(..), Image(..), PixelRGB8(..), PixelRGBA8(..), PixelYCbCr8, decodeImage, dynamicMap, encodePng, generateImage)
import Codec.Picture.Jpg (encodeJpegAtQualityWithMetadata)
import Codec.Picture.Metadata qualified as Metadata
import Codec.Picture.Metadata.Exif (ExifData(..), ExifTag(..))
import Codec.Picture.Types (convertImage)
import NoodleOS.Thumbnail (Thumbnail(..))
import NoodleOS.Thumbnail qualified as Thumbnail
import Test.Hspec
import UnliftIO.Exception (evaluate, tryAny)
import UnliftIO.Concurrent (forkIO, threadDelay)
import Util.Env (defaultEnv, root, target, tid)


-- | Paths are from the test target's root.
file, folder :: FilePath -> FileInfo
file p   = defaultFileInfo { path = AbsPath (root <> p), size = Just 3 }
folder p = defaultFileInfo { path = AbsPath (root <> p), content = Dir }

at :: FilePath -> Location
at p = fromJust (Location.inside target (AbsPath (root <> p)))


spec :: Spec
spec = describe "the index of file names" do
  let filled = do
        idx <- FileIndex.open ":memory:"
        _ <- FileIndex.replaceFolder idx (at "") Nothing [folder "Docs", file "Report 2026.pdf", file "100%_done.txt"]
        _ <- FileIndex.replaceFolder idx (at "Docs") Nothing [file "Docs/report-old.PDF", file "Docs/my report.md", folder "Docs/Deep"]
        _ <- FileIndex.replaceFolder idx (at "Docs/Deep") Nothing [file "Docs/Deep/notes.md"]
        pure idx
      names idx ws = map (.name) <$> FileIndex.search idx [tid] ws 10

  it "finds names that have every word in them, whatever the case: those that start with the first word first, shorter ones before longer" do
    idx <- filled
    names idx ["report"]        `shouldReturn` ["report-old.PDF", "Report 2026.pdf", "my report.md"]
    names idx ["pdf", "old"]    `shouldReturn` ["report-old.PDF"]
    names idx ["nothing"]       `shouldReturn` []

  it "takes % and _ as themselves" do
    idx <- filled
    names idx ["%"]  `shouldReturn` ["100%_done.txt"]
    names idx ["_d"] `shouldReturn` ["100%_done.txt"]

  it "finds nothing in a target that wasn't asked about" do
    idx <- filled
    FileIndex.search idx [] ["report"] 10 >>= (`shouldBe` []) . map (.name)

  it "forgets what a folder no longer holds, and everything under it" do
    idx <- filled
    FileIndex.replaceFolder idx (at "") Nothing [file "Report 2026.pdf"] `shouldReturn` True
    FileIndex.replaceFolder idx (at "") Nothing [file "Report 2026.pdf"] `shouldReturn` False
    names idx ["report"] `shouldReturn` ["Report 2026.pdf"]
    names idx ["notes"]  `shouldReturn` []
    names idx ["docs"]   `shouldReturn` []

  it "forgets a target that's gone" do
    idx <- filled
    FileIndex.keepOnly idx []
    names idx ["report"] `shouldReturn` []

  it "keeps the stamp a folder was listed with, some at a time, and lets go of it with the folder" do
    idx <- filled
    _ <- FileIndex.replaceFolder idx (at "") (Just "s0") [folder "Docs"]
    _ <- FileIndex.replaceFolder idx (at "Docs") (Just "s1") [folder "Docs/Deep"]
    _ <- FileIndex.replaceFolder idx (at "Docs/Deep") (Just "s2") []
    let stamps after n = map (\(AbsPath p, s) -> (drop (length root - 1) p, s)) <$> FileIndex.stampsAfter idx tid after n
    stamps Nothing 2 `shouldReturn` [("", "s0"), ("/Docs", "s1")]
    stamps (Just (AbsPath (root <> "Docs"))) 2 `shouldReturn` [("/Docs/Deep", "s2")]
    -- Listed again by someone who took no stamp: the one it had stays.
    _ <- FileIndex.replaceFolder idx (at "Docs") Nothing [folder "Docs/Deep"]
    FileIndex.isStamped idx (at "Docs") `shouldReturn` True
    -- "Docs" goes: so do its stamp, and those of what was under it.
    _ <- FileIndex.replaceFolder idx (at "") (Just "s3") []
    stamps Nothing 10 `shouldReturn` [("", "s3")]
    FileIndex.isStamped idx (at "Docs/Deep") `shouldReturn` False

  -- The target is followed (NoodleOS.Freshness): it's looked over by its
  -- folders' stamps, so what's made in it from outside is known with nobody
  -- listing anything.
  it "learns of what's made behind noodleOS's back, and of its going, when the target is looked over" do
    let dir = root <> "followed/"
    removePathForcibly dir
    createDirectoryIfMissing True dir
    env <- defaultEnv
    _   <- runNoodleOS env Freshness.followTargets
    let found word = Freshness.lookOver env 0 [tid] >> map (.name) <$> FileIndex.search env.fileIndex [tid] [word] 10
    threadDelay 1500000   -- the first walk
    writeFile (dir <> "made-outside.txt") "x"
    found "made-outside" `shouldReturn` ["made-outside.txt"]
    removePathForcibly (dir <> "made-outside.txt")
    found "made-outside" `shouldReturn` []
    -- A folder that appears is walked, with what's in it.
    createDirectoryIfMissing True (dir <> "later/deeper")
    writeFile (dir <> "later/deeper/made-deeper.txt") "x"
    found "made-deeper" `shouldReturn` ["made-deeper.txt"]
    -- And what's put in it afterwards is known too.
    writeFile (dir <> "later/deeper/made-after.txt") "x"
    found "made-after" `shouldReturn` ["made-after.txt"]
    readTVarIO env.followers >>= traverse_ cancel

  it "lists a folder with a pipe in it without waiting for someone to write to the pipe" do
    let dir = root <> "piped"
    removePathForcibly dir
    createDirectoryIfMissing True dir
    callProcess "mkfifo" [dir <> "/a-pipe"]
    writeFile (dir <> "/a-file") "plain text"
    env <- defaultEnv
    listed <- timeout 3000000 (runNoodleOS env (File.ls (AbsPath dir)))
    fmap (fmap (sort . map (\f -> (drop (length dir + 1) f.path.unAbsPath, f.mimetype)))) listed
      `shouldBe` Just (Right [("a-file", "text/plain"), ("a-pipe", "application/octet-stream")])
    removePathForcibly dir

  it "keeps what it knows of two files apart, though their names differ only past the Latin letters" do
    let dir = root <> "names"
    removePathForcibly dir
    createDirectoryIfMissing True dir
    -- (Two characters whose numbers end in the same byte.)
    writeFile (dir <> "/\x4e2d.txt") "one"
    writeFile (dir <> "/\x4f2d.txt") "three"
    env <- defaultEnv
    sizes <- runNoodleOS env (traverse (fmap (.size) . File.get . AbsPath . ((dir <> "/") <>)) ["\x4e2d.txt", "\x4f2d.txt"])
    sizes `shouldBe` Right [Just 3, Just 5]
    removePathForcibly dir

  it "watches a folder while someone has it open, and not before or after" do
    let dir = root <> "open"
    removePathForcibly dir
    createDirectoryIfMissing True dir
    env   <- defaultEnv
    open  <- newTVarIO set_empty
    told  <- newIORef []
    watch <- async (runNoodleOS env (File.watch (readTVar open) (\change -> modifyIORef' told (change :))))
    let seen = threadDelay 500000 >> atomicModifyIORef' told (\cs -> ([], cs))
    writeFile (dir <> "/before.txt") "x"
    seen `shouldReturn` []
    atomically (writeTVar open (set_fromList [AbsPath dir]))
    threadDelay 300000
    writeFile (dir <> "/during.txt") "x"
    (nub <$> seen) `shouldReturn` [Dirty (AbsPath dir)]
    atomically (writeTVar open set_empty)
    threadDelay 300000
    writeFile (dir <> "/after.txt") "x"
    seen `shouldReturn` []
    cancel watch
    removePathForcibly dir


-- | NoodleOS.Location: a place in a target, which can't be outside it.
locations :: Spec
locations = describe "a location" do
  let among t = if t == tid then Just target else Nothing
  it "is its target and the path from the target's root, as text and back" do
    Location.toText (at "Docs/a b.txt") `shouldBe` (Target.toText tid <> "/Docs/a b.txt")
    Location.toText (at "")             `shouldBe` (Target.toText tid <> "/")
    Location.fromText among (Location.toText (at "Docs/a b.txt")) `shouldBe` Just (at "Docs/a b.txt")
    Location.fromText among (Target.toText tid <> "/")            `shouldBe` Just (at "")

  it "can't be outside its target, or in a target that isn't there" do
    Location.inside target (AbsPath "/etc/passwd")                           `shouldBe` Nothing
    Location.fromText among (Target.toText tid <> "/../../etc/passwd")       `shouldBe` Nothing
    Location.fromText (const Nothing) (Location.toText (at "Docs"))          `shouldBe` Nothing

  it "has the folder it's in, up to the target's top" do
    Location.parent (at "Docs/Deep") `shouldBe` Just (at "Docs")
    Location.parent (at "Docs")      `shouldBe` Just (at "")
    Location.parent (at "")          `shouldBe` Nothing


-- | NoodleOS.Thumbnail, and where thumbnails are kept (NoodleOS.FileIndex).
thumbnails :: Spec
thumbnails = describe "a thumbnail" do
  let photo w h = generateImage (\x y -> PixelRGB8 (fromIntegral (x `mod` 256)) (fromIntegral (y `mod` 256)) 120) w h
      jpeg about w h = lBS_toStrict (encodeJpegAtQualityWithMetadata 90 about (convertImage (photo w h) :: Image PixelYCbCr8))
      plain = jpeg mempty
      sizeOf t = either (const (0, 0)) (dynamicMap (\i -> (imageWidth i, imageHeight i))) (decodeImage t.bytes)
      long n = bs_pack [ fromIntegral (n `div` 16777216), fromIntegral (n `div` 65536 `mod` 256), fromIntegral (n `div` 256 `mod` 256), fromIntegral (n `mod` 256 :: Int) ]
      short n = bs_drop 2 (long n)
      -- A photo carrying `small` at its start. EXIF: a list about the photo (taken on its
      -- side: 6), then one about its small picture (where it is, how long).
      withPreview small =
        let exif = "MM\0\x2A" <> long 8
              <> short 1 <> short 0x0112 <> short 3 <> long 1 <> short 6 <> short 0 <> long 26
              <> short 2 <> short 0x0201 <> short 4 <> long 1 <> long 56 <> short 0x0202 <> short 4 <> long 1 <> long (bs_length small) <> long 0
              <> small
        in "\xFF\xD8\xFF\xE1" <> short (2 + 6 + bs_length exif) <> "Exif\0\0" <> exif <> "\xFF\xDA the photo itself, which isn't read"


  it "reads an index kept in a file while it's being written, and sees what was written" do
    dir <- (<> "/noodleos-index-test") <$> getTemporaryDirectory
    removePathForcibly dir
    idx <- FileIndex.open (dir <> "/index")
    FileIndex.keepThumbnail idx (at "a.png") "v1" "image/jpeg" "small"
    FileIndex.thumbnailOf idx (at "a.png") "v1" `shouldReturn` Just ("image/jpeg", "small")
    -- Someone is writing (has the one connection that writes), for a second: reading doesn't wait.
    _ <- forkIO (withMVar idx.conn \_ -> threadDelay 1000000)
    threadDelay 50000
    timeout 300000 (FileIndex.thumbnailOf idx (at "a.png") "v1") `shouldReturn` Just (Just ("image/jpeg", "small"))
    removePathForcibly dir

  it "is the picture, no larger than a thumbnail on its longer side" do
    Just t <- pure (Thumbnail.make (plain 2000 1000))
    (t.mime, sizeOf t) `shouldBe` ("image/jpeg", (256, 128))
    -- Far smaller than what it's of.
    (bs_length t.bytes < bs_length (plain 2000 1000) `div` 10) `shouldBe` True

  it "leaves a small picture its size, and a see-through one see-through" do
    Just small <- pure (Thumbnail.make (plain 100 60))
    sizeOf small `shouldBe` (100, 60)
    let glass = lBS_toStrict (encodePng (generateImage (\x _ -> PixelRGBA8 255 0 0 (fromIntegral (x `mod` 256))) 600 300))
    Just t <- pure (Thumbnail.make glass)
    (t.mime, sizeOf t) `shouldBe` ("image/png", (256, 128))
    either (const False) (\case { ImageRGBA8 _ -> True; _ -> False }) (decodeImage t.bytes) `shouldBe` True

  it "is the way up the photo says it was taken" do
    let turned = Metadata.insert (Metadata.Exif TagOrientation) (ExifShort 6) mempty
    Just t <- pure (Thumbnail.make (jpeg turned 400 200))
    sizeOf t `shouldBe` (128, 256)

  it "is made from the small picture a photo carries at its start, turned as the photo is" do
    Just t <- pure (Thumbnail.fromPreview (withPreview (plain 160 120)))
    sizeOf t `shouldBe` (120, 160)
    isNothing (Thumbnail.fromPreview (plain 400 200)) `shouldBe` True

  it "of a damaged picture is none, never a crash: cut off anywhere, or any byte of its header changed" do
    let photo = withPreview (plain 160 120)
        picture = plain 300 200
        cut bs = [ bs_take n bs | n <- [0, 3 .. bs_length bs] ]
        flipped bs = [ bs_take n bs <> bs_pack [b] <> bs_drop (n + 1) bs | n <- [0 .. min 120 (bs_length bs - 1)], b <- [0, 0x7F, 0xFF] ]
        made f bs = tryAny (evaluate (maybe 0 (bs_length . (.bytes)) (f bs)))
    previews <- traverse (made Thumbnail.fromPreview) (cut photo <> flipped photo)
    pictures <- traverse (made Thumbnail.make) (cut picture <> flipped picture)
    [ show e | Left e <- previews <> pictures ] `shouldBe` []

  it "says what memory making one takes: the image's pixels, four bytes each" do
    Thumbnail.cost (plain 300 200) `shouldBe` 300 * 200 * 4
    Thumbnail.cost "not a picture at all" `shouldBe` 0

  it "is made only when there's room for the image's pixels: big ones a few at a time, one too big alone" do
    idx    <- FileIndex.open ":memory:"
    atOnce <- newTVarIO (0 :: Int, 0 :: Int)      -- how many are being made, and the most there were
    let making bytes = FileIndex.withPixels idx bytes do
          atomically (modifyTVar' atOnce (\(n, most) -> (n + 1, max most (n + 1))))
          threadDelay 20000
          atomically (modifyTVar' atOnce (\(n, most) -> (n - 1, most)))
        mostAtOnce bytes = do
          atomically (writeTVar atOnce (0, 0))
          forConcurrently_ [1 .. 12 :: Int] (\_ -> making bytes)
          snd <$> readTVarIO atOnce
    -- 96 MB of pixels each (a phone's photo): two fit in what's allowed, not three.
    mostAtOnce (96 * 1024 * 1024) `shouldReturn` 2
    -- Small ones: all at once.
    (>= 8) <$> mostAtOnce (1024 * 1024) `shouldReturn` True
    -- More than is allowed in all: made all the same, by itself.
    mostAtOnce (1024 * 1024 * 1024) `shouldReturn` 1

  it "isn't made of what isn't an image" do
    isNothing (Thumbnail.make "not a picture at all") `shouldBe` True
    Thumbnail.canMake "image/jpeg" `shouldBe` True
    Thumbnail.canMake "image/webp" `shouldBe` False

  it "is kept for the version of the file it was made of, and let go of when the file changes or goes" do
    idx <- FileIndex.open ":memory:"
    let photos fs = FileIndex.replaceFolder idx (at "") Nothing fs
        kept p    = fmap fst <$> FileIndex.thumbnailOf idx (at p) "v1"
    _ <- photos [file "a.jpg", file "b.jpg"]
    FileIndex.keepThumbnail idx (at "a.jpg") "v1" "image/jpeg" "aaa"
    FileIndex.keepThumbnail idx (at "b.jpg") "v1" "image/jpeg" "bbb"
    kept "a.jpg" `shouldReturn` Just "image/jpeg"
    FileIndex.thumbnailOf idx (at "a.jpg") "v2" `shouldReturn` Nothing
    -- Listed again, the same: both stay.
    _ <- photos [file "a.jpg", file "b.jpg"]
    kept "a.jpg" `shouldReturn` Just "image/jpeg"
    -- a.jpg is another file now (its size changed), b.jpg is gone.
    _ <- photos [(file "a.jpg") { size = Just 99 }]
    kept "a.jpg" `shouldReturn` Nothing
    kept "b.jpg" `shouldReturn` Nothing
