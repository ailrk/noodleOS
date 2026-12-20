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
