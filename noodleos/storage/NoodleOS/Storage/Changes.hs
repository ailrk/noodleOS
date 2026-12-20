-- | How a target tells what changed in it behind noodleOS's back.
--
-- noodleOS isn't the only one writing to a bucket or a drive, so what it
-- knows of a target (the index of names, a folder someone has open) goes
-- stale. Each backend says here how it can learn of changes; one driver
-- (NoodleOS.Storage.Follow) turns any of these into the same thing: the
-- folders whose listing is to be read again.
--
-- The unit is the folder: a file that changed makes its folder `Dirty`.
module NoodleOS.Storage.Changes
  ( ChangeSource(..)
  , Change(..)
  , Cursor
  , Stamp
  ) where

import NoodleOS.Prelude
import Data.ClientPath (AbsPath)


data ChangeSource m
  -- | Nothing to ask (SFTP, a plain WebDAV server): it's walked now and then.
  = NoSignal
  -- | What changed since a cursor, and the cursor for next time (a drive's
  -- change feed). Asked with Nothing: the cursor for now, and no changes.
  -- A feed that can't go on from the cursor it's given (too old) says
  -- everything changed: `Below` the target's root.
  --
  -- It's asked every minute or so; and at once when the second action
  -- returns, which a source that knows there's something to ask about uses
  -- to say so (one that doesn't never returns).
  | Since (Maybe Cursor -> m (Cursor, [Change])) (m ())
  -- | Each folder says, with a stamp, whether what it holds may be other
  -- than when it was last listed (a folder on this machine: when it was last
  -- changed); and tells of changes as they happen in the folders it's asked
  -- to watch, for as long as that runs. So the target is put right without
  -- being walked: the folders whose stamp isn't what was kept are listed
  -- again, and the ones someone has open are watched. (Asking a folder's
  -- stamp is saying its listing is about to be read: the source forgets
  -- what it had cached of it, as before it says a folder changed.)
  | Stamped (AbsPath -> m (Maybe Stamp)) (STM (Set AbsPath) -> (Change -> m ()) -> m ())


-- | The source's own: where in its feed noodleOS has read to.
type Cursor = Text


-- | The source's own: what a folder was like when it was listed. A folder
-- whose stamp is still the same holds what it held.
type Stamp = Text


-- | Before saying a folder changed, a source forgets whatever it had cached
-- about it: the listing that follows must be the folder as it is.
data Change
  = Dirty AbsPath   -- ^ what this folder holds is no longer what it was
  | Below AbsPath   -- ^ nor anything under it (a folder that appeared whole, a feed that lost its place)
  deriving (Show, Eq, Ord)
