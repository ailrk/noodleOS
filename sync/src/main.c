#include "base/base_types.h"
#include "base/base_arena.h"
#include "base/base_string.h"
#include "os/os.h"
#include "sync/sync.h"

#define NOODLE_SYNC_VERSION "0.1.0"

global char const g_usage[] =
    "noodle-sync " NOODLE_SYNC_VERSION ": keeps a folder here the same as one on a noodleOS server\n"
    "\n"
    "  noodle-sync init <server> <token> [folder]   make a folder a synced one (the token is from\n"
    "                                               noodleOS: Settings, Sync, where a device is made)\n"
    "  noodle-sync run [folder]                     keep it the same, until stopped\n"
    "  noodle-sync once [folder]                    make it the same now, and stop\n"
    "  noodle-sync status [folder]                  say what would be done, and do nothing\n"
    "\n"
    "The folder is the one you're in, unless said. A file changed on both sides is never\n"
    "written over: what's here is kept beside it, as \"name (conflict, machine, date)\".\n";

/* the folder a command is about, without a trailing '/' */
internal String8 folder_of(Arena *arena, int argc, char **argv, int at) {
    String8 dir = at < argc ? Str8C(argv[at]) : OS_GetCwd(arena);
    if (dir.size && dir.str[0] != '/') dir = Str8F(arena, "%.*s/%.*s", Str8Expand(OS_GetCwd(arena)), Str8Expand(dir));
    while (dir.size > 1 && dir.str[dir.size - 1] == '/') dir = Str8Chop(dir, 1);
    return dir;
}

internal SyncCtx open_folder(Arena *arena, String8 root) {
    SyncCtx ctx;
    if (OS_StatPath(root).kind != OS_Kind_Dir) OS_DieF("'%.*s' isn't a folder", Str8Expand(root));
    if (!Sync_ConfigRead(arena, root, &ctx)) OS_DieF("'%.*s' isn't a synced folder yet: see `noodle-sync init`", Str8Expand(root));
    return ctx;
}

int main(int argc, char **argv) {
    Arena  *arena = ArenaAlloc(GB(1));
    String8 cmd   = argc > 1 ? Str8C(argv[1]) : Str8Lit("");
    OS_IgnoreSigpipe();

    if (Str8Match(cmd, Str8Lit("init"))) {
        if (argc < 4) OS_Die(Str8Lit("init takes the server's address and the device's token"));
        String8 url = Str8C(argv[2]), token = Str8C(argv[3]);
        String8 root = folder_of(arena, argc, argv, 4);
        Http http;
        if (!Http_Open(arena, url, token, Str8F(arena, "%.*s/" SYNC_DIR, Str8Expand(root)), &http)) OS_DieF("'%.*s' isn't a server's address (http://… or https://…)", Str8Expand(url));
        if (!OS_MakeDirs(root) || !Sync_ConfigWrite(root, url, token)) OS_DieF("'%.*s' couldn't be made a synced folder", Str8Expand(root));
        /* Asked once now: a wrong address or token is found out here, not later. */
        HttpResponse listed = Http_Do(arena, &http, 0, "GET", Str8Lit("/sync/tree"), Str8Lit(""), Str8Lit(""));
        if (listed.status == 401)      OS_Die(Str8Lit("the server doesn't know that token"));
        else if (listed.status != 200) OS_DieF("the server at %.*s wasn't reached (it's written down all the same: `noodle-sync once` tries again)", Str8Expand(http.base));
        OS_PrintF("'%.*s' is a synced folder now. `noodle-sync run` keeps it the same.\n", Str8Expand(root));
        return 0;
    }

    b32 once = Str8Match(cmd, Str8Lit("once")), status = Str8Match(cmd, Str8Lit("status"));
    if (once || status || Str8Match(cmd, Str8Lit("run"))) {
        SyncCtx ctx = open_folder(arena, folder_of(arena, argc, argv, 2));
        if (!once && !status) { Sync_Run(&ctx); return 0; }
        ctx.dry   = status;
        ctx.fresh = b_true;
        SyncPassResult r = Sync_Pass(&ctx);
        if (!r.reached) OS_Die(Str8Lit("the server wasn't reached"));
        if (status && !r.done) OS_PrintF("nothing to do: both sides are the same\n");
        return r.failed ? 1 : 0;
    }

    OS_WriteAll(cmd.size && !Str8Match(cmd, Str8Lit("help")) && !Str8Match(cmd, Str8Lit("--help")) ? OS_STDERR : OS_STDOUT, Str8C(g_usage));
    return cmd.size ? 2 : 0;
}
