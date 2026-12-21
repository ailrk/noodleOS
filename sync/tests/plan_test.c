/*
 * Tests for what decides (sync_plan.c) and what's written down
 * (sync_state.c): each case is a path as it is here, there, and in the
 * base, and what's to be done about it.
 */

#include "sync/sync.h"
#include "os/os.h"

global u32 g_failed;

#define Check(c, ...) do { if (!(c)) { g_failed++; OS_EPrintF("FAILED %s:%d: ", __FILE__, __LINE__); OS_EPrintF(__VA_ARGS__); OS_EPrintF("\n"); } } while (0)

internal SyncStat F(u64 size, u64 mtime) { SyncStat s = { Sync_File, size, mtime }; return s; }
internal SyncStat D(void)                { SyncStat s = { Sync_Dir, 0, 0 }; return s; }
internal SyncStat N(void)                { SyncStat s = { Sync_None, 0, 0 }; return s; }

/* one path: what's to be done */
internal SyncActKind one(Arena *arena, SyncStat l, SyncStat r, b32 has_base, SyncStat bl, SyncStat br) {
    SyncItem     li = { Str8Lit("p"), l }, ri = { Str8Lit("p"), r };
    SyncBaseItem bi = { Str8Lit("p"), bl, br };
    SyncTree local  = { &li, l.kind != Sync_None };
    SyncTree remote = { &ri, r.kind != Sync_None };
    SyncBase base   = { &bi, has_base };
    SyncPlan plan = Sync_Plan(arena, local, remote, base);
    return plan.count == 1 ? plan.v[0].kind : (SyncActKind)-1;
}

#define Expect(want, ...) do { SyncActKind got_ = one(arena, __VA_ARGS__); Check(got_ == (want), "wanted %s, got %s", SyncActName(want), SyncActName(got_)); } while (0)

internal void test_one_path(Arena *arena) {
    SyncStat a = F(10, 100), b = F(12, 200), c = F(15, 300), a2 = F(10, 150);

    /* nothing changed */
    Expect(SyncAct_Keep,         a, b, b_true, a, b);
    Expect(SyncAct_Keep,         D(), D(), b_true, D(), D());

    /* new on one side */
    Expect(SyncAct_Upload,       a, N(), b_false, N(), N());
    Expect(SyncAct_Download,     N(), b, b_false, N(), N());
    Expect(SyncAct_MkdirRemote,  D(), N(), b_false, N(), N());
    Expect(SyncAct_MkdirLocal,   N(), D(), b_false, N(), N());

    /* changed on one side */
    Expect(SyncAct_Upload,       c, b, b_true, a, b);
    Expect(SyncAct_Download,     a, c, b_true, a, b);

    /* deleted on one side */
    Expect(SyncAct_DeleteRemote, N(), b, b_true, a, b);
    Expect(SyncAct_DeleteLocal,  a, N(), b_true, a, b);
    Expect(SyncAct_DeleteRemote, N(), D(), b_true, D(), D());
    Expect(SyncAct_DeleteLocal,  D(), N(), b_true, D(), D());

    /* gone on both */
    Expect(SyncAct_Forget,       N(), N(), b_true, a, b);

    /* there on both and never seen: a look decides (same size), or nothing is lost (not) */
    Expect(SyncAct_Adopt,        a, a2, b_false, N(), N());
    Expect(SyncAct_Conflict,     a, b, b_false, N(), N());
    Expect(SyncAct_Adopt,        D(), D(), b_false, N(), N());

    /* changed on both */
    Expect(SyncAct_Conflict,     c, F(16, 400), b_true, a, b);
    Expect(SyncAct_Conflict,     D(), b, b_false, N(), N());
    Expect(SyncAct_Conflict,     a, D(), b_false, N(), N());

    /* deleted on one side, changed on the other: what's left is kept */
    Expect(SyncAct_Download,     N(), c, b_true, a, b);
    Expect(SyncAct_Upload,       c, N(), b_true, a, b);
}

internal SyncActKind act_of(SyncPlan plan, char const *path) {
    for (u32 i = 0; i < plan.count; i++) if (Str8Match(plan.v[i].path, Str8C(path))) return plan.v[i].kind;
    return (SyncActKind)-1;
}

