/* Linux's own part of os.h: watching folders, with inotify. The rest is
 * os_unix.c. */
#define _GNU_SOURCE
#include "os.h"
#include "os_unix.h"

#include <unistd.h>
#include <sys/inotify.h>

struct OS_Watch { i32 fd; };

OS_Watch *OS_WatchAlloc(Arena *arena) {
    i32 fd = inotify_init1(IN_NONBLOCK | IN_CLOEXEC);
    if (fd < 0) return 0;
    OS_Watch *w = PushStruct(arena, OS_Watch);
    w->fd = fd;
    return w;
}

void OS_WatchDir(OS_Watch *watch, String8 dir) {
    /* (adding a directory that's watched answers with the watch it has) */
    WithCPath(p, dir, inotify_add_watch(watch->fd, p,
        IN_CREATE | IN_DELETE | IN_CLOSE_WRITE | IN_MOVED_FROM | IN_MOVED_TO | IN_ATTRIB | IN_ONLYDIR));
}

i32 OS_WatchFd(OS_Watch *watch) { return watch->fd; }

b32 OS_WatchDrain(OS_Watch *watch) {
    char buf[8192];
    b32 any = b_false;
    for (;;) {
        ssize_t n = read(watch->fd, buf, sizeof(buf));
        if (n <= 0) break;
        any = b_true;
    }
    return any;
}
