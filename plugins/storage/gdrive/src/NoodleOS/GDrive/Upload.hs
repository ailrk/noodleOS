-- | Uploads to Drive, streamed (NoodleOS.OAuth.Resumable): a new file in a
-- folder, or new contents for a file.
module NoodleOS.GDrive.Upload
  ( Destination(..)
  , upload
  , defaultChunkSize
  ) where

import Data.Aeson (object, (.=))
import Data.ByteString (ByteString)
import Data.Text (Text)
import Data.Text qualified as T
import Data.Text.Encoding qualified as TE
import NoodleOS.GDrive.Files (Object, objectFields)
import NoodleOS.OAuth.Http
import NoodleOS.OAuth.Resumable (defaultChunkSize)
import NoodleOS.OAuth.Resumable qualified as Resumable


data Destination
  = NewFile Text Text     -- ^ a name, in a folder (its id)
  | Replace Text          -- ^ new contents for a file (its id)


-- | Upload the bytes `next` gives, up to its Nothing.
upload :: Api -> Int -> Destination -> Text -> IO (Maybe ByteString) -> IO Object
upload api chunkSize dest mime next =
  Resumable.upload api chunkSize (method, path, query, JsonBody meta, [("X-Upload-Content-Type", TE.encodeUtf8 mime)]) next
    >>= decodeOr "Google Drive answered the upload oddly"
  where
    query = [ ("uploadType", Just "resumable"), ("supportsAllDrives", Just "true"), ("fields", Just (TE.encodeUtf8 objectFields)) ]
    (method, path, meta) = case dest of
      NewFile name folder -> ("POST", "/upload/drive/v3/files", object [ "name" .= name, "parents" .= [folder] ])
      Replace fid         -> ("PATCH", "/upload/drive/v3/files/" <> T.unpack fid, object [])
