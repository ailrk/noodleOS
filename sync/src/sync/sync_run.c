#include "sync.h"
#include "../os/os.h"

/* ------------------------------------------------------------------ */
/* the folder's settings                                               */
/* ------------------------------------------------------------------ */

internal String8 in_sync_dir(Arena *arena, String8 root, char const *name) {
    return Str8F(arena, "%.*s/" SYNC_DIR "/%s", Str8Expand(root), name);
}

b32 Sync_ConfigWrite(String8 root, String8 url, String8 token) {
    ArenaTemp scratch = ScratchGet(0, 0);
    String8 own = Str8F(scratch.arena, "%.*s/" SYNC_DIR, Str8Expand(root));
    b32 ok = OS_MakeDirs(own)
          && OS_FileWrite(in_sync_dir(scratch.arena, root, "config"),
                          Str8F(scratch.arena, "url\t%.*s\ntoken\t%.*s\n", Str8Expand(url), Str8Expand(token)))
          && Http_AuthWrite(own, token);
    ScratchRelease(scratch);
    return ok;
}

b32 Sync_ConfigRead(Arena *arena, String8 root, SyncCtx *out) {
    String8 text = OS_FileRead(arena, in_sync_dir(arena, root, "config"));
    String8 url = {0}, token = {0};
    while (text.size) {
        String8 line = Str8Eat(&text, '\n');
        String8 key  = Str8Eat(&line, '\t');
        if (Str8Match(key, Str8Lit("url")))   url   = Str8Trim(line);
        if (Str8Match(key, Str8Lit("token"))) token = Str8Trim(line);
    }
    SyncCtx ctx = {0};
    ctx.root   = Str8Copy(arena, root);
    ctx.device = OS_HostName(arena);
    String8 own = Str8F(arena, "%.*s/" SYNC_DIR, Str8Expand(root));
    if (!url.size || !token.size || !Http_Open(arena, url, token, own, &ctx.http)) return b_false;
    *out = ctx;
    return b_true;
}

/* ------------------------------------------------------------------ */
/* what's here                                                         */
/* ------------------------------------------------------------------ */

internal SyncStat stat_of(OS_Stat st) {
    SyncStat s = {0};
    if (st.kind == OS_Kind_Dir) s.kind = Sync_Dir;
    if (st.kind == OS_Kind_File) { s.kind = Sync_File; s.size = st.size; s.mtime = st.mtime_ms; }
    return s;
}

/* not synced, on either side: the folder's own settings, and files half fetched */
internal b32 is_ours(String8 path) {
    String8 part = Str8Lit(SYNC_PART), dir = Str8Lit(SYNC_DIR);
    if (Str8HasPrefix(path, dir) && (path.size == dir.size || path.str[dir.size] == '/')) return b_true;
    return path.size >= part.size && Str8Match(Str8Suffix(path, part.size), part);
}

#define PART_STALE_MS (60 * 60 * 1000)

/* A file half fetched that nothing has written to for an hour was left by a
 * run that was stopped: nothing will finish it, and it goes. */
internal void forget_stale_part(Arena *arena, String8 root, String8 path) {
    String8 part = Str8Lit(SYNC_PART);
    if (path.size < part.size || !Str8Match(Str8Suffix(path, part.size), part)) return;
    String8 full = Str8F(arena, "%.*s/%.*s", Str8Expand(root), Str8Expand(path));
    OS_Stat st   = OS_StatPath(full);
    if (st.kind == OS_Kind_File && st.mtime_ms + PART_STALE_MS < OS_TimeUnixMs()) OS_Remove(full);
}

typedef struct { Arena *arena; SyncItem *v; u32 count, cap; struct OS_Watch *watch; } Scan;

internal void scan_push(Scan *s, String8 path, SyncStat st) {
    if (s->count == s->cap) {
        u32 cap = s->cap ? s->cap * 2 : 256;
        SyncItem *v = PushArray(s->arena, SyncItem, cap);
        if (s->count) MemCopy(v, s->v, sizeof(SyncItem) * s->count);
        s->v = v; s->cap = cap;
    }
    s->v[s->count].path = path;
    s->v[s->count].st   = st;
    s->count++;
}

