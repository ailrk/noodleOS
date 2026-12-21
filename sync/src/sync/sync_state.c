#include "sync.h"
#include "../os/os.h"

#include <stdlib.h>   /* qsort */

String8 Sync_PathEscape(Arena *arena, String8 path) {
    u8 *out = (u8*)ArenaPushAligned(arena, path.size * 2 + 1, 1), *p = out;
    for (usize i = 0; i < path.size; i++) {
        u8 c = path.str[i];
        if (c == '\\')      { *p++ = '\\'; *p++ = '\\'; }
        else if (c == '\t') { *p++ = '\\'; *p++ = 't'; }
        else if (c == '\n') { *p++ = '\\'; *p++ = 'n'; }
        else *p++ = c;
    }
    return Str8(out, p - out);
}

String8 Sync_PathUnescape(Arena *arena, String8 written) {
    u8 *out = (u8*)ArenaPushAligned(arena, written.size + 1, 1), *p = out;
    for (usize i = 0; i < written.size; i++) {
        u8 c = written.str[i];
        if (c == '\\' && i + 1 < written.size) {
            u8 n = written.str[++i];
            *p++ = n == 't' ? '\t' : n == 'n' ? '\n' : n;
        } else *p++ = c;
    }
    return Str8(out, p - out);
}

internal SyncKind kind_of(String8 s) {
    return Str8Match(s, Str8Lit("F")) ? Sync_File : Str8Match(s, Str8Lit("D")) ? Sync_Dir : Sync_None;
}

b32 Sync_ParseEntry(Arena *arena, String8 line, SyncItem *out) {
    String8 kind = Str8Eat(&line, '\t'), size = Str8Eat(&line, '\t'), time = Str8Eat(&line, '\t');
    SyncItem item = {0};
    item.st.kind = kind_of(kind);
    if (item.st.kind == Sync_None || !line.size) return b_false;
    if (item.st.kind == Sync_File) { item.st.size = Str8ToU64(size, 10); item.st.mtime = Str8ToU64(time, 10); }
    item.path = Sync_PathUnescape(arena, line);
    *out = item;
    return b_true;
}

internal int item_cmp(void const *a, void const *b) {
    return Sync_PathCmp(((SyncItem const*)a)->path, ((SyncItem const*)b)->path);
}

void Sync_SortTree(SyncTree tree) {
    if (tree.count) qsort(tree.v, tree.count, sizeof(SyncItem), item_cmp);
}

internal u32 count_lines(String8 text) {
    u32 n = 1;
    for (usize i = 0; i < text.size; i++) if (text.str[i] == '\n') n++;
    return n;
}

SyncTree Sync_ParseTree(Arena *arena, String8 text) {
    SyncTree tree = {0};
    tree.v = PushArray(arena, SyncItem, count_lines(text));
    while (text.size) {
        String8 line = Str8Eat(&text, '\n');
        if (line.size && Sync_ParseEntry(arena, line, &tree.v[tree.count])) tree.count++;
    }
    Sync_SortTree(tree);
    return tree;
}

/* The base's file: a line a path: its kind here, size, time; its kind
 * there, size, time; the path. Written in the order of the paths. */
SyncBase Sync_BaseLoad(Arena *arena, String8 file) {
    SyncBase base = {0};
    String8 text = OS_FileRead(arena, file);
    base.v = PushArray(arena, SyncBaseItem, count_lines(text));
    while (text.size) {
        String8 line = Str8Eat(&text, '\n');
        SyncBaseItem b = {0};
        b.local.kind   = kind_of(Str8Eat(&line, '\t'));
        b.local.size   = Str8ToU64(Str8Eat(&line, '\t'), 10);
        b.local.mtime  = Str8ToU64(Str8Eat(&line, '\t'), 10);
        b.remote.kind  = kind_of(Str8Eat(&line, '\t'));
        b.remote.size  = Str8ToU64(Str8Eat(&line, '\t'), 10);
        b.remote.mtime = Str8ToU64(Str8Eat(&line, '\t'), 10);
        if (!line.size || b.local.kind == Sync_None || b.remote.kind == Sync_None) continue;
        b.path = Sync_PathUnescape(arena, line);
        base.v[base.count++] = b;
    }
    return base;
}

internal char const *kind_name(SyncKind k) { return k == Sync_File ? "F" : "D"; }

b32 Sync_BaseSave(String8 file, SyncBase base) {
    ArenaTemp scratch = ScratchGet(0, 0);
    String8List lines = {0};
    for (u32 i = 0; i < base.count; i++) {
        SyncBaseItem *b = &base.v[i];
        String8 path = Sync_PathEscape(scratch.arena, b->path);
        Str8ListPushF(scratch.arena, &lines, "%s\t%llu\t%llu\t%s\t%llu\t%llu\t%.*s\n",
            kind_name(b->local.kind),  (unsigned long long)b->local.size,  (unsigned long long)b->local.mtime,
            kind_name(b->remote.kind), (unsigned long long)b->remote.size, (unsigned long long)b->remote.mtime,
            Str8Expand(path));
    }
    b32 ok = OS_FileWrite(file, Str8ListJoin(scratch.arena, &lines, Str8Lit("")));
    ScratchRelease(scratch);
    return ok;
}
