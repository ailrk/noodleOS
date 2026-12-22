{-# LANGUAGE FieldSelectors #-}
module Text.Fuzzy (Fuzzy(..), filter) where

import Data.Text (Text)
import Data.Text qualified as T
import Prelude hiding (filter)


data Fuzzy a = Fuzzy
  { original :: a
  , score    :: Int
  }


-- | Filter and score a list by how well each element matches the pattern.
-- Scoring rewards consecutive character matches.
--
-- The pattern's letters must all be there, in order, anything between them:
--
-- >>> :set -XOverloadedStrings
-- >>> [ original f | f <- filter "rdm" ["README.md", "random.txt", "notes.txt"] id False ]
-- ["README.md","random.txt"]
--
-- Letters that follow one another count for more than letters apart:
--
-- >>> [ (original f, score f) | f <- filter "read" ["readme", "r-e-a-d"] id False ]
-- [("readme",10),("r-e-a-d",4)]
filter :: Text -> [a] -> (a -> Text) -> Bool -> [Fuzzy a]
filter pat xs extract caseSensitive =
  [ Fuzzy x s | x <- xs, Just s <- [match (norm pat) (norm (extract x))] ]
  where
    norm = if caseSensitive then id else T.toLower


match :: Text -> Text -> Maybe Int
match pat str = go (T.unpack pat) (T.unpack str) 0 0
  where
    go []     _      score _   = Just score
    go _      []     _     _   = Nothing
    go (p:ps) (c:cs) score run
      | p == c    = go ps cs (score + 1 + run) (run + 1)
      | otherwise = go (p:ps) cs score 0
