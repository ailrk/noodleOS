-- | What others do to a bucket, as it happens: the bucket's notifications go
-- to a Pub/Sub topic, and a pull subscription of it is read here
-- (`gcloud storage buckets notifications create gs://BUCKET --topic=TOPIC`,
-- then a subscription of the topic).
module NoodleOS.GCS.Events
  ( Batch(..)
  , receive
  , done
  ) where

import Control.Monad (unless, void)
import Data.Aeson (FromJSON(..), Value, object, withObject, (.:), (.:?), (.=))
import Data.Maybe (fromMaybe)
import Data.Text (Text)
import Data.Text qualified as T
import NoodleOS.OAuth.Http


-- | Some of a bucket's events: the objects they were about, and what to give
-- Pub/Sub back once they're dealt with.
data Batch = Batch
  { names    :: [Text]
  , receipts :: [Text]
  }

newtype Pulled = Pulled [(Text, Maybe (Text, Text))]   -- each message's ack id, and the bucket and object it names

instance FromJSON Pulled where
  parseJSON = withObject "pulled" \o -> do
    received <- fromMaybe [] <$> o .:? "receivedMessages"
    Pulled <$> mapM (withObject "received" \r -> do
      ack   <- r .: "ackId"
      about <- r .: "message" >>= (.:? "attributes") >>= traverse \a -> (,) <$> a .:? "bucketId" <*> a .:? "objectId"
      pure (ack, about >>= \(b, n) -> (,) <$> b <*> n)) received


-- | Wait a while for some of the subscription's messages. Those about
-- another bucket are about nothing here.
receive :: Api -> Text -> Text -> IO Batch
receive api subscription bucket = do
  Pulled messages <- callJSON api "POST" (address subscription <> ":pull") [] (JsonBody (object [ "maxMessages" .= (100 :: Int) ]))
  pure Batch { names = [ n | (_, Just (b, n)) <- messages, b == bucket ], receipts = map fst messages }


-- | These (a batch's `receipts`) are dealt with: they needn't be sent again.
done :: Api -> Text -> [Text] -> IO ()
done api subscription receipts = unless (null receipts) do
  void (callJSON api "POST" (address subscription <> ":acknowledge") [] (JsonBody (object [ "ackIds" .= receipts ])) :: IO Value)


-- | "projects/p/subscriptions/s", as the console shows it.
address :: Text -> String
address subscription = "/v1/" <> T.unpack (T.dropWhile (== '/') subscription)
