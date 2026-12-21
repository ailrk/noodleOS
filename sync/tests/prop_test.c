/*
 * What must hold whatever is on the two sides (sync_plan.c), tried on
 * thousands of made-up folders.
 *
 * Each case: a folder that was the same on both sides (the base), then
 * changed at random on each side: files written, touched, removed, folders
 * made and removed, a file put where a folder was and the other way round.
 * The plan is then carried out on a model of the two sides that does what
 * the run and the server do (sync_run.c, NoodleOS.Server.Sync), look after
 * look, until there's nothing left to do. Then:
 *
 *   it settles     within a few looks there's nothing to do, and the two
 *                  sides hold the same;
 *   nothing lost   what someone wrote since the base (on either side) is
 *                  still there, on both sides, under its name or beside it;
 *   one side only  if only one side changed, the other becomes what it is,
 *                  and it isn't touched;
 *   no change      if neither changed, nothing is done.
 *
 *   prop_test [cases] [seed]      (a failure says the seed that makes it again)
 */

#include "sync/sync.h"
#include "os/os.h"

/* ---- chance ---- */

global u64 g_rng;
internal u32 rnd(u32 n) {              /* 0 .. n-1 */
    g_rng ^= g_rng << 13; g_rng ^= g_rng >> 7; g_rng ^= g_rng << 17;
    return n ? (u32)((g_rng >> 11) % n) : 0;
}

/* ---- a side, as a model: what's at each path, and whose writing it is ---- */

#define MOST 96
typedef struct { String8 path; SyncStat st; u32 writing; } Entry;   /* `writing`: which bytes (a number a version) */
typedef struct { Entry v[MOST]; u32 count; } Side;

global u64 g_clock = 1000;      /* every write is at a new time */
global u32 g_writings = 1;

internal Entry *at(Side *s, String8 path) {
    for (u32 i = 0; i < s->count; i++) if (Str8Match(s->v[i].path, path)) return &s->v[i];
    return 0;
}

internal b32 under(String8 path, String8 dir) {
    return path.size > dir.size && path.str[dir.size] == '/' && MemMatch(path.str, dir.str, dir.size);
}

internal String8 parent(String8 path) {
    usize slash = Str8FindByteRev(path, '/');
    return slash == STR8_NOT_FOUND ? Str8Lit("") : Str8Prefix(path, slash);
}

/* can something be put at `path`: what it's in is a folder that's there */
internal b32 has_room(Side *s, String8 path) {
    String8 p = parent(path);
    return s->count < MOST - 8 && (!p.size || (at(s, p) && at(s, p)->st.kind == Sync_Dir));
}

internal void take_out(Side *s, String8 path) {       /* it, and what's under it */
    u32 kept = 0;
    for (u32 i = 0; i < s->count; i++) if (!Str8Match(s->v[i].path, path) && !under(s->v[i].path, path)) s->v[kept++] = s->v[i];
    s->count = kept;
}

internal Entry *put_file(Side *s, String8 path, u64 size, u32 writing) {
    Entry *e = at(s, path);
    if (!e) { e = &s->v[s->count++]; e->path = path; }
    e->st = (SyncStat){ Sync_File, size, g_clock++ };
    e->writing = writing;
    return e;
}

internal b32 put_dirs(Side *s, String8 path) {         /* mkdir -p; false: a file is in the way */
    if (!path.size) return b_true;
    Entry *e = at(s, path);
    if (e) return e->st.kind == Sync_Dir;
    if (!put_dirs(s, parent(path)) || s->count >= MOST) return b_false;
    s->v[s->count++] = (Entry){ path, { Sync_Dir, 0, 0 }, 0 };
    return b_true;
}

internal void move(Arena *arena, Side *s, String8 from, String8 to) {
    for (u32 i = 0; i < s->count; i++) {
        Entry *e = &s->v[i];
        if (Str8Match(e->path, from)) e->path = to;
        else if (under(e->path, from)) e->path = Str8Cat2(arena, to, Str8Skip(e->path, from.size));
    }
}

internal b32 empty_dir(Side *s, String8 path) {
    for (u32 i = 0; i < s->count; i++) if (under(s->v[i].path, path)) return b_false;
    return b_true;
}

internal SyncTree tree_of(Arena *arena, Side *s) {
    SyncTree t = { PushArray(arena, SyncItem, s->count + 1), s->count };
    for (u32 i = 0; i < s->count; i++) t.v[i] = (SyncItem){ s->v[i].path, s->v[i].st };
    Sync_SortTree(t);
    return t;
}