/* `rel`: the folder from the root ("" for the root itself) */
internal void scan_dir(Scan *s, String8 root, String8 rel) {
    String8 dir = rel.size ? Str8F(s->arena, "%.*s/%.*s", Str8Expand(root), Str8Expand(rel)) : root;
    if (s->watch) OS_WatchDir(s->watch, dir);
    OS_DirEntries es = OS_DirList(s->arena, dir);
    for (u32 i = 0; i < es.count; i++) {
        String8 path = rel.size ? Str8F(s->arena, "%.*s/%.*s", Str8Expand(rel), Str8Expand(es.names[i])) : es.names[i];
        if (is_ours(path)) { forget_stale_part(s->arena, root, path); continue; }
        /* (links and the like aren't synced: where one leads is this machine's own affair) */
        if (es.kinds[i] == OS_Kind_Other) continue;
        SyncStat st = stat_of(OS_StatPath(Str8F(s->arena, "%.*s/%.*s", Str8Expand(root), Str8Expand(path))));
        if (st.kind == Sync_None) continue;
        scan_push(s, path, st);
        if (st.kind == Sync_Dir) scan_dir(s, root, path);
    }
}

SyncTree Sync_ScanLocal(Arena *arena, String8 root, struct OS_Watch *watch) {
    Scan s = {0};
    s.arena = arena;
    s.watch = watch;
    scan_dir(&s, root, Str8Lit(""));
    SyncTree tree = { s.v, s.count };
    Sync_SortTree(tree);
    return tree;
}

/* ------------------------------------------------------------------ */
/* doing what the plan says                                            */
/* ------------------------------------------------------------------ */

/* Whoever is doing the plan's work: the pass itself, and each of the
 * threads that fetch and send (each with an arena and a connection of its own). */
typedef struct {
    SyncCtx  *ctx;
    Arena    *arena;        /* gone when the work is over */
    HttpConn *conn;
    u32       done, failed;
} Pass;

/* what became of a path: what the base has for it from now on */
typedef struct { b32 has; SyncBaseItem item; } Outcome;

internal Outcome outcome_none(void) { Outcome o = {0}; return o; }

internal Outcome outcome_as_was(SyncAct *a) {
    Outcome o = { a->has_base, a->base };
    return o;
}

internal Outcome outcome_now(SyncAct *a, SyncStat local, SyncStat remote) {
    Outcome o = { b_true, { a->path, local, remote } };
    return o;
}

internal String8 here(Pass *p, String8 path) {
    return Str8F(p->arena, "%.*s/%.*s", Str8Expand(p->ctx->root), Str8Expand(path));
}

internal String8 there(Pass *p, char const *what, String8 path) {
    return Str8F(p->arena, "/sync/%s?path=%.*s", what, Str8Expand(Http_Escape(p->arena, path)));
}

/* what the server is told is believed to be there (its `if`) */
internal String8 believed(Pass *p, SyncStat st) {
    if (st.kind == Sync_None) return Str8Lit("none");
    if (st.kind == Sync_Dir)  return Str8Lit("dir");
    return Str8F(p->arena, "%llu-%llu", (unsigned long long)st.size, (unsigned long long)st.mtime);
}

internal SyncStat stat_here(Pass *p, String8 path) { return stat_of(OS_StatPath(here(p, path))); }

internal void say(Pass *p, char const *what, String8 path) {
    Unused(p);
    OS_PrintF("%-9s %.*s\n", what, Str8Expand(path));
}

internal Outcome fail(Pass *p, SyncAct *a, char const *why) {
    OS_EPrintF("not done  %.*s: %s\n", Str8Expand(a->path), why);
    p->failed++;
    return outcome_as_was(a);
}

/* where a file being fetched is until it's whole: beside where it goes */
internal String8 part_of(Pass *p, String8 path) {
    usize slash = Str8FindByteRev(path, '/');
    String8 dir  = slash == STR8_NOT_FOUND ? Str8Lit("") : Str8Prefix(path, slash + 1);
    String8 name = slash == STR8_NOT_FOUND ? path : Str8Skip(path, slash + 1);
    return Str8F(p->arena, "%.*s/%.*s.%.*s" SYNC_PART, Str8Expand(p->ctx->root), Str8Expand(dir), Str8Expand(name));
}

internal void make_parent(Pass *p, String8 path) {
    usize slash = Str8FindByteRev(path, '/');
    if (slash != STR8_NOT_FOUND) OS_MakeDirs(here(p, Str8Prefix(path, slash)));
}

