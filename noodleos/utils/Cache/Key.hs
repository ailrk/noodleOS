{-# LANGUAGE OverloadedStrings #-}
{-# LANGUAGE DeriveGeneric #-}
{-# LANGUAGE ExistentialQuantification #-}
{-# LANGUAGE RankNTypes #-}
module Cache.Key (SomeCacheKey(..), CacheKey(..), mkCacheKey, keyOf) where

import Data.ByteString.Short (ShortByteString)
import Data.ByteString.Short qualified as Short
import Data.ByteString.Builder (Builder)
import Data.ByteString.Builder qualified as Builder
import Data.ByteString.Lazy (toStrict)
import Data.Function (on)
import Data.Hashable (Hashable (..))
import Data.List (intersperse)
import GHC.Generics (Generic)
import Control.Category ((>>>))


data SomeCacheKey = forall a . SomeCacheKey (CacheKey a)
instance Show     SomeCacheKey where show = show . toRep
instance Eq       SomeCacheKey where (==) = (==) `on` toRep
instance Ord      SomeCacheKey where compare = compare `on` toRep
instance Hashable SomeCacheKey where hashWithSalt salt = hashWithSalt salt . toRep


newtype SomeCacheKeyRep = SomeCacheKeyRep ShortByteString
  deriving (Show, Eq, Ord)
  deriving newtype (Hashable)

-- Conversion function
toRep :: SomeCacheKey -> SomeCacheKeyRep
toRep (SomeCacheKey (CacheKey bs)) = SomeCacheKeyRep bs


-- | A key's bytes, short and free to be moved: keys are kept in number, and
-- one that had to stay where it was made (as a `ByteString` does) would keep
-- the block of memory around it from being given back.
newtype CacheKey a = CacheKey ShortByteString
  deriving (Show, Eq, Ord, Generic)
  deriving newtype (Hashable)


-- | A key of these parts, with ':' between them: for keys made in number
-- (one a file listed), of bytes already at hand.
keyOf :: [ShortByteString] -> CacheKey a
keyOf = CacheKey . mconcat . intersperse ":"


-- | A key of parts that are written out. (Copied out of the Builder's buffer,
-- which is 4 KiB however short the key.)
mkCacheKey :: [Builder] -> CacheKey a
mkCacheKey =
  intersperse (Builder.charUtf8 ':')
  >>> mconcat
  >>> Builder.toLazyByteString
  >>> toStrict
  >>> Short.toShort
  >>> CacheKey