/* ---- making a case ---- */

internal String8 any_path(Arena *arena) {
    static char const *names[] = { "a", "b", "c" };
    String8 path = Str8C(names[rnd(3)]);
    for (u32 depth = rnd(3); depth; depth--) path = Str8F(arena, "%.*s/%s", Str8Expand(path), names[rnd(3)]);
    return path;
}

internal void change_at_random(Arena *arena, Side *s) {
    for (u32 n = rnd(5); n; n--) {
        String8 path = any_path(arena);
        Entry *e = at(s, path);
        switch (rnd(6)) {
        case 0: case 1:     /* written: new, or over what's there */
            if (e ? e->st.kind == Sync_File : has_room(s, path)) put_file(s, path, 1 + rnd(3), g_writings++);
            break;
        case 2:             /* touched: the same bytes, at a new time */
            if (e && e->st.kind == Sync_File) e->st.mtime = g_clock++;
            break;
        case 3:             /* removed, with what's in it */
            if (e) take_out(s, path);
            break;
        case 4:             /* a folder made */
            if (!e && has_room(s, path)) put_dirs(s, path);
            break;
        case 5:             /* a file where a folder was, or a folder where a file was */
            if (!e) break;
            if (e->st.kind == Sync_Dir) { take_out(s, path); put_file(s, path, 1 + rnd(3), g_writings++); }
            else { take_out(s, path); put_dirs(s, path); }
            break;
        }
    }
}

/* ---- carrying a plan out, as the run and the server do ---- */

typedef struct { Arena *arena; Side *here, *there; u32 copies; } World;
typedef struct { b32 has; SyncBaseItem item; } Outcome;

internal Outcome as_was(SyncAct *a)                          { return (Outcome){ a->has_base, a->base }; }
internal Outcome now(SyncAct *a, SyncStat l, SyncStat r)     { return (Outcome){ b_true, { a->path, l, r } }; }
internal SyncStat stat_at(Side *s, String8 path)             { Entry *e = at(s, path); return e ? e->st : (SyncStat){0}; }

/* the server's PUT: refused if what's there isn't what's believed, or a file is where a folder is needed */
internal b32 server_put(World *w, SyncAct *a, u64 size, u32 writing) {
    if (!SyncStatSame(stat_at(w->there, a->path), a->remote)) return b_false;
    Entry *e = at(w->there, a->path);
    if ((e && e->st.kind == Sync_Dir) || !put_dirs(w->there, parent(a->path))) return b_false;
    put_file(w->there, a->path, size, writing);
    return b_true;
}

/* what's there, put here in place of what's here (a file) */
internal b32 fetch_into_place(World *w, SyncAct *a) {
    Entry *r = at(w->there, a->path), *l = at(w->here, a->path);
    if (!r || r->st.kind != Sync_File) return b_false;                      /* it's gone, or a folder now */
    if (!SyncStatSame(stat_at(w->here, a->path), a->local)) return b_false; /* changed here meanwhile */
    if ((l && l->st.kind == Sync_Dir) || !put_dirs(w->here, parent(a->path))) return b_false;
    put_file(w->here, a->path, r->st.size, r->writing);
    return b_true;
}

internal Outcome both_changed(World *w, SyncAct *a) {
    Entry *l = at(w->here, a->path), *r = at(w->there, a->path);
    if (!l || !r || !SyncStatSame(l->st, a->local)) return as_was(a);
    if (l->st.kind == Sync_Dir && r->st.kind == Sync_Dir) return now(a, l->st, r->st);
    if (l->st.kind == Sync_File && r->st.kind == Sync_File && l->writing == r->writing) return now(a, l->st, r->st);
    /* set aside, then what's there in its place */
    move(w->arena, w->here, a->path, Str8F(w->arena, "%.*s (conflict %u)", Str8Expand(a->path), ++w->copies));
    if (r->st.kind == Sync_Dir) { if (!put_dirs(w->here, a->path)) return as_was(a); }
    else put_file(w->here, a->path, r->st.size, r->writing);
    return now(a, stat_at(w->here, a->path), r->st);
}

