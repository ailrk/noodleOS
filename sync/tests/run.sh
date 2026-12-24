#!/bin/sh
# End-to-end tests: the real program against a stand-in for the server
# (tests/server.py), each side a throwaway folder.
# usage: sh tests/run.sh path/to/noodle-sync
#
# It runs on Linux, macOS and Windows (under Git's sh there): what the systems
# do differently is done through Python, which they all have (PYTHON names it
# where it isn't `python3`), and what Windows can't hold (names with \ or a
# tab in them, links, a file that's its owner's only) is passed over there.
set -eu

PY=${PYTHON:-python3}
case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) WINDOWS=1 ;; *) WINDOWS= ;; esac

NS=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
HERE=$(cd "$(dirname "$0")" && pwd)
T=$(mktemp -d "${TMPDIR:-/tmp}/noodle-sync-test.XXXXXX")
PORT=${NOODLE_SYNC_TEST_PORT:-23991}
URL=http://127.0.0.1:$PORT
pass=0
trap 'kill $SERVER 2>/dev/null; [ -n "${RUNNER:-}" ] && kill $RUNNER 2>/dev/null; rm -rf "$T"' EXIT

ok()   { pass=$((pass + 1)); printf '  ok   %s\n' "$1"; }
fail() { printf '  FAIL %s\n' "$1"; [ -f "$T/out" ] && sed 's/^/       | /' "$T/out"; exit 1; }
# the program, on the folder here; what it says is kept in $T/out
ns()   { "$NS" "$@" > "$T/out" 2>&1; }
once() { ns once "$T/here" || fail "once: $1"; }
ask()  { curl -s -X POST "$URL/test/$1" > /dev/null; }
# both sides hold the same files, with the same bytes
sums() { "$PY" "$HERE/tree.py" sums "$1"; }
dirs() { "$PY" "$HERE/tree.py" dirs "$1"; }
# a file's time set (seconds since 1970), and what it's allowed to whoever isn't its owner
# (to the millisecond, as whole numbers: a time with a fraction isn't kept exactly as one)
at()   { "$PY" -c 'import os, sys; t = round(float(sys.argv[1]) * 1000) * 1000000; os.utime(sys.argv[2], ns=(t, t))' "$1" "$2"; }
mode() { "$PY" -c 'import os, stat, sys; print(oct(stat.S_IMODE(os.stat(sys.argv[1]).st_mode))[2:])' "$1"; }
same() { [ "$(sums "$T/here")" = "$(sums "$T/there")" ] && [ "$(dirs "$T/here")" = "$(dirs "$T/there")" ] || fail "the two sides differ: $1"; }
said() { grep -q "$1" "$T/out" || fail "expected it to say: $1"; }
quiet() { [ ! -s "$T/out" ] || fail "expected nothing to be done: $1"; }
# wait (5 s at most) until a command holds
until_() { i=0; while ! eval "$1" 2>/dev/null; do i=$((i + 1)); [ $i -lt 100 ] || fail "waited for: $1"; sleep 0.05; done; }

mkdir "$T/here" "$T/there"
"$PY" "$HERE/server.py" "$T/there" "$PORT" secret &
SERVER=$!
until_ "curl -s -o /dev/null $URL/test/count"

if [ -z "$WINDOWS" ]; then
# --- the stand-in says what the server says, to the byte (tests/fixtures)
mkdir -p "$T/there/sub" "$T/there/odd"
printf 'hello' > "$T/there/a.txt"; : > "$T/there/empty"; printf 'deep' > "$T/there/sub/b c.txt"
printf 'x' > "$T/there/odd/back\\slash"; printf 'x' > "$T/there/odd/tab	name"; printf 'xy' > "$T/there/odd/new
line"; printf 'xyz' > "$T/there/odd/ünï ☃"
# (Every file's time set, whatever is in its name: one has a line's end in it.)
"$PY" -c 'import os, sys
for folder, _, files in os.walk(sys.argv[1]):
    for name in files: os.utime(os.path.join(folder, name), ns=(1700000000123000000, 1700000000123000000))' "$T/there"; at 1700000001 "$T/there/sub/b c.txt"
