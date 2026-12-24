#ifndef OS_H
#define OS_H

#include "../base/base_types.h"
#include "../base/base_arena.h"
#include "../base/base_string.h"

/* Everything that touches the operating system (a subset of gyt's os.h,
 * and what watching a folder needs). One implementation a system:
 * os_unix.c with os_linux.c or os_macos.c (which watch folders, each its
 * own way), and os_windows.c. */

#define OS_STDOUT 1
#define OS_STDERR 2

typedef enum {
    OS_Kind_None = 0,   /* does not exist */
    OS_Kind_File,
    OS_Kind_Dir,
    OS_Kind_Other,      /* symlink, fifo, device... */
} OS_Kind;

typedef struct {
    OS_Kind kind;
    u64     size;
    u64     mtime_ms;   /* milliseconds since 1970 */
} OS_Stat;

/* printing, and giving up */
void    OS_WriteAll(i32 fd, String8 s);
void    OS_PrintF(char const *fmt, ...) __attribute__((format(printf, 1, 2)));
void    OS_EPrintF(char const *fmt, ...) __attribute__((format(printf, 1, 2)));
void    OS_Die(String8 msg) __attribute__((noreturn));
void    OS_DieF(char const *fmt, ...) __attribute__((noreturn, format(printf, 1, 2)));

/* memory */
void   *OS_MemReserve(usize size);
void    OS_MemRelease(void *ptr, usize size);

/* files (paths are UTF-8, their parts set apart by '/') */
OS_Stat OS_StatPath(String8 path);                 /* does not follow symlinks */
String8 OS_FileRead(Arena *arena, String8 path);   /* empty on error */
b32     OS_FileWrite(String8 path, String8 data);  /* tmp + rename; its owner's only */
i32     OS_FileOpenRead(String8 path);             /* -1 on error */
i32     OS_FileOpenWrite(String8 path);            /* made or emptied; -1 on error */
void    OS_Close(i32 fd);
isize   OS_ReadSome(i32 fd, void *buf, usize size);   /* <= 0 on EOF / error */
b32     OS_WriteFull(i32 fd, String8 s);
b32     OS_Rename(String8 from, String8 to);
b32     OS_Remove(String8 path);                   /* a file or an empty directory */
b32     OS_MakeDirs(String8 path);                 /* mkdir -p */

/* direct children names (not paths) with their kind, excluding . and .. */
typedef struct { String8 *names; u8 *kinds; u32 count; } OS_DirEntries;
OS_DirEntries OS_DirList(Arena *arena, String8 dir);

/* time */
u64     OS_TimeMs(void);                           /* monotonic */
u64     OS_TimeUnixMs(void);                       /* wall clock */
void    OS_SleepMs(u32 ms);
String8 OS_DateStamp(Arena *arena);                /* now, here: "2026-12-21 10.33.07" (fit for a file's name) */

/* misc */
/* The arguments as UTF-8, the program's name first (`argv` is main's: used where it's already that). */
u32     OS_Args(Arena *arena, int argc, char **argv, String8 **out);
String8 OS_GetCwd(Arena *arena);
/* A path from the top, its parts set apart by '/' whatever the system writes: what's joined to and compared. */
String8 OS_FullPath(Arena *arena, String8 path);
String8 OS_HostName(Arena *arena);
void    OS_IgnoreSigpipe(void);                    /* a closed peer should be an error, not death */
void    OS_Exit(i32 code) __attribute__((noreturn));

/* tcp */
/* fd or -1. `quiet_ms`: reading or writing that gets nowhere for so long fails (0: waits for ever) */
i32     OS_TcpConnect(String8 host, u16 port, u32 quiet_ms);

/* a program run beside this one (argv[0] looked up in PATH), its stdout
 * read through `out`; stdin closed, stderr this one's */
typedef struct { i64 pid; i32 out; } OS_Proc;      /* pid 0: could not be started */
OS_Proc OS_ProcStart(String8 *argv, u32 argc);
i32     OS_ProcWait(OS_Proc *proc);                /* closes `out`; its exit code */
void    OS_ProcStop(OS_Proc *proc);                /* ends it, and waits */

/* threads: run fn(ctx) on `count` threads (the caller is one of them) and
 * wait for all. Workers pull work themselves, e.g. with AtomicFetchAdd on
 * an index in ctx. */
typedef void OS_ThreadFn(void *ctx);
void    OS_ParallelRun(u32 count, OS_ThreadFn *fn, void *ctx);

/* watching directories: told when anything in one of them is made, written,
 * renamed or removed. Not their subdirectories: add each. */
typedef struct OS_Watch OS_Watch;
OS_Watch *OS_WatchAlloc(Arena *arena);             /* 0: watching isn't to be had */
void    OS_WatchDir(OS_Watch *watch, String8 dir); /* once is enough; again is harmless */
i32     OS_WatchFd(OS_Watch *watch);               /* readable when something happened */
b32     OS_WatchDrain(OS_Watch *watch);            /* take what happened; true if anything did */

/* wait until one of the fds can be read (an fd of -1 is passed over), or
 * the time is up. A bit an fd in the answer; 0: the time was up. */
u32     OS_WaitReadable(i32 *fds, u32 count, u32 timeout_ms);

#endif /* OS_H */