/* fetch what's there to the part file; what was fetched is in *remote */
internal b32 fetch(Pass *p, SyncAct *a, SyncStat *remote) {
    make_parent(p, a->path);
    String8 part = part_of(p, a->path);
    HttpResponse res = Http_Do(p->arena, &p->ctx->http, p->conn, "GET", there(p, "file", a->path), Str8Lit(""), part);
    SyncItem got = {0};
    if (res.status == 200 && Sync_ParseEntry(p->arena, res.entry, &got) && got.st.kind == Sync_File
        && OS_StatPath(part).size == got.st.size) {
        *remote = got.st;
        return b_true;
    }
    OS_Remove(part);
    return b_false;
}

/* what's here hasn't been touched since it was looked at */
internal b32 unchanged_here(Pass *p, SyncAct *a) { return SyncStatSame(stat_here(p, a->path), a->local); }

internal Outcome do_download(Pass *p, SyncAct *a) {
    SyncStat remote;
    if (!fetch(p, a, &remote)) return fail(p, a, "couldn't be fetched");
    if (!unchanged_here(p, a) || !OS_Rename(part_of(p, a->path), here(p, a->path))) {
        OS_Remove(part_of(p, a->path));
        return fail(p, a, "changed here meanwhile");
    }
    say(p, "fetched", a->path);
    p->done++;
    return outcome_now(a, stat_here(p, a->path), remote);
}

internal Outcome do_upload(Pass *p, SyncAct *a) {
    String8 path = Str8F(p->arena, "%.*s&if=%.*s", Str8Expand(there(p, "file", a->path)), Str8Expand(believed(p, a->remote)));
    HttpResponse res = Http_Do(p->arena, &p->ctx->http, p->conn, "PUT", path, here(p, a->path), Str8Lit(""));
    SyncItem got = {0};
    if (res.status == 409) return fail(p, a, "changed there meanwhile");
    if (res.status != 200 || !Sync_ParseEntry(p->arena, Str8Trim(res.body), &got)) return fail(p, a, "couldn't be sent");
    /* (changed while it was sent: what's there isn't what's here now, and it's sent again) */
    if (!unchanged_here(p, a)) return fail(p, a, "changed here while it was sent");
    say(p, "sent", a->path);
    p->done++;
    return outcome_now(a, a->local, got.st);
}

/* what's here is kept under another name: "notes (conflict, laptop, 2026-12-21 10.33.07).txt" */
internal b32 set_aside(Pass *p, SyncAct *a) {
    usize slash = Str8FindByteRev(a->path, '/');
    usize from  = slash == STR8_NOT_FOUND ? 0 : slash + 1;
    usize dot   = Str8FindByteRev(Str8Skip(a->path, from), '.');
    usize ext   = (dot == STR8_NOT_FOUND || dot == 0 || a->local.kind == Sync_Dir) ? a->path.size : from + dot;
    String8 aside = Str8F(p->arena, "%.*s (conflict, %.*s, %.*s)%.*s", Str8Expand(Str8Prefix(a->path, ext)),
                          Str8Expand(p->ctx->device), Str8Expand(OS_DateStamp(p->arena)), Str8Expand(Str8Skip(a->path, ext)));
    if (!OS_Rename(here(p, a->path), here(p, aside))) return b_false;
    say(p, "kept as", aside);
    return b_true;
}

internal b32 same_bytes(Pass *p, String8 x, String8 y) {
    i32 fx = OS_FileOpenRead(x), fy = OS_FileOpenRead(y);
    b32 same = fx >= 0 && fy >= 0;
    usize cap = KB(64);
    u8 *bx = (u8*)ArenaPush(p->arena, cap), *by = (u8*)ArenaPush(p->arena, cap);
    while (same) {
        isize nx = OS_ReadSome(fx, bx, cap);
        if (nx <= 0) { same = OS_ReadSome(fy, by, 1) <= 0; break; }
        usize got = 0;
        while (got < (usize)nx) {
            isize ny = OS_ReadSome(fy, by + got, (usize)nx - got);
            if (ny <= 0) break;
            got += (usize)ny;
        }
        same = got == (usize)nx && MemMatch(bx, by, got);
    }
    OS_Close(fx); OS_Close(fy);
    return same;
}

/* Both sides changed. What's there is fetched; if it's what's here, byte
 * for byte, nothing was in conflict. If not, what's here is set aside (and
 * is sent as a new file by the next pass) and what's there takes its place. */
