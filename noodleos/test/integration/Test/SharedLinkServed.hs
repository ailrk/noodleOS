{-# LANGUAGE NamedFieldPuns #-}
{-# LANGUAGE LambdaCase #-}
-- | Share links as they're served (NoodleOS.Server.SharedLink): who gets a
-- link's files, and what a link never gives. A link is the one way into
-- noodleOS without logging in, so these are what it's trusted for.
--
-- (The pool that keeps links is Test.SharedLink's; a link bound by what its
-- maker may do is Test.Access's.)
module Test.SharedLinkServed (spec) where

import NoodleOS.Prelude
import Conduit (runConduitRes, sinkLazy, (.|))
import Data.ByteString.Lazy qualified as LBS
import Data.ClientPath (AbsPath(..), ClientPath(..))
import Data.File (File(..), FileType(..), defaultFileInfo)
import Data.UUID qualified as UUID
import NoodleOS.Error (NoodleOSError(..))
import NoodleOS.Monad (NoodleOS, runNoodleOS)
import NoodleOS.Routes.Guard (ConfirmRateLimitSharedLink(..))
import NoodleOS.Server.SharedLink qualified as Served
import NoodleOS.Session qualified as Session
import NoodleOS.Session.Types (Session(..), SessionId)
import NoodleOS.SharedLink
import NoodleOS.Types (Env(..), SharedLinkAuth(..))
import Servant (ServerError(..), getResponse)
import System.Directory (createDirectoryIfMissing, removePathForcibly)
import System.FilePath ((</>))
import Test.Hspec
import Util.Env (defaultEnv, root, tid)
import Web.Cookie (parseSetCookie, setCookieValue)


-- | What came of asking for something.
data Came
  = Bytes ByteString          -- ^ a file's
  | Page                      -- ^ a page, and nothing more
  | SentTo ByteString (Maybe SharedLinkPermit)   -- ^ sent elsewhere, perhaps with a permit to keep
  | Refused Int
  deriving (Show, Eq)


came :: (a -> IO Came) -> Either NoodleOSError a -> IO Came
came ok = \case
  Right a -> ok a
  Left (HTTPError e)
    | errHTTPCode e == 303 -> pure (SentTo (fromMaybe "" (lookup "Location" (errHeaders e)))
                                           (lookup "Set-Cookie" (errHeaders e) >>= fmap SharedLinkPermit . UUID.fromASCIIBytes . setCookieValue . parseSetCookie))
    | otherwise            -> pure (Refused (errHTTPCode e))
  Left _ -> pure (Refused 0)


-- | A browser: a session, and the permit it was given, if any.
type Browser = (SessionId, Maybe SharedLinkPermit)


-- | Ask for a file of a link's, by its path in the storage.
file :: Env -> Browser -> SharedLink -> String -> IO Came
file env (sid, permit) link path =
  runNoodleOS env (Served.sharedFile sid permit ConfirmRateLimitSharedLink link.hash False (Just (ClientPath path)))
    >>= came (fmap (Bytes . LBS.toStrict) . runConduitRes . (.| sinkLazy) . getResponse)


-- | Open a link: what a browser does first, with the passcode it types, if it's asked for one.
open :: Env -> SessionId -> SharedLink -> Maybe Text -> IO Came
open env sid link passcode = do
  let SharedLinkHash hash = link.hash
  runNoodleOS env (maybe (Served.sharedAuth sid ConfirmRateLimitSharedLink (Just link.hash))
                         (\p -> Served.sharedAuthPost sid ConfirmRateLimitSharedLink SharedLinkAuth { hash, passcode = p }) passcode)
    >>= came (const (pure Page))


run :: Env -> NoodleOS a -> IO a
run env act = runNoodleOS env act >>= either (fail . show) pure


-- | A link to something under the test folder, kept.
linkTo :: Env -> FilePath -> FileType -> SharedLinkType -> Maybe Text -> IO SharedLink
linkTo env path content linkType passcode = do
  link <- createSharedLink defaultFileInfo { path = AbsPath (root </> path), content } tid linkType True (SharedLinkPasscode <$> passcode)
  link <$ addSharedLink link env.sharedLinkPool


-- | share/ (a.txt, sub/b.txt), share-private/c.txt and secret.txt.
withFiles :: IO a -> IO a
withFiles act = do
  removePathForcibly root
  for_ [("share/a.txt", "aaa"), ("share/sub/b.txt", "bbb"), ("share-private/c.txt", "ccc"), ("secret.txt", "sss")] \(path, said) -> do
    createDirectoryIfMissing True (root </> (reverse . drop 1 . dropWhile (/= '/') . reverse) path)
    writeFile (root </> path) said
  act `finally` removePathForcibly root


spec :: Spec
spec = around_ withFiles $ describe "Share links, as they're served" do
  it "a link to a folder gives what's in the folder, and nothing beside or above it" do
    env  <- defaultEnv
    link <- linkTo env "share" Dir Indefinite Nothing
    sid  <- run env ((.sessionId) <$> Session.newSession)
    file env (sid, Nothing) link "share%2Fa.txt"      `shouldReturn` Bytes "aaa"
    file env (sid, Nothing) link "share%2Fsub%2Fb.txt" `shouldReturn` Bytes "bbb"
    -- Not what's next to it, whatever its name starts with; nor what a ".." reaches.
    for_ ["secret.txt", "share-private%2Fc.txt", "share%2F..%2Fsecret.txt", "share%2Fsub%2F..%2F..%2Fsecret.txt", "..%2F..%2Fetc%2Fpasswd"] \path ->
      file env (sid, Nothing) link path >>= (`shouldSatisfy` \case { Refused _ -> True; _ -> False })

  it "a link to one file gives that file and no other" do
    env  <- defaultEnv
    link <- linkTo env "share/a.txt" Regular Indefinite Nothing
    sid  <- run env ((.sessionId) <$> Session.newSession)
    file env (sid, Nothing) link "share%2Fa.txt" `shouldReturn` Bytes "aaa"
    file env (sid, Nothing) link "share%2Fsub%2Fb.txt" >>= (`shouldSatisfy` \case { Refused _ -> True; _ -> False })

  it "behind a passcode, a link gives nothing until the passcode is given, and then only to the browser that gave it" do
    env  <- defaultEnv
    link <- linkTo env "share" Dir Indefinite (Just "open sesame")
    mine   <- run env ((.sessionId) <$> Session.newSession)
    theirs <- run env ((.sessionId) <$> Session.newSession)
    let SharedLinkHash hash = link.hash
        toAuth = SentTo ("/s/auth?hash=" <> txt_encode hash) Nothing
    file env (mine, Nothing) link "share%2Fa.txt" `shouldReturn` toAuth
    open env mine link Nothing         `shouldReturn` Page      -- asked for the passcode
    open env mine link (Just "wrong")  `shouldReturn` Page      -- asked again
    file env (mine, Nothing) link "share%2Fa.txt" `shouldReturn` toAuth
    SentTo back (Just permit) <- open env mine link (Just "open sesame")
    back `shouldBe` "/s/" <> txt_encode hash
    file env (mine, Just permit) link "share%2Fa.txt" `shouldReturn` Bytes "aaa"
    -- The permit is that browser's: copied to another, it opens nothing. Nor does it open another link.
    file env (theirs, Just permit) link "share%2Fa.txt" `shouldReturn` toAuth
    other <- linkTo env "share-private" Dir Indefinite (Just "another")
    let SharedLinkHash otherHash = other.hash
    file env (mine, Just permit) other "share-private%2Fc.txt" `shouldReturn` SentTo ("/s/auth?hash=" <> txt_encode otherHash) Nothing

  it "a link that's revoked, or past its time, gives nothing" do
    env  <- defaultEnv
    sid  <- run env ((.sessionId) <$> Session.newSession)
    link <- linkTo env "share" Dir Indefinite Nothing
    revokeSharedLink link.hash env.sharedLinkPool
    file env (sid, Nothing) link "share%2Fa.txt" `shouldReturn` Refused 403
    now  <- time_now
    past <- linkTo env "share" Dir (Expiry (time_add (-60) now)) Nothing
    file env (sid, Nothing) past "share%2Fa.txt" `shouldReturn` Refused 404

  it "a link for one use is used by opening it: its file goes to whoever opened it, and to nobody after" do
    env  <- defaultEnv
    link <- linkTo env "share/a.txt" Regular SingleUse Nothing
    first  <- run env ((.sessionId) <$> Session.newSession)
    second <- run env ((.sessionId) <$> Session.newSession)
    -- (Not by asking for the file without opening the link: that would be any number of uses.)
    let SharedLinkHash hash = link.hash
    file env (second, Nothing) link "share%2Fa.txt" `shouldReturn` SentTo ("/s/auth?hash=" <> txt_encode hash) Nothing
    SentTo _ (Just permit) <- open env first link Nothing
    file env (first, Just permit) link "share%2Fa.txt" `shouldReturn` Bytes "aaa"
    open env second link Nothing `shouldReturn` Page            -- told it's been used
    file env (second, Nothing) link "share%2Fa.txt" >>= (`shouldSatisfy` \case { Refused _ -> True; _ -> False })
