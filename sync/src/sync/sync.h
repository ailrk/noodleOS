#ifndef SYNC_H
#define SYNC_H

#include "../base/base_types.h"
#include "../base/base_arena.h"
#include "../base/base_string.h"
#include "../net/http.h"

/*
 * Keeping a folder here the same as one on a noodleOS server.
 *
 *   sync_plan    what to do: from what's here, what's there, and what was
 *                the same on both sides last time. Pure; tests/plan_test.c.
 *   sync_state   what was the same last time, kept in a file.
 *   sync_run     looking at both sides, and doing what the plan says.
 *
 * Two sides are told apart from "nothing changed" by a third thing: the
 * base, what each side had when they were last the same. A side changed if
 * it isn't what the base says it was. Changed on one side: the other is
 * made like it. On both: nothing is lost (see Sync_Plan).
 *
 * What a file is, is its size and when it was changed. Its bytes are only
 * read to be sent.
 */

typedef enum { Sync_None = 0, Sync_File, Sync_Dir } SyncKind;

/* what's at a path, on one side */
typedef struct {
    SyncKind kind;
    u64      size;      /* files */
    u64      mtime;     /* files: milliseconds since 1970 */
} SyncStat;

b32 SyncStatSame(SyncStat a, SyncStat b);

/* one side: what's under the folder, sorted by path */
typedef struct { String8 path; SyncStat st; } SyncItem;
typedef struct { SyncItem *v; u32 count; } SyncTree;

/* what both sides had when they were last the same, sorted by path */
typedef struct { String8 path; SyncStat local, remote; } SyncBaseItem;
typedef struct { SyncBaseItem *v; u32 count; } SyncBase;

typedef enum {
    SyncAct_Keep = 0,       /* nothing to do */
    SyncAct_Adopt,          /* both sides are what the other is already: only the base learns of it */
    SyncAct_Forget,         /* gone on both sides: the base forgets it */
    SyncAct_Upload,
    SyncAct_Download,
    SyncAct_MkdirLocal,
    SyncAct_MkdirRemote,
    SyncAct_DeleteLocal,
    SyncAct_DeleteRemote,
    SyncAct_Conflict,       /* both changed: what's here is kept under another name, then what's there is taken */
} SyncActKind;

/* a path, what's on each side of it, and what to do about it */
typedef struct {
    SyncActKind  kind;
    String8      path;
    SyncStat     local, remote;
    b32          has_base;
    SyncBaseItem base;
} SyncAct;

typedef struct { SyncAct *v; u32 count; } SyncPlan;   /* a path each, sorted by path */

/*
 * What to do. For each path, each side either changed since the base or
 * didn't (with no base: it changed if it's there).
 *
 *   neither                    nothing
 *   here only                  there is made like here (sent, made, deleted)
 *   there only                 here is made like there
 *                              (a file where a folder is to be, or a folder
 *                              where a file is: it goes at this look, and the
 *                              other is put in at the next)
 *   both, and the same         nothing but the base (same size: taken to be;
 *                              the run compares the bytes before believing it)
 *   both, one of them deleted  the one that's left is kept, and put back
 *   both, and they differ      Conflict: nothing is lost
 *
 * A folder is only deleted on a side when everything under it there is
 * being deleted too; if something under it is to stay, it's made again on
 * the other side instead.
 */
SyncPlan Sync_Plan(Arena *arena, SyncTree local, SyncTree remote, SyncBase base);

char const *SyncActName(SyncActKind kind);

/* The order of paths everywhere here: as their bytes, but '/' before
 * everything, so what's under a folder comes right after it. */
i32 Sync_PathCmp(String8 a, String8 b);

/* ---- sync_state ---- */

/* paths as they're written in a line: \\ \t \n for a backslash, a tab, a new line */
String8  Sync_PathEscape(Arena *arena, String8 path);
String8  Sync_PathUnescape(Arena *arena, String8 written);
/* a line of the server's (F or D, size, time, path; tabs between) */
b32      Sync_ParseEntry(Arena *arena, String8 line, SyncItem *out);
SyncTree Sync_ParseTree(Arena *arena, String8 text);      /* sorted */
SyncBase Sync_BaseLoad(Arena *arena, String8 file);
b32      Sync_BaseSave(String8 file, SyncBase base);
void     Sync_SortTree(SyncTree tree);

/* ---- sync_run ---- */

#define SYNC_DIR  ".noodle-sync"      /* in the folder: its settings and its base; never synced */
#define SYNC_PART ".noodle-part"      /* how a file being fetched ends, until it's whole */

typedef struct {
    String8 root;       /* the folder, without a trailing '/' */
    Http    http;
    String8 device;     /* this machine's name, for the names of conflict copies */
    b32     dry;        /* say what would be done, and do nothing */
    b32     fresh;      /* the next look asks the server to walk its folder now, not to answer
                           with what it last worked out (a look takes it back) */
    struct OS_Watch *watch;   /* the folders found here are watched with it, if there is one */
} SyncCtx;

typedef struct {
    b32 reached;        /* the server answered */
    u32 done;           /* things done */
    u32 failed;         /* things that couldn't be, and are tried again next time */
} SyncPassResult;

/* the folder's settings: written by `init`, read by everything else */
b32            Sync_ConfigWrite(String8 root, String8 url, String8 token);
b32            Sync_ConfigRead(Arena *arena, String8 root, SyncCtx *out);

/* what's here; `watch`: every folder found is watched with it (0: none is) */
SyncTree       Sync_ScanLocal(Arena *arena, String8 root, struct OS_Watch *watch);
/* look at both sides and make them the same, once */
SyncPassResult Sync_Pass(SyncCtx *ctx);
/* keep doing so: when something here changes, when the server says something there did */
void           Sync_Run(SyncCtx *ctx);

#endif /* SYNC_H */
