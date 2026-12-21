-- | Signing in to an SMB server, and signing what's said after: NTLMv2
-- ([MS-NLMP]) carried in SPNEGO (RFC 4178), and SMB2's signatures
-- ([MS-SMB2] 3.1.4.1). Pure.
--
-- The conversation: the client says it's there (`hello`); the server answers
-- with a challenge; the client proves it knows the password by what it makes
-- of the challenge (`answer`), without sending it. Both then know a key
-- nobody listening does, which signs every packet of the session.
module NoodleOS.SMB.Auth
  ( Who(..)
  , hello
  , Challenge(..)
  , challengeIn
  , answer
  , ntlmV2Hash
  , signer
  , aesCmac
  ) where

import Crypto.Cipher.AES (AES128)
import Crypto.Cipher.Types (cbcEncrypt, cipherInit, ecbEncrypt, nullIV)
import Crypto.Error (CryptoFailable(..))
import Crypto.Hash (Digest, MD4, MD5, SHA256, hash)
import Crypto.MAC.HMAC (HMAC, hmac)
import Data.Bits (shiftL, shiftR, xor, (.&.), (.|.))
import Data.ByteArray (convert)
import Data.ByteString (ByteString)
import Data.ByteString qualified as BS
import Data.ByteString.Builder
import Data.ByteString.Lazy qualified as LBS
import Data.Maybe (fromMaybe)
import Data.Text (Text)
import Data.Text qualified as T
import Data.Text.Encoding qualified as TE
import Data.Word (Word16, Word32, Word64)


-- | Who signs in. Nobody: an anonymous session, where the server has one.
data Who = Nobody | Who { domain :: Text, user :: Text, password :: Text }


------------------------------------------------------------
-- NTLM

magic :: ByteString
magic = "NTLMSSP\0"

-- | What's asked of the session: Unicode names, the target's details, NTLMv2's
-- session security, signing, 128-bit keys.
wanted :: Word32
wanted = 0x1 .|. 0x4 .|. 0x10 .|. 0x200 .|. 0x8000 .|. 0x80000 .|. 0x800000 .|. 0x20000000 .|. 0x80000000


-- | The first token: NTLM's NEGOTIATE, as SPNEGO's opening.
hello :: ByteString
hello = spnegoInit (build (byteString magic <> word32LE 1 <> word32LE wanted <> field 0 32 <> field 0 32))


data Challenge = Challenge
  { nonce      :: ByteString       -- ^ the server's 8 bytes
  , targetInfo :: ByteString       -- ^ what it says of itself, to be sent back
  , time       :: Maybe Word64     -- ^ its clock, where it says
  }

-- | The server's challenge, wherever it is in its token.
challengeIn :: ByteString -> Maybe Challenge
challengeIn token = do
  let message = snd (BS.breakSubstring magic token)
  if BS.length message < 48 || le 8 4 message /= (2 :: Word32) then Nothing else do
    let nonce = BS.take 8 (BS.drop 24 message)
        len = le 40 2 message :: Int
        offset = le 44 4 message :: Int
        targetInfo = BS.take len (BS.drop offset message)
    pure Challenge { nonce, targetInfo, time = timeIn targetInfo }
  where
    -- The pair with id 7, among (id, length, value) pairs ended by id 0.
    timeIn pairs
      | BS.length pairs < 4 = Nothing
      | otherwise = case (le 0 2 pairs :: Int, le 2 2 pairs :: Int) of
          (0, _)   -> Nothing
          (7, 8)   -> Just (le 4 8 pairs)
          (_, len) -> timeIn (BS.drop (4 + len) pairs)


-- | The last token, and the session's key: NTLM's AUTHENTICATE, answering a
-- challenge. `mine` is 8 bytes of this client's own, `now` the time (as
-- Windows counts it) if the server didn't give its own.
answer :: Who -> Challenge -> ByteString -> Word64 -> (ByteString, ByteString)
answer who challenge mine now = (spnegoResponse message, key)
  where
    (message, key) = case who of
      Nobody -> (authenticate (wanted .|. 0x800) "\0" "" "" "", BS.replicate 16 0)
      Who { domain, user, password } ->
        let v2 = ntlmV2Hash domain user password
            blob = build (word8 1 <> word8 1 <> word16LE 0 <> word32LE 0 <> word64LE (fromMaybe now challenge.time)
                          <> byteString mine <> word32LE 0 <> byteString challenge.targetInfo <> word32LE 0)
            proof = hmacMd5 v2 (challenge.nonce <> blob)
        in (authenticate wanted (BS.replicate 24 0) (proof <> blob) (utf16 domain) (utf16 user), hmacMd5 v2 proof)

    -- The fixed part says where, after it, each thing is.
    authenticate flags lm nt domain user = build $
      byteString magic <> word32LE 3
      <> field (BS.length lm) at0 <> field (BS.length nt) at1 <> field (BS.length domain) at2 <> field (BS.length user) at3
      <> field 0 at4 <> field 0 at4 <> word32LE flags
      <> byteString domain <> byteString user <> byteString lm <> byteString nt
      where
        at2 = 64
        at3 = at2 + BS.length domain
        at0 = at3 + BS.length user
        at1 = at0 + BS.length lm
        at4 = at1 + BS.length nt