internal Outcome do_both(Pass *p, SyncAct *a) {
    if (a->local.kind == Sync_Dir && a->remote.kind == Sync_Dir) return outcome_now(a, a->local, a->remote);
    SyncStat remote = a->remote;
    if (a->remote.kind == Sync_File && !fetch(p, a, &remote)) return fail(p, a, "couldn't be fetched");
    String8 part = part_of(p, a->path);
    if (!unchanged_here(p, a)) { OS_Remove(part); return fail(p, a, "changed here meanwhile"); }
    if (a->local.kind == Sync_File && remote.kind == Sync_File && same_bytes(p, part, here(p, a->path))) {
        OS_Remove(part);
        return outcome_now(a, a->local, remote);
    }
    if (!set_aside(p, a)) { OS_Remove(part); return fail(p, a, "couldn't be set aside"); }
    b32 ok = remote.kind == Sync_Dir ? OS_MakeDirs(here(p, a->path)) : OS_Rename(part, here(p, a->path));
    if (!ok) return fail(p, a, "couldn't be put in place");
    say(p, "fetched", a->path);
    p->done++;
    return outcome_now(a, stat_here(p, a->path), remote);
}

internal Outcome do_act(Pass *p, SyncAct *a) {
    SyncStat dir = { Sync_Dir, 0, 0 };
    switch (a->kind) {
    case SyncAct_Keep:     return outcome_as_was(a);
    case SyncAct_Forget:   return outcome_none();
    case SyncAct_Adopt:
    case SyncAct_Conflict: return do_both(p, a);
    case SyncAct_Upload:   return do_upload(p, a);
    case SyncAct_Download: return do_download(p, a);
    case SyncAct_MkdirLocal:
        if (!OS_MakeDirs(here(p, a->path))) return fail(p, a, "the folder couldn't be made here");
        say(p, "made", a->path);
        p->done++;
        return outcome_now(a, dir, dir);
    case SyncAct_MkdirRemote: {
        HttpResponse res = Http_Do(p->arena, &p->ctx->http, p->conn, "POST", there(p, "dir", a->path), Str8Lit(""), Str8Lit(""));
        if (res.status != 200) return fail(p, a, "the folder couldn't be made there");
        say(p, "made there", a->path);
        p->done++;
        return outcome_now(a, dir, dir);
    }
    case SyncAct_DeleteLocal:
        /* (a folder goes only when it's empty: what's in it went before it, or stays) */
        if (!unchanged_here(p, a) || !OS_Remove(here(p, a->path))) return fail(p, a, "couldn't be removed here");
        say(p, "removed", a->path);
        p->done++;
        return outcome_none();
    case SyncAct_DeleteRemote: {
        String8 path = Str8F(p->arena, "%.*s&if=%.*s", Str8Expand(there(p, "file", a->path)), Str8Expand(believed(p, a->remote)));
        HttpResponse res = Http_Do(p->arena, &p->ctx->http, p->conn, "DELETE", path, Str8Lit(""), Str8Lit(""));
        if (res.status != 200) return fail(p, a, res.status == 409 ? "changed there meanwhile" : "couldn't be removed there");
        say(p, "removed there", a->path);
        p->done++;
        return outcome_none();
    }
    }
    return outcome_as_was(a);
}

internal b32 is_delete(SyncActKind k) { return k == SyncAct_DeleteLocal || k == SyncAct_DeleteRemote; }

/* What's about one file and nothing else: these don't wait for each other,
 * and are done several at once. (What's about a folder isn't: what's in it
 * hangs on it.) */
internal b32 is_file_work(SyncAct *a) {
    if (a->local.kind == Sync_Dir || a->remote.kind == Sync_Dir) return b_false;
    switch (a->kind) {
    case SyncAct_Upload: case SyncAct_Download: case SyncAct_Adopt: case SyncAct_Conflict:
    case SyncAct_DeleteLocal: case SyncAct_DeleteRemote: return b_true;
    default: return b_false;
    }
}

#define WORKERS_AT_MOST 8

/* The files' work, for the threads to take from: each takes the next. */
typedef struct {
    SyncCtx *ctx;
    SyncPlan plan;
    u32     *which;         /* the plan's entries to do */
    u32      count, next;
    Outcome *outcomes;      /* by the plan's entries: each is written by the one thread that did it */
    u32      done, failed;
} FileWork;