curl -s -H "Authorization: Bearer secret" "$URL/sync/tree" | LC_ALL=C sort > "$T/tree"
cmp -s "$T/tree" "$HERE/fixtures/tree.golden" || { diff "$T/tree" "$HERE/fixtures/tree.golden" | cat -v; fail "the stand-in's listing isn't the server's"; }
rm -r "$T/there/sub" "$T/there/odd" "$T/there/a.txt" "$T/there/empty"
fi
ok "the stand-in server lists a folder as the real one does"

# --- init
if "$NS" init "$URL" wrong "$T/here" > "$T/out" 2>&1; then fail "a wrong token is refused"; fi
said "doesn't know that token"
if "$NS" init "not-an-address" secret "$T/here" > "$T/out" 2>&1; then fail "what isn't an address is refused"; fi
ns init "$URL" secret "$T/here" || fail "init"
if [ -z "$WINDOWS" ]; then
[ "$(mode "$T/here/.noodle-sync/config")" = 600 ] || fail "the token's file is its owner's only"
[ "$(mode "$T/here/.noodle-sync/auth")" = 600 ] || fail "the token as curl is handed it is its owner's only"
fi
if "$NS" once "$T/there" > "$T/out" 2>&1; then fail "a folder that isn't a synced one is refused"; fi
ok "init"

# --- the first time: what's on each side goes to the other
mkdir -p "$T/there/docs/deep" "$T/here/mine/sub"
printf 'from there\n' > "$T/there/docs/a.txt"
printf 'deep\n' > "$T/there/docs/deep/b c.txt"
head -c 300000 /dev/urandom > "$T/there/big.bin"
printf 'from here\n' > "$T/here/mine/sub/x.txt"
: > "$T/here/empty.txt"
mkdir "$T/here/empty-dir" "$T/there/empty-there"
ns status "$T/here" || fail "status"
said "download      big.bin"; said "upload        mine/sub/x.txt"; said "mkdir-local   empty-there"
[ ! -e "$T/here/big.bin" ] || fail "status does nothing"
once "the first time"
same "after the first time"
once "again"; quiet "the second time"
ok "the first time, both ways (and folders, an empty file, a name with a space)"

# --- changes follow, either way
printf 'changed here\n' >> "$T/here/docs/a.txt"
printf 'changed there, and longer\n' >> "$T/there/mine/sub/x.txt"
printf 'new\n' > "$T/here/docs/new.txt"
once "changes"; said "sent      docs/a.txt"; said "fetched   mine/sub/x.txt"
same "after changes"
ok "a change on either side"

# --- removals follow, either way
rm "$T/here/docs/new.txt" "$T/there/big.bin"
rm -r "$T/here/mine" "$T/there/docs/deep"
once "removals"
same "after removals"
[ ! -e "$T/there/mine" ] && [ ! -e "$T/here/docs/deep" ] && [ ! -e "$T/here/big.bin" ] || fail "what was removed is gone on both sides"
once "again"; quiet "after removals"
ok "a removal on either side (files, and folders with what's in them)"

# --- both changed: nothing is lost
printf 'mine\n' > "$T/here/docs/a.txt"
printf 'theirs, longer\n' > "$T/there/docs/a.txt"
once "a conflict"; said "kept as"
[ "$(cat "$T/here/docs/a.txt")" = "theirs, longer" ] || fail "what's there takes the place"
grep -rqx mine "$T/here/docs" || fail "what was here is kept beside it"
once "the copy is sent"; same "after a conflict"
[ "$(ls "$T/there/docs" | wc -l)" = 2 ] || fail "both are on both sides"
ok "changed on both sides: both are kept"

# --- both changed to the same thing: no conflict
printf 'the same on both\n' > "$T/here/same.txt"
sleep 0.02
printf 'the same on both\n' > "$T/there/same.txt"
once "the same on both"
[ "$(ls "$T/here" | grep -c same)" = 1 ] || fail "the same bytes on both sides aren't a conflict"
once "again"; quiet "after the same on both"
ok "the same change on both sides is no conflict"

