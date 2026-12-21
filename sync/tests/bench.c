/*
 * How long the client's own work takes, apart from the network: looking at
 * a folder, reading the server's listing, deciding, writing down.
 *
 *   bench [files]     (default 100000; the folder looked at is made in /tmp)
 */

#include "sync/sync.h"
#include "os/os.h"

internal f64 ms_since(u64 *t) {
    u64 now = OS_TimeMs();
    f64 d = (f64)(now - *t);
    *t = now;
    return d;
}

/* a tree like a real one: folders of 50 files, three levels deep */
internal String8 path_of(Arena *arena, u32 i) {
    return Str8F(arena, "dir%03u/sub%02u/file-%06u.dat", i / 2500, (i / 50) % 50, i);
}

int main(int argc, char **argv) {
    Arena *arena = ArenaAlloc(GB(4));
    u32 n = argc > 1 ? (u32)Str8ToU64(Str8C(argv[1]), 10) : 100000;
    u64 t = OS_TimeMs();

    /* the server's listing, as text */
    String8List lines = {0};
    for (u32 i = 0; i < n; i++) {
        if (i % 2500 == 0) Str8ListPushF(arena, &lines, "D\t0\t0\tdir%03u\n", i / 2500);
        if (i % 50 == 0)   Str8ListPushF(arena, &lines, "D\t0\t0\tdir%03u/sub%02u\n", i / 2500, (i / 50) % 50);
        Str8ListPushF(arena, &lines, "F\t%u\t%u\t%.*s\n", 1000 + i, 1700000000u + i, Str8Expand(path_of(arena, i)));
    }
    String8 text = Str8ListJoin(arena, &lines, Str8Lit(""));
    ms_since(&t);

    SyncTree remote = Sync_ParseTree(arena, text);
    OS_PrintF("%u files\n", n);
    OS_PrintF("  read the server's listing (%.1f MB)   %7.1f ms\n", (f64)text.size / 1e6, ms_since(&t));

    /* the same here, and a base that says so: nothing to do */
    SyncTree local = { PushArray(arena, SyncItem, remote.count), remote.count };
    SyncBase base  = { PushArray(arena, SyncBaseItem, remote.count), remote.count };
    for (u32 i = 0; i < remote.count; i++) {
        local.v[i] = remote.v[i];
        base.v[i]  = (SyncBaseItem){ remote.v[i].path, remote.v[i].st, remote.v[i].st };
    }
    ms_since(&t);
    SyncPlan plan = Sync_Plan(arena, local, remote, base);
    f64 planned = ms_since(&t);
    u32 todo = 0;
    for (u32 i = 0; i < plan.count; i++) todo += plan.v[i].kind != SyncAct_Keep;
    OS_PrintF("  decide, nothing changed (%u to do)       %7.1f ms\n", todo, planned);

    /* one in a hundred changed here, one in a hundred there */
    for (u32 i = 0; i < local.count; i += 100)   local.v[i].st.mtime++;
    for (u32 i = 50; i < remote.count; i += 100) remote.v[i].st.mtime++;
    ms_since(&t);
    plan = Sync_Plan(arena, local, remote, base);
    planned = ms_since(&t);
    todo = 0;
    for (u32 i = 0; i < plan.count; i++) todo += plan.v[i].kind != SyncAct_Keep;
    OS_PrintF("  decide, 2%% changed (%u to do)          %7.1f ms\n", todo, planned);

    String8 file = Str8Lit("/tmp/noodle-sync-bench.base");
    Sync_BaseSave(file, base);
    OS_PrintF("  write down what's the same               %7.1f ms\n", ms_since(&t));
    SyncBase back = Sync_BaseLoad(arena, file);
    OS_PrintF("  read it back (%u)                    %7.1f ms\n", back.count, ms_since(&t));
    OS_Remove(file);

    /* a real folder, looked at */
    u32 real = Min(n, 20000u);
    String8 root = Str8Lit("/tmp/noodle-sync-bench");
    for (u32 i = 0; i < real; i++) {
        String8 path = Str8F(arena, "%.*s/%.*s", Str8Expand(root), Str8Expand(path_of(arena, i)));
        if (i % 50 == 0) OS_MakeDirs(Str8Prefix(path, Str8FindByteRev(path, '/')));
        i32 fd = OS_FileOpenWrite(path);
        OS_WriteFull(fd, Str8Lit("x"));
        OS_Close(fd);
    }
    ms_since(&t);
    SyncTree seen = Sync_ScanLocal(arena, root, 0);
    OS_PrintF("  look at a folder of %u files here      %7.1f ms (%u found)\n", real, ms_since(&t), seen.count);
    OS_PrintF("  memory used for all of the above         %7.1f MB\n", (f64)ArenaPos(arena) / 1e6);
    return 0;
}