-- | What NTLMv2 makes of a password: HMAC-MD5, keyed by the MD4 of the
-- password, of the user's name in capitals and the domain.
ntlmV2Hash :: Text -> Text -> Text -> ByteString
ntlmV2Hash domain user password = hmacMd5 (convert (hash (utf16 password) :: Digest MD4)) (utf16 (T.toUpper user <> domain))


-- | A length, twice, and where: how NTLM says where a thing is.
field :: Int -> Int -> Builder
field len offset = word16LE (fromIntegral len) <> word16LE (fromIntegral len) <> word32LE (fromIntegral offset)


------------------------------------------------------------
-- SPNEGO: the tokens, wrapped as GSS-API wants them (DER)

spnegoInit :: ByteString -> ByteString
spnegoInit token = der 0x60 (spnegoOid <> der 0xa0 (der 0x30 (der 0xa0 (der 0x30 ntlmOid) <> der 0xa2 (der 0x04 token))))
  where
    spnegoOid = "\x06\x06\x2b\x06\x01\x05\x05\x02"
    ntlmOid   = "\x06\x0a\x2b\x06\x01\x04\x01\x82\x37\x02\x02\x0a"

spnegoResponse :: ByteString -> ByteString
spnegoResponse token = der 0xa1 (der 0x30 (der 0xa2 (der 0x04 token)))

-- | A tag, the length of what follows, and that.
der :: Word16 -> ByteString -> ByteString
der tag content = BS.singleton (fromIntegral tag) <> len <> content
  where
    n = BS.length content
    len | n < 0x80    = BS.singleton (fromIntegral n)
        | n < 0x100   = BS.pack [0x81, fromIntegral n]
        | otherwise   = BS.pack [0x82, fromIntegral (n `shiftR` 8), fromIntegral (n .&. 0xff)]


------------------------------------------------------------
-- Signatures

-- | What signs a packet (its signature field still zero) in a session with
-- this key: HMAC-SHA256 before SMB 3, AES-CMAC with a key made from the
-- session's after.
signer :: Word16 -> ByteString -> ByteString -> ByteString
signer dialect sessionKey
  | dialect < 0x0300 = \packet -> BS.take 16 (convert (hmac key packet :: HMAC SHA256))
  | otherwise        = aesCmac derived
  where
    key = BS.take 16 sessionKey
    -- [SP800-108] in counter mode, one round: 128 bits for "signing" from the session's key.
    derived = BS.take 16 (convert (hmac key ("\0\0\0\1SMB2AESCMAC\0\0SmbSign\0\0\0\0\x80" :: ByteString) :: HMAC SHA256))


-- | AES-CMAC (RFC 4493) with a 128-bit key: the last block of the message
-- enciphered in CBC, its own last block first mixed with a key made from
-- the key. (Done with the cipher's CBC, which the machine's AES does at once:
-- a megabyte is signed with every megabyte read or written.)
aesCmac :: ByteString -> ByteString -> ByteString
aesCmac key = case cipherInit key :: CryptoFailable AES128 of
  CryptoFailed _   -> const (BS.replicate 16 0)
  CryptoPassed aes -> \message ->
    let k1 = doubled (ecbEncrypt aes (BS.replicate 16 0))
        k2 = doubled k1
        whole = (BS.length message - 1) `div` 16
        (before, end) = BS.splitAt (max 0 whole * 16) message
        final | BS.length end == 16 = BS.packZipWith xor end k1
              | otherwise           = BS.packZipWith xor (end <> "\x80" <> BS.replicate (15 - BS.length end) 0) k2
    in BS.takeEnd 16 (cbcEncrypt aes nullIV (before <> final))
  where
    -- Twice a block, as a number in GF(2^128).
    doubled block =
      let shifted = snd (BS.mapAccumR (\carry b -> (b `shiftR` 7, (b `shiftL` 1) .|. carry)) 0 block)
      in if BS.head block .&. 0x80 /= 0 then BS.init shifted <> BS.singleton (BS.last shifted `xor` 0x87) else shifted


------------------------------------------------------------

hmacMd5 :: ByteString -> ByteString -> ByteString
hmacMd5 key message = convert (hmac key message :: HMAC MD5)

utf16 :: Text -> ByteString
utf16 = TE.encodeUtf16LE

build :: Builder -> ByteString
build = LBS.toStrict . toLazyByteString

-- | A little-endian number of `len` bytes at an offset; 0 where there aren't that many.
le :: Num a => Int -> Int -> ByteString -> a
le offset len = BS.foldr' (\b acc -> acc * 256 + fromIntegral b) 0 . BS.take len . BS.drop offset