internal void test_folders(Arena *arena) {
    /* A folder removed here, with a file added there under it meanwhile: the
     * file is fetched, so the folder is made again here and not removed there. */
    SyncItem     remote_v[] = { { Str8Lit("d"), D() }, { Str8Lit("d/new"), F(1, 1) }, { Str8Lit("d/old"), F(2, 2) } };
    SyncBaseItem base_v[]   = { { Str8Lit("d"), D(), D() }, { Str8Lit("d/old"), F(2, 2), F(2, 2) } };
    SyncTree local = {0}, remote = { remote_v, 3 };
    SyncBase base  = { base_v, 2 };
    SyncPlan plan  = Sync_Plan(arena, local, remote, base);
    Check(act_of(plan, "d") == SyncAct_MkdirLocal,       "d: %s", SyncActName(act_of(plan, "d")));
    Check(act_of(plan, "d/new") == SyncAct_Download,     "d/new: %s", SyncActName(act_of(plan, "d/new")));
    Check(act_of(plan, "d/old") == SyncAct_DeleteRemote, "d/old: %s", SyncActName(act_of(plan, "d/old")));

    /* The same with nothing new there: the folder and what's in it go. */
    remote.v = (SyncItem[]){ { Str8Lit("d"), D() }, { Str8Lit("d/old"), F(2, 2) } };
    remote.count = 2;
    plan = Sync_Plan(arena, local, remote, base);
    Check(act_of(plan, "d") == SyncAct_DeleteRemote && act_of(plan, "d/old") == SyncAct_DeleteRemote, "a folder gone here goes there");
}

internal void test_order(Arena *arena) {
    /* What's under a folder comes right after it, before its neighbours. */
    SyncItem v[] = { { Str8Lit("a.txt"), F(1, 1) }, { Str8Lit("a/b"), F(1, 1) }, { Str8Lit("a"), D() }, { Str8Lit("a b"), F(1, 1) } };
    SyncTree tree = { v, 4 };
    Sync_SortTree(tree);
    Check(Str8Match(v[0].path, Str8Lit("a")) && Str8Match(v[1].path, Str8Lit("a/b")), "a, a/b first: got %.*s, %.*s", Str8Expand(v[0].path), Str8Expand(v[1].path));
    SyncTree none = {0};
    SyncBase base = {0};
    SyncPlan plan = Sync_Plan(arena, tree, none, base);
    Check(plan.count == 4 && plan.v[0].kind == SyncAct_MkdirRemote && plan.v[1].kind == SyncAct_Upload, "a folder is made before what's in it is sent");
}

internal void test_written(Arena *arena) {
    String8 odd = Str8Lit("a\tb\\c\nd/e f");
    Check(Str8Match(Sync_PathUnescape(arena, Sync_PathEscape(arena, odd)), odd), "a path comes back as it went");
    SyncItem item;
    Check(Sync_ParseEntry(arena, Str8Lit("F\t12\t1797846166636\tnew/deeper/c.txt"), &item)
          && item.st.kind == Sync_File && item.st.size == 12 && item.st.mtime == 1797846166636ULL
          && Str8Match(item.path, Str8Lit("new/deeper/c.txt")), "a file's line");
    Check(Sync_ParseEntry(arena, Str8Lit("D\t0\t0\tsub"), &item) && item.st.kind == Sync_Dir, "a folder's line");
    Check(!Sync_ParseEntry(arena, Str8Lit("nonsense"), &item) && !Sync_ParseEntry(arena, Str8Lit(""), &item), "what isn't a line");

    SyncBaseItem v[] = { { Str8Lit("a"), D(), D() }, { odd, F(3, 4), F(5, 6) } };
    SyncBase base = { v, 2 };
    String8 file = Str8Lit("/tmp/noodle-sync-plan-test.base");
    Check(Sync_BaseSave(file, base), "the base is written");
    SyncBase back = Sync_BaseLoad(arena, file);
    Check(back.count == 2 && Str8Match(back.v[1].path, odd) && back.v[1].local.size == 3 && back.v[1].remote.mtime == 6
          && back.v[0].local.kind == Sync_Dir, "the base comes back as it went");
    OS_Remove(file);
}

