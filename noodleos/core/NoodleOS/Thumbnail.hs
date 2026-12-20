{-# LANGUAGE ForeignFunctionInterface #-}
-- | A small picture of a picture: what the grid shows of an image, so a
-- folder of photos doesn't send every photo whole.
--
-- Made here, from the image's bytes, in C (cbits/thumbnail.c, with stb_image,
-- which is built into the binary): a photo takes a tenth of a second, not
-- seconds, and nothing is left for the collector to pick up. JPEG, PNG, GIF
-- and BMP are read; anything else (WebP, HEIC, SVG, a video) has no
-- thumbnail, and is shown as it was before there were any.
--
-- Kept, once made, beside the index of names (NoodleOS.FileIndex), which is
-- also what lets go of one when its file changes or goes.
module NoodleOS.Thumbnail
  ( Thumbnail(..)
  , canMake
  , make
  , fromPreview
  , previewWithin
  , side
  , sourceAtMost
  , cost
  ) where

import NoodleOS.Prelude
import Control.Monad (mfilter)
import Data.Bits (shiftL, (.|.))
import Foreign (Ptr, alloca, castPtr, nullPtr, peek)
import Foreign.C.Types (CInt(..), CLLong(..), CUChar)
import System.IO.Unsafe (unsafePerformIO)


data Thumbnail = Thumbnail
  { mime  :: Text
  , bytes :: ByteString
  }


-- | The longer side of a thumbnail, in pixels: twice what the grid shows it
-- at, for screens that have the dots.
side :: Int
side = 256

-- | An image larger than this (in bytes) isn't read to make one from: it's
-- held whole in memory while it is.
sourceAtMost :: Integer
sourceAtMost = 48 * 1024 * 1024


-- | Can a thumbnail be made of a file of this type?
canMake :: ByteString -> Bool
canMake mime = mime `elem` [ "image/jpeg", "image/png", "image/gif", "image/bmp", "image/x-ms-bmp" ]


-- | The thumbnail of an image, from its bytes: Nothing if they can't be
-- read as one. A photo that says which way up it was taken is turned that
-- way; one with see-through parts stays so (a PNG), any other is a JPEG.
make :: ByteString -> Maybe Thumbnail
make source = makeTurned (maybe 1 (.orientation) (exifOf source)) source


-- | How many bytes of memory making an image's thumbnail takes while it's
-- made: its pixels, all of them, four bytes each (a photo of 24 million is
-- 96 MB). 0: no thumbnail is made of it.
cost :: ByteString -> Int
cost source = unsafePerformIO $       -- (it depends on the bytes alone)
  bs_unsafeUseAsCStringLen source \(from, size) ->
    fromIntegral <$> noodleos_thumbnail_cost (castPtr from) (fromIntegral size)

foreign import ccall unsafe "noodleos_thumbnail_cost"
  noodleos_thumbnail_cost :: Ptr CUChar -> CInt -> IO CLLong


-- | The thumbnail of a photo from the small picture a camera puts at its
-- start, if it has one: from the file's first bytes (`previewWithin` of
-- them), so a photo that's far away isn't fetched whole to be made small.
fromPreview :: ByteString -> Maybe Thumbnail
fromPreview start = do
  exif <- exifOf start
  makeTurned exif.orientation =<< exif.preview

-- | How far into a photo its small picture ends, at most: what `fromPreview` is given.
previewWithin :: Integer
previewWithin = 128 * 1024


-- | The thumbnail of an image turned the way `orientation` says (EXIF's, 1 to 8).
makeTurned :: Int -> ByteString -> Maybe Thumbnail
makeTurned orientation source = unsafePerformIO $       -- what it gives depends on the bytes alone
  bs_unsafeUseAsCStringLen source \(from, size) ->
    alloca \length' -> alloca \png -> do
      made <- noodleos_thumbnail (castPtr from) (fromIntegral size) (fromIntegral side) (fromIntegral orientation) 82 length' png
      if made == nullPtr then pure Nothing else do
        n     <- peek length'
        isPng <- peek png
        bytes <- bs_unsafePackMallocCStringLen (castPtr made, fromIntegral n)
        pure (Just Thumbnail { mime = if isPng /= 0 then "image/png" else "image/jpeg", bytes = bytes })

foreign import ccall safe "noodleos_thumbnail"
  noodleos_thumbnail :: Ptr CUChar -> CInt -> CInt -> CInt -> CInt -> Ptr CInt -> Ptr CInt -> IO (Ptr CUChar)


-- | What a JPEG says of itself in its EXIF.
data Exif = Exif
  { orientation :: Int                -- ^ which way up it was taken (1 to 8; 1: as it is)
  , preview     :: Maybe ByteString   -- ^ the small picture of itself it carries, a JPEG
  }


-- | A JPEG's EXIF, from its bytes (its first `previewWithin` will do).
exifOf :: ByteString -> Maybe Exif
exifOf source
  | bs_take 2 source == "\xFF\xD8" = segments (bs_drop 2 source)
  | otherwise                      = Nothing
  where
    -- A JPEG's segments, up to the picture itself: FF, a marker, a length (which counts itself), that much.
    segments bytes = case bs_unpack (bs_take 4 bytes) of
      [0xFF, marker, hi, lo]
        | marker == 0xDA -> Nothing
        | marker == 0xE1, "Exif\0\0" `bs_isPrefixOf` inside -> tiff (bs_drop 6 inside)
        | otherwise      -> segments (bs_drop (2 + size) bytes)
        where size   = fromIntegral hi `shiftL` 8 .|. fromIntegral lo
              inside = bs_take (size - 2) (bs_drop 4 bytes)
      _ -> Nothing
    -- EXIF is a TIFF: its byte order, then lists of entries of twelve bytes
    -- (a tag, a type, a count, a value), each list saying where the next is.
    -- The first is about the photo, the second about its small picture.
    tiff exif = do
      big <- case bs_unpack (bs_take 2 exif) of
        [0x4D, 0x4D] -> Just True
        [0x49, 0x49] -> Just False
        _            -> Nothing
      let number at count = case bs_unpack (bs_take count (bs_drop at exif)) of
            digits | length digits == count -> Just (foldl' (\n d -> n `shiftL` 8 .|. fromIntegral d) (0 :: Int) (if big then digits else reverse digits))
            _                               -> Nothing
          -- The value of a tag in the list at `list`, `count` bytes of it.
          valueOf list tag count = do
            entries <- number list 2
            listToMaybe [ v | entry <- [0 .. min entries 64 - 1], let at = list + 2 + entry * 12
                            , Just t <- [number at 2], t == (tag :: Int), Just v <- [number (at + 8) count] ]
      photo <- number 4 4
      let small = do
            list <- mfilter (> 0) (number photo 2 >>= \entries -> number (photo + 2 + entries * 12) 4)
            from <- valueOf list 0x0201 4
            size <- valueOf list 0x0202 4
            mfilter (\jpeg -> bs_length jpeg == size && size > 0) (Just (bs_take size (bs_drop from exif)))
      Just Exif { orientation = fromMaybe 1 (mfilter (\way -> way >= 1 && way <= 8) (valueOf photo 0x0112 2)), preview = small }