internal void file_worker(void *arg) {
    FileWork *w = (FileWork*)arg;
    ArenaTemp scratch = ScratchGet(0, 0);
    HttpConn  conn = HTTP_CONN_NONE;
    Pass      pass = { w->ctx, scratch.arena, &conn, 0, 0 };
    for (;;) {
        u32 n = AtomicFetchAdd(&w->next, 1);
        if (n >= w->count) break;
        ArenaTemp one = ArenaTempBegin(scratch.arena);
        w->outcomes[w->which[n]] = do_act(&pass, &w->plan.v[w->which[n]]);
        ArenaTempEnd(one);
    }
    Http_ConnClose(&conn);
    AtomicFetchAdd(&w->done, pass.done);
    AtomicFetchAdd(&w->failed, pass.failed);
    ScratchRelease(scratch);
}

/* What's there, as the server lists it; false if it didn't (and why is said). */
internal b32 look_there(Pass *p, SyncTree *remote, SyncPassResult *result) {
    /* The server answers with what it last worked out, unless told to look: at the start, now
     * and then, and when something it said turned out not to be so (Sync_Run sets `fresh`). */
    SyncCtx *ctx = p->ctx;
    HttpResponse listed = Http_Do(p->arena, &ctx->http, p->conn, "GET", ctx->fresh ? Str8Lit("/sync/tree?fresh") : Str8Lit("/sync/tree"), Str8Lit(""), Str8Lit(""));
    ctx->fresh = b_false;
    result->reached = listed.status != 0;
    if (listed.status == 401)      OS_EPrintF("the server doesn't know this device: was it taken away? (run `noodle-sync init` again with a new token)\n");
    else if (listed.status != 200 && listed.status) OS_EPrintF("the server answered %d: %.*s\n", listed.status, Str8Expand(Str8Trim(listed.body)));
    if (listed.status != 200) return b_false;

    *remote = Sync_ParseTree(p->arena, listed.body);
    u32 kept = 0;
    for (u32 i = 0; i < remote->count; i++) if (!is_ours(remote->v[i].path)) remote->v[kept++] = remote->v[i];
    remote->count = kept;
    return b_true;
}

/* Do the plan; what became of each path is in `outcomes`.
 *
 * Folders are made first, from the top down, one before what's in it. Then
 * the files: fetched, sent and removed several at once (each is by itself).
 * Then folders are removed, from the bottom up, now empty. */
internal void carry_out(Pass *p, SyncPlan plan, Outcome *outcomes) {
    FileWork work = { p->ctx, plan, PushArray(p->arena, u32, plan.count + 1), 0, 0, outcomes, 0, 0 };
    for (u32 i = 0; i < plan.count; i++) {
        SyncAct *a = &plan.v[i];
        if (is_file_work(a))          work.which[work.count++] = i;
        else if (!is_delete(a->kind)) outcomes[i] = do_act(p, a);
    }
    OS_ParallelRun(Min(work.count, (u32)WORKERS_AT_MOST), file_worker, &work);
    for (u32 i = plan.count; i-- > 0;) {
        SyncAct *a = &plan.v[i];
        if (is_delete(a->kind) && !is_file_work(a)) outcomes[i] = do_act(p, a);
    }
    p->done   += work.done;
    p->failed += work.failed;
}

internal b32 base_same(SyncBase a, SyncBase b) {
    if (a.count != b.count) return b_false;
    for (u32 i = 0; i < a.count; i++) {
        if (!Str8Match(a.v[i].path, b.v[i].path) || !SyncStatSame(a.v[i].local, b.v[i].local) || !SyncStatSame(a.v[i].remote, b.v[i].remote)) return b_false;
    }
    return b_true;
}

/* how many things the plan has to do, each said */
internal u32 say_plan(SyncPlan plan) {
    u32 count = 0;
    for (u32 i = 0; i < plan.count; i++) {
        SyncAct *a = &plan.v[i];
        if (a->kind == SyncAct_Keep || a->kind == SyncAct_Forget) continue;
        OS_PrintF("%-13s %.*s\n", SyncActName(a->kind), Str8Expand(a->path));
        count++;
    }
    return count;
}

