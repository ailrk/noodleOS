module Test.Cache (spec) where

import NoodleOS.Prelude
import Test.Hspec
import NoodleOS.Monad (runNoodleOS, NoodleOS)
import Util.Env (defaultEnv)
import Cache.Key (mkCacheKey, SomeCacheKey(..))
import Cache.InMemory (Cache(..))
import Cache.InMemory qualified as InMemory
import Data.ByteString.Builder qualified as Builder
import Data.Time (UTCTime(..), addUTCTime, fromGregorian)
import Control.Service.Cache (MonadCache(..))
import NoodleOS.Env (Env)
import UnliftIO.Concurrent (threadDelay)


withEnv :: SpecWith Env -> Spec
withEnv = around (bracket defaultEnv (\_ -> pure ()))


testNoodleOS :: Env -> NoodleOS () -> Expectation
testNoodleOS env action = do
  res <- runNoodleOS env action
  case res of
    Left err -> expectationFailure (show err)
    Right () -> pure ()


spec :: Spec
spec = do
  describe "Cache" $ withEnv $ do
    it "returns Nothing for a missing key" \env ->
      testNoodleOS env do
        let key = mkCacheKey @Int ["foo"]
        result <- cacheLookup key
        liftIO $ result `shouldBe` Nothing

    it "makes the value retrievable via cacheLookup" \env -> do
      testNoodleOS env do
        let key = mkCacheKey @Int ["foo"]
        cacheInsert key [] Nothing (42 :: Int)
        result <- cacheLookup key
        liftIO $ result `shouldBe` Just 42

    it "removes the value so cacheLookup returns Nothing" \env -> do
      testNoodleOS env $ do
        let key = mkCacheKey @Int ["foo"]
        cacheInsert key [] Nothing (42 :: Int)
        cacheDelete (SomeCacheKey key)
        result <- cacheLookup key
        liftIO $ result `shouldBe` Nothing

    it "clears all entries so cacheLookup returns Nothing" \env -> do
      testNoodleOS env $ do
        let key = mkCacheKey @Int ["foo"]
        cacheInsert key [] Nothing (99 :: Int)
        cacheFlush
        result <- cacheLookup key
        liftIO $ result `shouldBe` Nothing

    it "cache value correctly" \env -> do
      testNoodleOS env $ do
        let key = mkCacheKey @Int ["foo"]
        -- Initially cache is empty
        r1 <- cacheLookup key
        liftIO (r1 `shouldBe` Nothing)

    it "cache expire correctly" \env -> do
      testNoodleOS env $ do
        let key = mkCacheKey @Int ["expire"]
        -- Insert value with TTL of 0.1 seconds
        cacheInsert key [] (Just 0.1) (123 :: Int)

        -- Immediately exists
        r1 <- cacheLookup key
        liftIO (r1 `shouldBe` Just 123)

        -- Wait for 150ms, longer than TTL
        liftIO $ threadDelay (150 * 1000)

        -- Should have expired
        r2 <- cacheLookup key
        liftIO (r2 `shouldBe` Nothing)


  describe "Cache.InMemory" do
    let t0 = UTCTime (fromGregorian 2026 1 1) 0
        file n = mkCacheKey @Int ["file", n]
        dir    = mkCacheKey @Int ["dir"]
        links c = sum (map set_size (map_elems c.dependents))
        filled n = foldl' (\c i -> InMemory.insert t0 (file (Builder.intDec i)) [SomeCacheKey dir] Nothing i c) (InMemory.empty n) [1 .. 1000 :: Int]

    it "what's evicted takes its links with it: a cache that's full stays its size" do
      let c = filled 10
      InMemory.size c `shouldBe` 10
      links c `shouldBe` 10

    it "deleting a key deletes what depends on it, and their links" do
      let c = InMemory.delete (SomeCacheKey dir) (filled 10)
      InMemory.size c `shouldBe` 0
      map_null c.dependents `shouldBe` True

    it "a sweep lets go of what's expired, and its links" do
      let c = InMemory.insert t0 (file "x") [SomeCacheKey dir] (Just 1) (1 :: Int) (InMemory.empty 10)
          swept = InMemory.sweep (addUTCTime 2 t0) c
      InMemory.size swept `shouldBe` 0
      map_null swept.dependents `shouldBe` True

  describe "Cache.InMemory, whatever is done to it" do
    -- Thousands of inserts (some depending on others, some expiring), lookups,
    -- deletes and sweeps, the same each run; after each, what must hold.
    let t0 = UTCTime (fromGregorian 2026 1 1) 0
        key n = mkCacheKey @Int ["k", Builder.intDec n]
        some n = SomeCacheKey (key n)
        -- The same "random" numbers every run.
        randoms = tail (iterate (\x -> (x * 1103515245 + 12345) `mod` 2147483648) (42 :: Int))
        step (c, now) (r1, r2, r3) = case r1 `mod` 10 of
          0 -> (InMemory.delete (some (r2 `mod` 40)) c, now)
          1 -> (InMemory.sweep now c, now)
          2 -> (maybe c snd (InMemory.lookup now (key (r2 `mod` 40)) c), addUTCTime 1 now)
          _ -> ( InMemory.insert now (key (r2 `mod` 40)) [ some ((r3 `div` d) `mod` 40) | d <- take (r3 `mod` 4) [1, 41, 1681] ]
                   (if even r3 then Nothing else Just (fromIntegral (r3 `mod` 20))) (r2 :: Int) c
               , now )
        triples (a : b : d : rest) = (a, b, d) : triples rest
        triples _ = []
        states = scanl step (InMemory.empty 25, t0) (take 5000 (triples randoms))

    it "never holds more than its capacity, and knows how many it holds" do
      all (\(c, _) -> InMemory.size c <= 25 && InMemory.size c == length (InMemory.keys c)) states `shouldBe` True

    it "keeps links only for entries it holds, and none empty" do
      let sound (c, _) = all (\ds -> not (set_null ds) && all (`elem` InMemory.keys c) (set_toList ds)) (map_elems c.dependents)
      all sound states `shouldBe` True

    it "a delete takes what depends on the key with it, on and on" do
      let check (c, _) n =
            let gone   = InMemory.delete (some n) c
                deps k = maybe [] set_toList (map_lookup k c.dependents)
                below seen [] = seen
                below seen (k : ks) = if k `elem` seen then below seen ks else below (k : seen) (deps k <> ks)
            in all (`notElem` InMemory.keys gone) (below [] [some n])
      and [ check st n | (st, i) <- zip states [0 :: Int ..], i `mod` 50 == 0, n <- [0 .. 39] ] `shouldBe` True

    it "nothing expired is found" do
      let c = InMemory.insert t0 (key 1) [] (Just 5) (1 :: Int) (InMemory.empty 10)
      fmap fst (InMemory.lookup (addUTCTime 4 t0) (key 1) c) `shouldBe` Just (Just 1)
      fmap fst (InMemory.lookup (addUTCTime 5 t0) (key 1) c) `shouldBe` Nothing

  describe "CacheKey" do
    it "same segments produce equal keys" do
      mkCacheKey @Int ["foo", "bar"] `shouldBe` mkCacheKey @Int ["foo", "bar"]

    it "different segment values produce different keys" do
      mkCacheKey @Int ["foo"] `shouldNotBe` mkCacheKey @Int ["bar"]

    it "segment order matters" do
      mkCacheKey @Int ["a", "b"] `shouldNotBe` mkCacheKey @Int ["b", "a"]

    it "extra segment produces a different key" do
      mkCacheKey @Int ["foo"] `shouldNotBe` mkCacheKey @Int ["foo", "bar"]

    it "empty list and single-empty-segment produce the same key" do
      -- Both collapse to an empty ByteString — documented edge case
      mkCacheKey @Int [] `shouldBe` mkCacheKey @Int [""]