# --- removed on one side, changed on the other: what's left is kept
printf 'v1\n' > "$T/here/keep.txt"; once "keep"
rm "$T/here/keep.txt"; printf 'v2, changed there\n' > "$T/there/keep.txt"
once "removed here, changed there"
[ "$(cat "$T/here/keep.txt")" = "v2, changed there" ] || fail "what was changed comes back"
rm "$T/there/keep.txt"; printf 'v3, changed here\n' > "$T/here/keep.txt"
once "removed there, changed here"
[ "$(cat "$T/there/keep.txt")" = "v3, changed here" ] || fail "what was changed is sent again"
ok "removed on one side and changed on the other: the change is kept"

# --- a folder removed here while a file was added to it there
mkdir "$T/here/proj"; printf 'old\n' > "$T/here/proj/old.txt"; once "proj"
rm -r "$T/here/proj"; printf 'added meanwhile\n' > "$T/there/proj/added.txt"
once "a folder removed, a file added in it"
[ -f "$T/here/proj/added.txt" ] && [ ! -e "$T/there/proj/old.txt" ] || fail "the new file is kept, the old one goes"
same "after a folder removed and added to"
ok "a folder removed on one side isn't taken from under what was added on the other"

# --- a file here where a folder is there
printf 'a file\n' > "$T/here/thing"; mkdir "$T/there/thing"; printf 'inside\n' > "$T/there/thing/in.txt"
once "a file and a folder"; once "settle"; once "settle"
[ -d "$T/here/thing" ] && [ -f "$T/here/thing/in.txt" ] || fail "the folder is here"
grep -rqx 'a file' "$T/here" || fail "the file is kept beside it"
same "after a file and a folder of one name"
ok "a file on one side and a folder on the other, of one name"

# --- a file made a folder on one side, a folder made a file on the other (nothing else changed)
printf 'was a file\n' > "$T/here/turns"; mkdir "$T/here/turned"; printf 'in it\n' > "$T/here/turned/in.txt"
once "turns"; same "before turning"
rm "$T/here/turns"; mkdir "$T/here/turns"; printf 'now in a folder\n' > "$T/here/turns/f.txt"
rm -r "$T/there/turned"; printf 'now a file\n' > "$T/there/turned"
ns once "$T/here" || true; ns once "$T/here" || true; once "settled"
[ -f "$T/there/turns/f.txt" ] && [ "$(cat "$T/here/turned")" = "now a file" ] || fail "each became what the other side made it"
same "after a file became a folder and a folder a file"
[ -z "$(find "$T/here" "$T/there" -name '*conflict*' -newer "$T/here/turns")" ] || fail "nothing was in conflict: only one side changed each"
once "again"; quiet "after turning"
ok "a file turned into a folder, a folder into a file: the other side follows"

# --- what isn't synced
[ -n "$WINDOWS" ] || ln -s /etc/hostname "$T/here/a-link"
printf 'half\n' > "$T/here/.something.noodle-part"
once "what isn't synced"; quiet "links and half-fetched files"
[ ! -e "$T/there/a-link" ] && [ ! -e "$T/there/.noodle-sync" ] || fail "links and the folder's own settings stay here"
rm -f "$T/here/a-link"
printf 'old\n' > "$T/here/.left-behind.noodle-part"; at "$("$PY" -c 'import time; print(time.time() - 7200)')" "$T/here/.left-behind.noodle-part"
once "left behind"
[ -e "$T/here/.something.noodle-part" ] && [ ! -e "$T/here/.left-behind.noodle-part" ] || fail "a half-fetched file nobody is writing goes; one just written stays"
rm "$T/here/.something.noodle-part"
ok "links, half-fetched files and the folder's settings stay where they are"

# --- names
mkdir -p "$T/here/odd"
printf 'x\n' > "$T/here/odd/ünï cødé ☃"
# (Names Windows doesn't keep: a tab, a backslash, a question mark.)
if [ -z "$WINDOWS" ]; then printf 'x\n' > "$T/here/odd/tab	and space"; printf 'x\n' > "$T/here/odd/back\\slash"; printf 'x\n' > "$T/here/odd/100% & more?.txt"; fi
printf 'x\n' > "$T/here/odd/100% & more.txt"; printf 'x\n' > "$T/here/odd/#hash+plus"
once "odd names"; same "after odd names"
once "again"; quiet "after odd names"
ok "names with tabs, backslashes, percent signs and other letters"

