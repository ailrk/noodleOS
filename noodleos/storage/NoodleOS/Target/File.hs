{-# LANGUAGE NamedFieldPuns #-}
{-# LANGUAGE TypeFamilies #-}
module NoodleOS.Target.File where

import NoodleOS.Prelude
import NoodleOS.Target.Types (TargetId(..), Target, IsTarget(..), HasTargetId(..))
import Data.UUID.V5 qualified as UUID
import Data.UUID (UUID)
import Text.Debug (Debug(..))
import Data.ClientPath (AbsPath (..), Root (..))
import UnliftIO.Directory (makeAbsolute)
import Log (logInfo_, MonadLog)


data FileSys


instance Debug (Target FileSys) where
  debug FileBackend { targetId, targetName, root = Root (AbsPath top) } =
    mconcat
      [ "[<FileBackend>, "
      , debug targetId, ", "
      , show targetName, ", "
      , top
      , "]"
      ]


instance HasTargetId (Target FileSys) where
  getTargetId FileBackend { targetId } = targetId


instance IsTarget FileSys where
  data instance Target FileSys =
    FileBackend
      { targetId   :: TargetId
      , targetName :: Maybe Text
      , root       :: Root
      }

  data instance Config FileSys = Config
    { root :: FilePath
    }
    deriving (Show, Eq)


instance Debug (Config FileSys) where debug = show


targetNs :: UUID
targetNs = UUID.generateNamed UUID.namespaceDNS (bs_unpack $ txt_encode (txt_pack "noodleos.target.filesys"))

initialize :: (MonadLog m, MonadIO m) => Config FileSys -> m (Target FileSys)
initialize opt = do
  top      <- makeAbsolute opt.root
  let root     = Root (AbsPath top)
      targetId = TargetId $ UUID.generateNamed targetNs (bs_unpack $ txt_encode (txt_pack top))
  logInfo_ [i|[99s5fd] Initialized: #{targetId} - FS #{root}|]
  pure $ FileBackend targetId Nothing root
