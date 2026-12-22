-- | Reading a packet's bytes in order: what the plugins that speak a wire
-- protocol themselves (SFTP, SMB, NFS) take replies apart with. A reader
-- that runs out of bytes, or is `failed`, reads nothing: Nothing.
--
-- >>> :set -XOverloadedStrings
-- >>> run "\0\1\2\0rest" ((,,) <$> big 2 <*> little 2 <*> rest) :: Maybe (Int, Int, ByteString)
-- Just (1,2,"rest")
--
-- One byte short, and nothing is read at all:
--
-- >>> run "\0\1\2" ((,) <$> big 2 <*> little 2) :: Maybe (Int, Int)
-- Nothing
module NoodleOS.Sidecar.Get
  ( Get
  , run
  , failed
  , orElse
  , rest
  , byte
  , bytes
  , big
  , little
  , times
  , many'
  ) where

import Data.ByteString (ByteString)
import Data.ByteString qualified as BS
import Data.Word (Word8)


newtype Get a = Get (ByteString -> Maybe (a, ByteString))

instance Functor Get where
  fmap f (Get g) = Get \s -> (\(a, r) -> (f a, r)) <$> g s

instance Applicative Get where
  pure a = Get \s -> Just (a, s)
  Get f <*> Get g = Get \s -> f s >>= \(h, r) -> g r >>= \(a, r') -> Just (h a, r')

instance Monad Get where
  Get g >>= k = Get \s -> g s >>= \(a, r) -> let Get h = k a in h r


run :: ByteString -> Get a -> Maybe a
run s (Get g) = fst <$> g s

failed :: Get a
failed = Get (const Nothing)

orElse :: Get a -> Get a -> Get a
orElse (Get a) (Get b) = Get \s -> maybe (b s) Just (a s)

-- | All that's left.
rest :: Get ByteString
rest = Get \s -> Just (s, BS.empty)

byte :: Get Word8
byte = Get BS.uncons

bytes :: Int -> Get ByteString
bytes n = Get \s -> if n < 0 || BS.length s < n then Nothing else Just (BS.splitAt n s)

-- | A number of `n` bytes, its biggest part first.
big :: Num a => Int -> Get a
big n = BS.foldl' (\acc b -> acc * 256 + fromIntegral b) 0 <$> bytes n

-- | A number of `n` bytes, its smallest part first.
little :: Num a => Int -> Get a
little n = BS.foldr' (\b acc -> acc * 256 + fromIntegral b) 0 <$> bytes n

times :: Int -> Get a -> Get [a]
times n g = mapM (const g) [1 .. n]

-- | As many as there are, to the end.
--
-- >>> run "\0\1\0\2\0\3" (many' (big 2)) :: Maybe [Int]
-- Just [1,2,3]
--
-- What's left over when no more fit is left: here, the last byte.
--
-- >>> run "\0\1\9" ((,) <$> many' (big 2) <*> rest) :: Maybe ([Int], ByteString)
-- Just ([1],"\t")
many' :: Get a -> Get [a]
many' g = ((:) <$> g <*> many' g) `orElse` pure []
