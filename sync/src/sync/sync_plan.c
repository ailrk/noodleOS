#include "sync.h"

b32 SyncStatSame(SyncStat a, SyncStat b) {
    if (a.kind != b.kind) return b_false;
    return a.kind != Sync_File || (a.size == b.size && a.mtime == b.mtime);
}

char const *SyncActName(SyncActKind kind) {
    switch (kind) {
        case SyncAct_Keep:         return "keep";
        case SyncAct_Adopt:        return "adopt";
        case SyncAct_Forget:       return "forget";
        case SyncAct_Upload:       return "upload";
        case SyncAct_Download:     return "download";
        case SyncAct_MkdirLocal:   return "mkdir-local";
        case SyncAct_MkdirRemote:  return "mkdir-remote";
        case SyncAct_DeleteLocal:  return "delete-local";
        case SyncAct_DeleteRemote: return "delete-remote";
        case SyncAct_Conflict:     return "conflict";
    }
    return "?";
}

/* what to do about one path */
internal SyncActKind decide(SyncStat l, SyncStat r, b32 has_base, SyncBaseItem b) {
    SyncStat none = {0};
    b32 l_changed = !SyncStatSame(l, has_base ? b.local  : none);
    b32 r_changed = !SyncStatSame(r, has_base ? b.remote : none);

    if (!l_changed && !r_changed) return SyncAct_Keep;

    if (l_changed && !r_changed) {
        if (l.kind == Sync_File) return SyncAct_Upload;
        if (l.kind == Sync_Dir)  return r.kind == Sync_Dir ? SyncAct_Adopt : SyncAct_MkdirRemote;
        return r.kind == Sync_None ? SyncAct_Forget : SyncAct_DeleteRemote;
    }
    if (r_changed && !l_changed) {
        if (r.kind == Sync_File) return SyncAct_Download;
        if (r.kind == Sync_Dir)  return l.kind == Sync_Dir ? SyncAct_Adopt : SyncAct_MkdirLocal;
        return l.kind == Sync_None ? SyncAct_Forget : SyncAct_DeleteLocal;
    }

    /* both changed */
    if (l.kind == Sync_None && r.kind == Sync_None) return SyncAct_Forget;
    if (l.kind == Sync_Dir  && r.kind == Sync_Dir)  return SyncAct_Adopt;
    /* deleted on one side, changed on the other: what's left is kept */
    if (l.kind == Sync_None) return r.kind == Sync_Dir ? SyncAct_MkdirLocal  : SyncAct_Download;
    if (r.kind == Sync_None) return l.kind == Sync_Dir ? SyncAct_MkdirRemote : SyncAct_Upload;
    /* two files of a size: taken to be the same (the run looks before it believes it) */
    if (l.kind == Sync_File && r.kind == Sync_File && l.size == r.size) return SyncAct_Adopt;
    return SyncAct_Conflict;
}

internal b32 is_under(String8 path, String8 dir) {
    return path.size > dir.size && path.str[dir.size] == '/' && MemMatch(path.str, dir.str, dir.size);
}

/* Paths sort as their bytes do, but for '/', which sorts before everything:
 * so what's under a folder comes right after it, before its neighbours
 * ("a", "a/b", "a.txt"), and a folder's contents are one run of the plan. */
internal i32 path_cmp(String8 a, String8 b) {
    usize n = Min(a.size, b.size);
    for (usize i = 0; i < n; i++) {
        u8 x = a.str[i], y = b.str[i];
        if (x == y) continue;
        if (x == '/') return -1;
        if (y == '/') return 1;
        return x < y ? -1 : 1;
    }
    return a.size < b.size ? -1 : a.size > b.size ? 1 : 0;
}

i32 Sync_PathCmp(String8 a, String8 b) { return path_cmp(a, b); }

SyncPlan Sync_Plan(Arena *arena, SyncTree local, SyncTree remote, SyncBase base) {
    SyncPlan plan = {0};
    plan.v = PushArray(arena, SyncAct, (u64)local.count + remote.count + base.count + 1);

    /* the three, merged by path */
    u32 li = 0, ri = 0, bi = 0;
    while (li < local.count || ri < remote.count || bi < base.count) {
        String8 path = {0};
        b32 have = b_false;
        if (li < local.count)                                                   { path = local.v[li].path;  have = b_true; }
        if (ri < remote.count && (!have || path_cmp(remote.v[ri].path, path) < 0)) { path = remote.v[ri].path; have = b_true; }
        if (bi < base.count   && (!have || path_cmp(base.v[bi].path, path) < 0))   { path = base.v[bi].path; }

        SyncAct *a = &plan.v[plan.count++];
        a->path = path;
        if (li < local.count  && Str8Match(local.v[li].path, path))  a->local  = local.v[li++].st;
        if (ri < remote.count && Str8Match(remote.v[ri].path, path)) a->remote = remote.v[ri++].st;
        if (bi < base.count   && Str8Match(base.v[bi].path, path))   { a->has_base = b_true; a->base = base.v[bi++]; }
        a->kind = decide(a->local, a->remote, a->has_base, a->base);
    }

    /* A folder isn't deleted on a side while something under it is to stay there. */
    for (u32 i = 0; i < plan.count; i++) {
        SyncAct *a = &plan.v[i];
        b32 here  = a->kind == SyncAct_DeleteLocal  && a->local.kind  == Sync_Dir;
        b32 there = a->kind == SyncAct_DeleteRemote && a->remote.kind == Sync_Dir;
        if (!here && !there) continue;
        for (u32 j = i + 1; j < plan.count && is_under(plan.v[j].path, a->path); j++) {
            SyncActKind k = plan.v[j].kind;
            if (k == SyncAct_Forget || k == (here ? SyncAct_DeleteLocal : SyncAct_DeleteRemote)) continue;
            a->kind = here ? SyncAct_MkdirRemote : SyncAct_MkdirLocal;
            break;
        }
    }
    return plan;
}
