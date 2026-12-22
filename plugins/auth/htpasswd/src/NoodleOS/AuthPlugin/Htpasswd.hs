-- | Passwords in an htpasswd file, as Apache and nginx keep them: a line per
-- person, "name:hash". The hashes understood are the ones `htpasswd` makes
-- that are worth having: bcrypt (`htpasswd -B`: "$2y$…"), its default, the
-- MD5 of its own ("$apr1$…"), and SHA-1 ("{SHA}…", which is weak: anyone
-- who gets the file gets short passwords from it). A password kept as
-- itself, or by crypt(3), isn't taken.
module NoodleOS.AuthPlugin.Htpasswd
  ( isPasswordOf
  , matches
  , apr1
  ) where

import Crypto.Hash (Digest, MD5, SHA1, hash)
import Crypto.KDF.BCrypt (validatePassword)
import Data.Bits (shiftL, shiftR, (.&.), (.|.))
import Data.ByteArray (constEq, convert)
import Data.ByteString (ByteString)
import Data.ByteString qualified as BS
import Data.ByteString.Base64 qualified as Base64
import Data.ByteString.Char8 qualified as BC
import Data.Text (Text)
import Data.Text.Encoding qualified as TE


-- | Is this the password the file has for that name? The file is read each
-- time: a line added to it works at once. Every line of the name is tried,
-- whatever came before, so how long it takes doesn't tell which line matched.
isPasswordOf :: FilePath -> Text -> Text -> IO Bool
isPasswordOf file name password = do
  contents <- BS.readFile file
  let hashes = [ BS.drop 1 rest | line <- BC.lines contents, let (who, rest) = BC.break (== ':') (strip line), who == TE.encodeUtf8 name, not (BS.null rest) ]
  pure (or (map (matches (TE.encodeUtf8 password)) hashes))
  where strip = BC.dropWhileEnd (`elem` ("\r\n \t" :: String)) . BC.dropWhile (== ' ')


-- | Is a password what a hash is of?
matches :: ByteString -> ByteString -> Bool
matches password hashed
  | any (`BS.isPrefixOf` hashed) ["$2y$", "$2a$", "$2b$"] = validatePassword password hashed
  | Just rest <- BS.stripPrefix "$apr1$" hashed = apr1 password (BC.takeWhile (/= '$') rest) `constEq` hashed
  | Just sha <- BS.stripPrefix "{SHA}" hashed = Base64.encode (convert (hash password :: Digest SHA1)) `constEq` sha
  | otherwise = False


-- | Apache's own MD5 hash of a password with a salt: "$apr1$salt$hash". It's
-- md5-crypt (FreeBSD's), a thousand rounds of MD5 mixed as below, with
-- Apache's name on it.
apr1 :: ByteString -> ByteString -> ByteString
apr1 password salt0 = "$apr1$" <> salt <> "$" <> encoded
  where
    salt = BS.take 8 salt0
    md5 :: ByteString -> ByteString
    md5 = convert . (hash :: ByteString -> Digest MD5)
    alternate = md5 (password <> salt <> password)
    -- The password's length decides, bit by bit, what more goes in: a zero
    -- byte, or the password's first.
    bits n | n <= 0    = ""
           | otherwise = (if n .&. 1 == 1 then "\0" else BS.take 1 password) <> bits (n `shiftR` 1 :: Int)
    start = md5 (password <> "$apr1$" <> salt <> BS.take (BS.length password) (BS.concat (replicate (BS.length password `div` 16 + 1) alternate)) <> bits (BS.length password))
    step acc i = md5 $ (if odd i then password else acc)
                    <> (if i `mod` 3 /= 0 then salt else "")
                    <> (if i `mod` 7 /= 0 then password else "")
                    <> (if odd i then acc else password)
    final = foldl step start [0 .. 999 :: Int]
    -- The 16 bytes, three at a time in md5-crypt's own order, six bits a character.
    encoded = BS.concat ([ to64 4 (byte a `shiftL` 16 .|. byte b `shiftL` 8 .|. byte c) | (a, b, c) <- [(0, 6, 12), (1, 7, 13), (2, 8, 14), (3, 9, 15), (4, 10, 5)] ] <> [ to64 2 (byte 11) ])
    byte i = fromIntegral (BS.index final i) :: Int
    to64 n v = BC.pack [ alphabet `BC.index` ((v `shiftR` (6 * k)) .&. 0x3f) | k <- [0 .. n - 1] ]
    alphabet = "./0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz" :: ByteString