internal void test_addresses(Arena *arena) {
    Http h;
    Check(Http_Open(arena, Str8Lit("http://files.example:8080/noodle/"), Str8Lit("t"), Str8Lit("/own"), &h)
          && !h.tls && Str8Match(h.host, Str8Lit("files.example")) && h.port == 8080 && Str8Match(h.prefix, Str8Lit("/noodle"))
          && Str8Match(h.base, Str8Lit("http://files.example:8080/noodle")), "an address with a port and a path");
    Check(Http_Open(arena, Str8Lit("https://files.example"), Str8Lit("t"), Str8Lit("/own"), &h)
          && h.tls && h.port == 443 && h.prefix.size == 0, "https, by its usual port");
    Check(Http_Open(arena, Str8Lit("http://localhost"), Str8Lit("t"), Str8Lit("/own"), &h) && h.port == 80, "http, by its usual port");
    Check(!Http_Open(arena, Str8Lit("ftp://x"), Str8Lit("t"), Str8Lit("/own"), &h) && !Http_Open(arena, Str8Lit("localhost:80"), Str8Lit("t"), Str8Lit("/own"), &h)
          && !Http_Open(arena, Str8Lit("http://"), Str8Lit("t"), Str8Lit("/own"), &h), "what isn't an address");
    Check(Str8Match(Http_Escape(arena, Str8Lit("a b/c&d=e?f#g%h+\xc3\xbc")), Str8Lit("a%20b/c%26d%3De%3Ff%23g%25h%2B%C3%BC")), "a path written for a query: %.*s",
          Str8Expand(Http_Escape(arena, Str8Lit("a b/c&d=e?f#g%h+\xc3\xbc"))));
}

/* The server's own words (tests/fixtures): each line is read, and written
 * again as the program writes paths, to the byte. */
internal void test_golden(Arena *arena) {
    String8 text = OS_FileRead(arena, Str8Lit("tests/fixtures/tree.golden"));
    Check(text.size > 0, "tests/fixtures/tree.golden is there (run from sync/)");
    SyncTree tree = Sync_ParseTree(arena, text);
    Check(tree.count == 9, "nine entries, got %u", tree.count);
    u32 lines = 0;
    b32 tab = b_false, newline = b_false, backslash = b_false;
    for (String8 rest = text; rest.size;) {
        String8 line = Str8Eat(&rest, '\n');
        SyncItem item;
        if (!line.size) continue;
        lines++;
        Check(Sync_ParseEntry(arena, line, &item), "a line that isn't read: %.*s", Str8Expand(line));
        String8 again = Str8F(arena, "%s\t%llu\t%llu\t%.*s", item.st.kind == Sync_Dir ? "D" : "F",
                              (unsigned long long)item.st.size, (unsigned long long)item.st.mtime, Str8Expand(Sync_PathEscape(arena, item.path)));
        Check(Str8Match(again, line), "read and written again it's another: %.*s", Str8Expand(again));
        tab       |= Str8Match(item.path, Str8Lit("odd/tab\tname"));
        newline   |= Str8Match(item.path, Str8Lit("odd/new\nline"));
        backslash |= Str8Match(item.path, Str8Lit("odd/back\\slash"));
        if (Str8Match(item.path, Str8Lit("sub/b c.txt"))) Check(item.st.size == 4 && item.st.mtime == 1700000001000ULL, "a file's size and time");
    }
    Check(lines == 9 && tab && newline && backslash, "the names with a tab, a new line and a backslash are read as they are");
}

int main(void) {
    Arena *arena = ArenaAlloc(MB(64));
    test_golden(arena);
    test_addresses(arena);
    test_one_path(arena);
    test_folders(arena);
    test_order(arena);
    test_written(arena);
    if (g_failed) { OS_EPrintF("%u failed\n", g_failed); return 1; }
    OS_PrintF("the plan and the state: all passed\n");
    return 0;
}