SyncPassResult Sync_Pass(SyncCtx *ctx) {
    SyncPassResult result = {0};
    ArenaTemp scratch = ScratchGet(0, 0);
    HttpConn  conn = HTTP_CONN_NONE;
    Pass pass = { ctx, scratch.arena, &conn, 0, 0 };
    Pass *p = &pass;

    SyncTree remote;
    if (look_there(p, &remote, &result)) {
        String8  base_file = in_sync_dir(p->arena, ctx->root, "base");
        SyncTree local     = Sync_ScanLocal(p->arena, ctx->root, ctx->watch);
        SyncBase base      = Sync_BaseLoad(p->arena, base_file);
        SyncPlan plan      = Sync_Plan(p->arena, local, remote, base);

        if (ctx->dry) {
            result.done = say_plan(plan);
        } else {
            Outcome *outcomes = PushArray(p->arena, Outcome, plan.count + 1);
            carry_out(p, plan, outcomes);

            SyncBase next = { PushArray(p->arena, SyncBaseItem, plan.count + 1), 0 };
            for (u32 i = 0; i < plan.count; i++) if (outcomes[i].has) next.v[next.count++] = outcomes[i].item;
            /* (a look that found nothing to do writes nothing) */
            if (!base_same(base, next) && !Sync_BaseSave(base_file, next)) {
                OS_EPrintF("what was synced couldn't be written down (%.*s): it will be worked out again\n", Str8Expand(base_file));
            }
            result.done   = p->done;
            result.failed = p->failed;
        }
    }
    Http_ConnClose(&conn);
    ScratchRelease(scratch);
    return result;
}

/* ------------------------------------------------------------------ */
/* keeping at it                                                       */
/* ------------------------------------------------------------------ */

#define SOON_MS          400            /* after something changed: more usually follows at once */
#define AGAIN_MS         (30 * 1000)    /* after something couldn't be done */
#define ANYWAY_MS        (10 * 60 * 1000)   /* with nothing heard of: in case something wasn't */
#define RECONNECT_MAX_MS (60 * 1000)

void Sync_Run(SyncCtx *ctx) {
    Arena *lasting = ArenaAlloc(MB(1));
    ctx->watch = OS_WatchAlloc(lasting);
    if (!ctx->watch) OS_EPrintF("this folder can't be watched here: it's looked at every now and then instead\n");
    Arena      *stream_arena = ArenaAlloc(MB(1));
    HttpStream *events = 0;
    u64 pass_due = 0, connect_due = 0, anyway_due = 0;
    u32 backoff = 1000;
    b32 was_reached = b_true;

    for (;;) {
        u64 now = OS_TimeMs();

        if (!events && now >= connect_due) {
            ArenaClear(stream_arena);
            events = Http_StreamOpen(stream_arena, &ctx->http, Str8Lit("/sync/events"));
            if (events) { backoff = 1000; pass_due = now; ctx->fresh = b_true; }    /* (what happened while it wasn't heard of is looked for) */
            else { connect_due = now + backoff; backoff = Min(backoff * 2, RECONNECT_MAX_MS); }
        }

        if (now >= pass_due) {
            if (ctx->watch) OS_WatchDrain(ctx->watch);          /* (what's told of from here on is after this look) */
            if (now >= anyway_due) { ctx->fresh = b_true; anyway_due = now + ANYWAY_MS; }
            SyncPassResult r = Sync_Pass(ctx);
            if (r.failed || !r.reached) ctx->fresh = b_true;
            if (r.reached != was_reached) OS_PrintF(r.reached ? "the server is there again\n" : "the server isn't reached: waiting for it\n");
            was_reached = r.reached;
            now = OS_TimeMs();
            pass_due = now + (!r.reached ? backoff : r.failed ? AGAIN_MS : r.done ? SOON_MS : ctx->watch && events ? ANYWAY_MS : AGAIN_MS);
        }

        i32 fds[2] = { ctx->watch ? OS_WatchFd(ctx->watch) : -1, events ? Http_StreamFd(events) : -1 };
        u64 until = events ? pass_due : Min(pass_due, connect_due);
        u32 ready = OS_WaitReadable(fds, 2, until > now ? (u32)Min(until - now, (u64)60000) : 0);
        now = OS_TimeMs();

        if (ready & 1) {
            OS_WatchDrain(ctx->watch);
            pass_due = Min(pass_due, now + SOON_MS);
        }
        if (ready & 2) {
            String8 line;
            i32 got;
            while ((got = Http_StreamLine(events, &line)) == 1) {
                if (Str8HasPrefix(line, Str8Lit("changed"))) pass_due = Min(pass_due, now + SOON_MS);
            }
            if (got < 0) { Http_StreamClose(events); events = 0; connect_due = now + 1000; }
        }
    }
}
