#ifndef OS_UNIX_H
#define OS_UNIX_H

/* For the files that make up os.h on Linux and macOS (os_unix.c, and the one
 * of the system: os_linux.c, os_macos.c). */

/* the OS wants NUL-terminated paths; build them on scratch */
#define WithCPath(var, path, body) do {                         \
        ArenaTemp scratch_ = ScratchGet(0, 0);                  \
        char *var = Str8CStr(scratch_.arena, (path));           \
        body;                                                   \
        ScratchRelease(scratch_);                               \
    } while (0)

#endif /* OS_UNIX_H */