internal Outcome carry(World *w, SyncAct *a) {
    SyncStat dir = { Sync_Dir, 0, 0 };
    Entry *l = at(w->here, a->path);
    switch (a->kind) {
    case SyncAct_Keep:     return as_was(a);
    case SyncAct_Forget:   return (Outcome){0};
    case SyncAct_Adopt:
    case SyncAct_Conflict: return both_changed(w, a);
    case SyncAct_Upload:
        if (!l || !SyncStatSame(l->st, a->local) || !server_put(w, a, l->st.size, l->writing)) return as_was(a);
        return now(a, l->st, stat_at(w->there, a->path));
    case SyncAct_Download:
        if (!fetch_into_place(w, a)) return as_was(a);
        return now(a, stat_at(w->here, a->path), stat_at(w->there, a->path));
    case SyncAct_MkdirLocal:
        return put_dirs(w->here, a->path) ? now(a, dir, dir) : as_was(a);
    case SyncAct_MkdirRemote:
        /* (the server makes it where nothing is; where something is, it says done and leaves it) */
        if (!at(w->there, a->path) && !put_dirs(w->there, a->path)) return as_was(a);
        return now(a, dir, dir);
    case SyncAct_DeleteLocal:
        if (!l || !SyncStatSame(l->st, a->local) || (l->st.kind == Sync_Dir && !empty_dir(w->here, a->path))) return as_was(a);
        take_out(w->here, a->path);
        return (Outcome){0};
    case SyncAct_DeleteRemote:
        if (!SyncStatSame(stat_at(w->there, a->path), a->remote)) return as_was(a);
        take_out(w->there, a->path);
        return (Outcome){0};
    }
    return as_was(a);
}

internal b32 is_delete(SyncActKind k) { return k == SyncAct_DeleteLocal || k == SyncAct_DeleteRemote; }
internal b32 is_file_work(SyncAct *a) {
    if (a->local.kind == Sync_Dir || a->remote.kind == Sync_Dir) return b_false;
    return a->kind == SyncAct_Upload || a->kind == SyncAct_Download || a->kind == SyncAct_Adopt || a->kind == SyncAct_Conflict || is_delete(a->kind);
}

/* one look; how many things there were to do */
internal u32 look(World *w, SyncBase *base) {
    SyncPlan plan = Sync_Plan(w->arena, tree_of(w->arena, w->here), tree_of(w->arena, w->there), *base);
    Outcome *out = PushArray(w->arena, Outcome, plan.count + 1);
    u32 *files = PushArray(w->arena, u32, plan.count + 1), file_count = 0, todo = 0;
    for (u32 i = 0; i < plan.count; i++) {
        SyncAct *a = &plan.v[i];
        todo += a->kind != SyncAct_Keep && a->kind != SyncAct_Forget;
        if (is_file_work(a)) files[file_count++] = i;
        else if (!is_delete(a->kind)) out[i] = carry(w, a);
    }
    /* (several at once, so in no order) */
    for (u32 n = file_count; n; n--) {
        u32 pick = rnd(n), i = files[pick];
        files[pick] = files[n - 1];
        out[i] = carry(w, &plan.v[i]);
    }
    for (u32 i = plan.count; i-- > 0;) if (is_delete(plan.v[i].kind) && !is_file_work(&plan.v[i])) out[i] = carry(w, &plan.v[i]);

    SyncBase next = { PushArray(w->arena, SyncBaseItem, plan.count + 1), 0 };
    for (u32 i = 0; i < plan.count; i++) if (out[i].has) next.v[next.count++] = out[i].item;
    *base = next;
    return todo;
}

/* ---- what must hold ---- */

internal b32 same_sides(Side *a, Side *b) {
    if (a->count != b->count) return b_false;
    for (u32 i = 0; i < a->count; i++) {
        Entry *o = at(b, a->v[i].path);
        if (!o || o->st.kind != a->v[i].st.kind || o->writing != a->v[i].writing) return b_false;
    }
    return b_true;
}

internal b32 holds_writing(Side *s, u32 writing) {
    for (u32 i = 0; i < s->count; i++) if (s->v[i].st.kind == Sync_File && s->v[i].writing == writing) return b_true;
    return b_false;
}

internal void show(char const *name, Side *s) {
    OS_EPrintF("  %s:", name);
    for (u32 i = 0; i < s->count; i++) {
        if (s->v[i].st.kind == Sync_Dir) OS_EPrintF(" %.*s/", Str8Expand(s->v[i].path));
        else OS_EPrintF(" %.*s=#%u", Str8Expand(s->v[i].path), s->v[i].writing);
    }
    OS_EPrintF("\n");
}

