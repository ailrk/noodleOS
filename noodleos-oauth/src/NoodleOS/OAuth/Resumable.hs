-- | Google's resumable upload (Drive's, Cloud Storage's): a session is
-- started, then given the file a chunk at a time, so a file of any size
-- passes through in constant memory. A chunk that fails is resumed from what
-- Google says it has.
module NoodleOS.OAuth.Resumable
  ( upload
  , defaultChunkSize
  ) where

import Control.Exception (throwIO, try)
import Control.Monad (when)
import Data.ByteString (ByteString)
import Data.ByteString qualified as BS
import Data.ByteString.Char8 qualified as BC
import Data.ByteString.Lazy qualified as LBS
import NoodleOS.OAuth.Http
import NoodleOS.Sidecar.Plugin (PluginError(..), failWith)
import Network.HTTP.Client (Response, BodyReader, brConsume, responseBody, responseHeaders, responseStatus)
import Network.HTTP.Types (HeaderName, Method, Status(..))


-- | Google wants chunks in multiples of 256 KiB.
defaultChunkSize :: Int
defaultChunkSize = 32 * 256 * 1024   -- 8 MiB


data Progress = Incomplete Int | Done LBS.ByteString


-- | Upload the bytes `next` gives, up to its Nothing, in a session started
-- by the call given (to an "uploadType=resumable" address). Google's answer
-- at the end: what the file is now.
upload :: Api -> Int -> (Method, String, Query, Body, [(HeaderName, ByteString)]) -> IO (Maybe ByteString) -> IO LBS.ByteString
upload api chunkSize (method, path, query, meta, headers) next = do
  session <- start
  let loop offset pending = do
        (buf, eof) <- fill pending
        if not eof
          then do
            let (chunk, rest) = BS.splitAt chunkSize buf
            put session offset chunk (Nothing :: Maybe Int) >>= \case
              Incomplete acked -> resend acked offset chunk rest loop
              Done _           -> failWith "internal" (api.service <> " finished the upload before its end")
          else do
            let total = offset + BS.length buf
            put session offset buf (Just total) >>= \case
              Done answer      -> pure answer
              Incomplete acked -> resend acked offset buf "" loop
  loop 0 []
  where
    -- Carry on from what was acknowledged, within the chunk just sent.
    resend acked offset chunk rest loop = do
      when (acked < offset || acked > offset + BS.length chunk) $
        failWith "internal" (api.service <> " lost track of the upload")
      loop acked [BS.drop (acked - offset) chunk <> rest]

    -- At least a chunk's worth, or all that's left.
    fill pending = go (sum (map BS.length pending)) (reverse pending)
      where
        go n acc
          | n >= chunkSize = pure (BS.concat (reverse acc), False)
          | otherwise = next >>= \case
              Nothing -> pure (BS.concat (reverse acc), True)
              Just b  -> go (n + BS.length b) (b : acc)

    start = callStream api method path query meta headers \resp ->
      case lookup "Location" (responseHeaders resp) of
        Just l  -> pure (BC.unpack l)
        Nothing -> failWith "internal" (api.service <> " didn't start the upload")

    -- One chunk; on a failure that may be recovered from, ask where it got to.
    put session offset bytes total = go (0 :: Int)
      where
        range
          | BS.null bytes = "bytes */" <> maybe "*" show total
          | otherwise     = "bytes " <> show offset <> "-" <> show (offset + BS.length bytes - 1) <> "/" <> maybe "*" show total
        go attempt = try (send range bytes) >>= \case
          Right p -> pure p
          Left (e :: PluginError)
            | e.kind == "unavailable" && attempt < 5 -> do
                backoff attempt
                try (send ("bytes */" <> maybe "*" show total) "") >>= \case
                  Right (Incomplete acked) | acked == offset -> go (attempt + 1)
                  Right p -> pure p
                  Left (_ :: PluginError) -> go (attempt + 1)
            | otherwise -> throwIO e
        send r b = callStreamN 1 api "PUT" session [] (RawBody "application/octet-stream" b) [("Content-Range", BC.pack r)] progress

    progress :: Response BodyReader -> IO Progress
    progress resp
      | statusCode (responseStatus resp) == 308 =
          -- "Range: bytes=0-N": N+1 bytes are had; no Range, none.
          pure $ Incomplete case lookup "Range" (responseHeaders resp) >>= BS.stripPrefix "bytes=0-" >>= BC.readInt of
            Just (n, _) -> n + 1
            Nothing     -> 0
      | otherwise = Done . LBS.fromChunks <$> brConsume (responseBody resp)