# --- when things go wrong
head -c 200000 /dev/urandom > "$T/there/cut.bin"
ask "cut?n=1"
if ns once "$T/here"; then fail "a file cut off isn't taken for the file"; fi
said "not done"; [ ! -e "$T/here/cut.bin" ] || fail "half a file isn't put in place"
[ -z "$(find "$T/here" -name '*.noodle-part')" ] || fail "nothing half-fetched is left lying"
once "the next time"; same "after a file was cut off"
printf 'will fail\n' > "$T/here/fails.txt"
ask "fail?n=1"
if ns once "$T/here"; then fail "a refused request is said"; fi
once "the next time"; same "after a request failed"
ok "a file cut off, a request refused: tried again, nothing half done"

printf 'v1\n' > "$T/here/race.txt"; once "race"
printf 'v2 here\n' > "$T/here/race.txt"
cp "$T/here/.noodle-sync/base" "$T/base"
# (as if it changed there after the look: what's there isn't what's believed)
printf 'v2 there, changed after the look\n' > "$T/there/race.txt"
"$NS" status "$T/here" > /dev/null
once "changed there meanwhile"
grep -rqx 'v2 here' "$T/here" && grep -rq 'v2 there' "$T/here" || fail "neither is lost"
ok "changed there between the look and the write: not written over"

# --- chunks, and connections that are kept
ask "chunked?on=1"
head -c 150000 /dev/urandom > "$T/there/chunked.bin"; printf 'tiny\n' > "$T/there/tiny.txt"
once "in chunks"; same "after files in chunks"
ask "chunked?on=0"
before=$(curl -s "$URL/test/count" | cut -d' ' -f2)
mkdir "$T/there/many"; for i in $(seq 1 60); do printf 'file %s\n' "$i" > "$T/there/many/f$i"; done
once "many"; same "after many"
after=$(curl -s "$URL/test/count" | cut -d' ' -f2)
[ $((after - before)) -le 12 ] || fail "60 files over at most a connection a thread (it made $((after - before)))"
for i in $(seq 1 30); do printf 'up %s\n' "$i" > "$T/here/many/u$i"; done
rm "$T/here/many/f1" "$T/here/many/f2"
once "many, the other way"; same "after many, the other way"
ok "files in chunks; many files over few connections, several at once"

# --- run: keeps at it
"$NS" run "$T/here" > "$T/run.log" 2>&1 &
RUNNER=$!
sleep 0.5
printf 'while running, here\n' > "$T/here/live-here.txt"
until_ "[ -f '$T/there/live-here.txt' ]"
printf 'while running, there\n' > "$T/there/live-there.txt"; ask changed
until_ "[ -f '$T/here/live-there.txt' ]"
mkdir -p "$T/here/live/dir"; printf 'in a new folder\n' > "$T/here/live/dir/f.txt"
until_ "[ -f '$T/there/live/dir/f.txt' ]"
rm "$T/there/live-here.txt"; ask changed
until_ "[ ! -e '$T/here/live-here.txt' ]"
ok "run: a change on either side is followed"

ask hangup
sleep 0.2
printf 'after the server let go\n' > "$T/here/after-hangup.txt"
until_ "[ -f '$T/there/after-hangup.txt' ]"
ok "run: goes on after its connections were let go of"

kill $SERVER; wait $SERVER 2>/dev/null || true
printf 'while the server was away\n' > "$T/here/offline.txt"
sleep 1
"$PY" "$HERE/server.py" "$T/there" "$PORT" secret &
SERVER=$!
until_ "[ -f '$T/there/offline.txt' ]"
grep -q "isn't reached" "$T/run.log" && grep -q "there again" "$T/run.log" || fail "says the server went and came back"
kill $RUNNER; wait $RUNNER 2>/dev/null || true; RUNNER=
same "at the end"
ok "run: waits for a server that went away, and catches up"

printf '%s passed\n' "$pass"
