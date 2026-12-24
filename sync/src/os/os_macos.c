/* macOS's own part of os.h: watching folders, with FSEvents. The rest is
 * os_unix.c.
 *
 * FSEvents tells of everything under a folder, its folders' too, on a queue
 * of its own. A byte down a pipe for each lot it tells of makes that
 * something to wait for with the rest (OS_WaitReadable). Since a folder's
 * folders come with it, one that's under a folder already watched needs
 * nothing done.
 *
 * (Linked with -framework CoreServices: the system's own, not a library
 * brought along.) */
#include "os.h"

#include <CoreServices/CoreServices.h>
#include <dispatch/dispatch.h>
#include <fcntl.h>
#include <limits.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#define OS_WATCH_ROOTS 16

struct OS_Watch {
    Arena           *arena;
    i32              told[2];                    /* a pipe: written by FSEvents' queue, read by whoever waits */
    dispatch_queue_t queue;
    FSEventStreamRef streams[OS_WATCH_ROOTS];
    String8          roots[OS_WATCH_ROOTS];      /* what's watched, each with all under it */
    u32              count;
};

/* Something happened under a watched folder. What this program keeps of its
 * own there (.noodle-sync) changes at every pass, and is nothing to tell of:
 * it would have the program answer its own writing without end. */
internal void os_watch_told(ConstFSEventStreamRef stream, void *info, size_t count, void *paths,
                            const FSEventStreamEventFlags flags[], const FSEventStreamEventId ids[]) {
    (void)stream; (void)flags; (void)ids;
    OS_Watch *watch = (OS_Watch*)info;
    char **changed = (char**)paths;
    for (size_t i = 0; i < count; i++) {
        if (strstr(changed[i], "/.noodle-sync")) continue;
        char one = 1;
        if (write(watch->told[1], &one, 1) < 0) { /* the pipe is full: whoever waits has plenty to wake for */ }
        return;
    }
}

OS_Watch *OS_WatchAlloc(Arena *arena) {
    OS_Watch *w = PushStruct(arena, OS_Watch);
    if (pipe(w->told) != 0) return 0;
    for (u32 i = 0; i < 2; i++) {
        fcntl(w->told[i], F_SETFD, FD_CLOEXEC);
        fcntl(w->told[i], F_SETFL, fcntl(w->told[i], F_GETFL) | O_NONBLOCK);
    }
    w->arena = arena;
    w->queue = dispatch_queue_create("noodle-sync.watch", 0);
    return w;
}

void OS_WatchDir(OS_Watch *watch, String8 dir) {
    ArenaTemp scratch = ScratchGet(0, 0);
    char real[PATH_MAX];
    if (realpath(Str8CStr(scratch.arena, dir), real)) {
        String8 path = Str8C(real);
        b32 covered = b_false;
        for (u32 i = 0; i < watch->count && !covered; i++) {
            String8 root = watch->roots[i];
            covered = path.size >= root.size && MemMatch(path.str, root.str, root.size)
                   && (path.size == root.size || path.str[root.size] == '/');
        }
        if (!covered && watch->count < OS_WATCH_ROOTS) {
            CFStringRef name  = CFStringCreateWithCString(0, real, kCFStringEncodingUTF8);
            CFArrayRef  names = CFArrayCreate(0, (const void**)&name, 1, &kCFTypeArrayCallBacks);
            FSEventStreamContext context = { 0, watch, 0, 0, 0 };
            FSEventStreamRef stream = FSEventStreamCreate(0, os_watch_told, &context, names, kFSEventStreamEventIdSinceNow, 0.1,
                kFSEventStreamCreateFlagFileEvents | kFSEventStreamCreateFlagNoDefer);
            if (stream) {
                FSEventStreamSetDispatchQueue(stream, watch->queue);
                FSEventStreamStart(stream);
                watch->streams[watch->count] = stream;
                watch->roots[watch->count]   = Str8Copy(watch->arena, path);
                watch->count++;
            }
            CFRelease(names);
            CFRelease(name);
        }
    }
    ScratchRelease(scratch);
}

i32 OS_WatchFd(OS_Watch *watch) { return watch->told[0]; }

b32 OS_WatchDrain(OS_Watch *watch) {
    char buf[256];
    b32 any = b_false;
    while (read(watch->told[0], buf, sizeof(buf)) > 0) any = b_true;
    return any;
}