#define LOOKS_AT_MOST 6

internal char const *one_case(Arena *arena, u64 seed) {
    g_rng = seed * 0x9E3779B97F4A7C15ULL + 1;
    g_clock = 1000; g_writings = 1;

    /* what both sides had */
    Side *was = PushStruct(arena, Side), *here = PushStruct(arena, Side), *there = PushStruct(arena, Side);
    for (u32 n = rnd(8); n; n--) {
        String8 path = any_path(arena);
        if (at(was, path) || !has_room(was, path)) continue;
        if (rnd(3)) put_file(was, path, 1 + rnd(3), g_writings++); else put_dirs(was, path);
    }
    u32 writings_before = g_writings;
    *here = *was; *there = *was;
    /* (the two sides don't have a file at the same time: each is told the time by its own clock) */
    for (u32 i = 0; i < there->count; i++) if (there->v[i].st.kind == Sync_File) there->v[i].st.mtime += 500000;
    SyncBase base = { PushArray(arena, SyncBaseItem, was->count + 1), 0 };
    b32 knows = rnd(8) != 0;        /* (now and then: the first time, nothing written down) */
    if (knows) {
        SyncTree l = tree_of(arena, here);
        for (u32 i = 0; i < l.count; i++) base.v[base.count++] = (SyncBaseItem){ l.v[i].path, l.v[i].st, stat_at(there, l.v[i].path) };
    }

    b32 here_changes = rnd(4) != 0, there_changes = rnd(4) != 0;
    if (here_changes)  change_at_random(arena, here);
    if (there_changes) change_at_random(arena, there);
    Side *here_then = PushStruct(arena, Side), *there_then = PushStruct(arena, Side);
    *here_then = *here; *there_then = *there;
    b32 here_same = same_sides(here, was) && tree_of(arena, here).count == was->count, there_same = same_sides(there, was);
    for (u32 i = 0; i < here->count && here_same; i++)  here_same  = SyncStatSame(here->v[i].st, stat_at(was, here->v[i].path));
    for (u32 i = 0; i < there->count && there_same; i++) { SyncStat w = stat_at(was, there->v[i].path); if (w.kind == Sync_File) w.mtime += 500000; there_same = SyncStatSame(there->v[i].st, w); }

    World world = { arena, here, there, 0 };
    char const *wrong = 0;
    u32 looks = 0, todo = 0, first = 0;
    do { todo = look(&world, &base); if (!looks) first = todo; looks++; } while (todo && looks < LOOKS_AT_MOST);

    if (todo)                               wrong = "it doesn't settle";
    else if (!same_sides(here, there))      wrong = "it settles with the two sides not the same";
    else if (knows && here_same && there_same && first) wrong = "nothing changed, and something was done";
    else if (knows && there_same && !same_sides(here, here_then))   wrong = "only this side changed, and it was touched";
    else if (knows && here_same && !same_sides(there, there_then))  wrong = "only the other side changed, and it was touched";
    /* what was written since the base, on either side, is on both */
    for (u32 writing = knows ? writings_before : 1; !wrong && writing < g_writings; writing++) {
        b32 was_there = holds_writing(here_then, writing) || holds_writing(there_then, writing);
        if (was_there && !(holds_writing(here, writing) && holds_writing(there, writing))) wrong = "something written was lost";
    }
    if (wrong) {
        OS_EPrintF("seed %llu: %s (after %u looks; %s)\n", (unsigned long long)seed, wrong, looks, knows ? "with a base" : "the first time");
        show("was       ", was); show("here then ", here_then); show("there then", there_then); show("here now  ", here); show("there now ", there);
    }
    return wrong;
}

int main(int argc, char **argv) {
    Arena *arena = ArenaAlloc(GB(1));
    u64 cases = argc > 1 ? Str8ToU64(Str8C(argv[1]), 10) : 200000;
    u64 seed  = argc > 2 ? Str8ToU64(Str8C(argv[2]), 10) : 1;
    u32 failed = 0;
    for (u64 i = 0; i < cases && failed < 5; i++) {
        ArenaTemp t = ArenaTempBegin(arena);
        if (one_case(arena, argc > 2 ? seed : seed + i)) failed++;
        ArenaTempEnd(t);
        if (argc > 2) break;
    }
    if (failed) return 1;
    OS_PrintF("what must hold, on %llu made-up folders: it does\n", (unsigned long long)cases);
    return 0;
}
