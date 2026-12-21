#define _GNU_SOURCE
#include "os.h"

#include <unistd.h>
#include <fcntl.h>
#include <dirent.h>
#include <errno.h>
#include <stdlib.h>
#include <time.h>
#include <poll.h>
#include <signal.h>
#include <string.h>
#include <stdarg.h>
#include <stdio.h>   /* vsnprintf, rename */
#include <sys/mman.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <sys/socket.h>
#include <sys/inotify.h>
#include <sys/time.h>
#include <netdb.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <pthread.h>

/* the OS wants NUL-terminated paths; build them on scratch */
#define WithCPath(var, path, body) do {                         \
        ArenaTemp scratch_ = ScratchGet(0, 0);                  \
        char *var = Str8CStr(scratch_.arena, (path));           \
        body;                                                   \
        ScratchRelease(scratch_);                               \
    } while (0)

void OS_WriteAll(i32 fd, String8 s) {
    while (s.size) {
        ssize_t n = write(fd, s.str, s.size);
        if (n < 0) { if (errno == EINTR) continue; return; }
        s = Str8Skip(s, (usize)n);
    }
}

internal void os_vprint(i32 fd, char const *fmt, va_list args) {
    if (!fmt) return;
    ArenaTemp scratch = ScratchGet(0, 0);
    va_list copy;
    va_copy(copy, args);
    char probe[1];
    int need = vsnprintf(probe, sizeof(probe), fmt, copy);
    va_end(copy);
    if (need > 0) {
        char *buf = (char*)ArenaPush(scratch.arena, (usize)need + 1);
        vsnprintf(buf, (usize)need + 1, fmt, args);
        OS_WriteAll(fd, Str8(buf, need));
    }
    ScratchRelease(scratch);
}

void OS_PrintF(char const *fmt, ...)  { va_list a; va_start(a, fmt); os_vprint(OS_STDOUT, fmt, a); va_end(a); }
void OS_EPrintF(char const *fmt, ...) { va_list a; va_start(a, fmt); os_vprint(OS_STDERR, fmt, a); va_end(a); }

void OS_Die(String8 msg) {
    OS_WriteAll(OS_STDERR, Str8Lit("fatal: "));
    OS_WriteAll(OS_STDERR, msg);
    OS_WriteAll(OS_STDERR, Str8Lit("\n"));
    _exit(128);
}

void OS_DieF(char const *fmt, ...) {
    char buf[4096];
    va_list args;
    va_start(args, fmt);
    int n = vsnprintf(buf, sizeof(buf), fmt, args);
    va_end(args);
    OS_Die(Str8(buf, Clamp(0, n, (int)sizeof(buf) - 1)));
}

void OS_Exit(i32 code) { _exit(code); }

void *OS_MemReserve(usize size) {
    void *mem = mmap(0, size, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0);
    if (mem == MAP_FAILED) OS_Die(Str8Lit("mmap reserve failed"));
    return mem;
}

void OS_MemRelease(void *ptr, usize size) { munmap(ptr, size); }

OS_Stat OS_StatPath(String8 path) {
    OS_Stat r = {0};
    struct stat st;
    int rc;
    WithCPath(p, path, rc = lstat(p, &st));
    if (rc != 0) return r;
    r.kind     = S_ISREG(st.st_mode) ? OS_Kind_File : S_ISDIR(st.st_mode) ? OS_Kind_Dir : OS_Kind_Other;
    r.size     = (u64)st.st_size;
    r.mtime_ms = (u64)st.st_mtim.tv_sec * 1000 + (u64)st.st_mtim.tv_nsec / 1000000;
    return r;
}

i32 OS_FileOpenRead(String8 path) {
    i32 fd;
    WithCPath(p, path, fd = open(p, O_RDONLY | O_CLOEXEC));
    return fd;
}

i32 OS_FileOpenWrite(String8 path) {
    i32 fd;
    WithCPath(p, path, fd = open(p, O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC, 0644));
    return fd;
}

void OS_Close(i32 fd) { if (fd >= 0) close(fd); }

isize OS_ReadSome(i32 fd, void *buf, usize size) {
    for (;;) {
        ssize_t n = read(fd, buf, size);
        if (n < 0 && errno == EINTR) continue;
        return (isize)n;
    }
}

b32 OS_WriteFull(i32 fd, String8 s) {
    while (s.size) {
        ssize_t n = write(fd, s.str, s.size);
        if (n < 0) { if (errno == EINTR) continue; return b_false; }
        s = Str8Skip(s, (usize)n);
    }
    return b_true;
}

String8 OS_FileRead(Arena *arena, String8 path) {
    i32 fd = OS_FileOpenRead(path);
    if (fd < 0) return Str8(0, 0);
    struct stat st;
    if (fstat(fd, &st) != 0 || !S_ISREG(st.st_mode)) { close(fd); return Str8(0, 0); }
    usize pos = ArenaPos(arena);
    u8 *buf = (u8*)ArenaPushAligned(arena, (usize)st.st_size + 1, 1);
    usize got = 0;
    while (got < (usize)st.st_size) {
        isize n = OS_ReadSome(fd, buf + got, (usize)st.st_size - got);
        if (n <= 0) break;
        got += (usize)n;
    }
    close(fd);
    if (got != (usize)st.st_size) { ArenaPopTo(arena, pos); return Str8(0, 0); }
    return Str8(buf, got);
}

b32 OS_FileWrite(String8 path, String8 data) {
    ArenaTemp scratch = ScratchGet(0, 0);
    char *final = Str8CStr(scratch.arena, path);
    char *tmp   = Str8CStr(scratch.arena, Str8Cat2(scratch.arena, path, Str8Lit(".tmp")));
    b32 ok = b_false;
    i32 fd = open(tmp, O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC, 0600);
    if (fd >= 0) {
        ok = OS_WriteFull(fd, data) && fsync(fd) == 0;
        close(fd);
        ok = ok && rename(tmp, final) == 0;
        if (!ok) unlink(tmp);
    }
    ScratchRelease(scratch);
    return ok;
}

b32 OS_Rename(String8 from, String8 to) {
    ArenaTemp scratch = ScratchGet(0, 0);
    b32 ok = rename(Str8CStr(scratch.arena, from), Str8CStr(scratch.arena, to)) == 0;
    ScratchRelease(scratch);
    return ok;
}

b32 OS_Remove(String8 path) {
    b32 ok;
    WithCPath(p, path, ok = unlink(p) == 0 || rmdir(p) == 0);
    return ok;
}

b32 OS_MakeDirs(String8 path) {
    ArenaTemp scratch = ScratchGet(0, 0);
    char *p = Str8CStr(scratch.arena, path);
    b32 ok = b_true;
    for (usize i = 1; i <= path.size && ok; i++) {
        if (p[i] != '/' && p[i] != 0) continue;
        char keep = p[i];
        p[i] = 0;
        if (mkdir(p, 0755) != 0 && errno != EEXIST) ok = b_false;
        p[i] = keep;
    }
    ScratchRelease(scratch);
    return ok && OS_StatPath(path).kind == OS_Kind_Dir;
}

OS_DirEntries OS_DirList(Arena *arena, String8 dir) {
    OS_DirEntries r = {0};
    DIR *d;
    WithCPath(p, dir, d = opendir(p));
    if (!d) return r;
    u32 cap = 64;
    r.names = PushArray(arena, String8, cap);
    r.kinds = PushArray(arena, u8, cap);
    struct dirent *e;
    while ((e = readdir(d)) != 0) {
        if (e->d_name[0] == '.' && (e->d_name[1] == 0 || (e->d_name[1] == '.' && e->d_name[2] == 0))) continue;
        if (r.count == cap) {
            String8 *names = PushArray(arena, String8, cap * 2);
            u8      *kinds = PushArray(arena, u8, cap * 2);
            MemCopy(names, r.names, sizeof(String8) * cap);
            MemCopy(kinds, r.kinds, cap);
            r.names = names; r.kinds = kinds; cap *= 2;
        }
        r.names[r.count] = Str8Copy(arena, Str8C(e->d_name));
        r.kinds[r.count] = e->d_type == DT_REG ? OS_Kind_File : e->d_type == DT_DIR ? OS_Kind_Dir
                         : e->d_type == DT_UNKNOWN ? OS_Kind_None : OS_Kind_Other;
        r.count++;
    }
    closedir(d);
    return r;
}

u64 OS_TimeMs(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (u64)ts.tv_sec * 1000 + (u64)ts.tv_nsec / 1000000;
}

u64 OS_TimeUnixMs(void) {
    struct timespec ts;
    clock_gettime(CLOCK_REALTIME, &ts);
    return (u64)ts.tv_sec * 1000 + (u64)ts.tv_nsec / 1000000;
}

void OS_SleepMs(u32 ms) {
    struct timespec ts = { ms / 1000, (long)(ms % 1000) * 1000000 };
    while (nanosleep(&ts, &ts) != 0 && errno == EINTR) {}
}

String8 OS_DateStamp(Arena *arena) {
    time_t now = time(0);
    struct tm tm;
    localtime_r(&now, &tm);
    return Str8F(arena, "%04d-%02d-%02d %02d.%02d.%02d", tm.tm_year + 1900, tm.tm_mon + 1, tm.tm_mday, tm.tm_hour, tm.tm_min, tm.tm_sec);
}

String8 OS_GetCwd(Arena *arena) {
    char buf[4096];
    if (!getcwd(buf, sizeof(buf))) return Str8(0, 0);
    return Str8Copy(arena, Str8C(buf));
}

String8 OS_HostName(Arena *arena) {
    char buf[256];
    if (gethostname(buf, sizeof(buf)) != 0) return Str8Lit("this machine");
    buf[sizeof(buf) - 1] = 0;
    return Str8Copy(arena, Str8C(buf));
}

void OS_IgnoreSigpipe(void) { signal(SIGPIPE, SIG_IGN); }

i32 OS_TcpConnect(String8 host, u16 port, u32 quiet_ms) {
    ArenaTemp scratch = ScratchGet(0, 0);
    char *h = Str8CStr(scratch.arena, host);
    char service[8];
    snprintf(service, sizeof(service), "%u", (unsigned)port);
    struct addrinfo hints = {0}, *res = 0;
    hints.ai_socktype = SOCK_STREAM;
    i32 fd = -1;
    if (getaddrinfo(h, service, &hints, &res) == 0) {
        for (struct addrinfo *a = res; a && fd < 0; a = a->ai_next) {
            fd = socket(a->ai_family, a->ai_socktype | SOCK_CLOEXEC, a->ai_protocol);
            if (fd < 0) continue;
            if (connect(fd, a->ai_addr, a->ai_addrlen) != 0) { close(fd); fd = -1; }
        }
        freeaddrinfo(res);
    }
    if (fd >= 0) {
        int one = 1;
        setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &one, sizeof(one));
        if (quiet_ms) {
            struct timeval tv = { quiet_ms / 1000, (quiet_ms % 1000) * 1000 };
            setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof(tv));
            setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &tv, sizeof(tv));
        }
    }
    ScratchRelease(scratch);
    return fd;
}

OS_Proc OS_ProcStart(String8 *argv, u32 argc) {
    OS_Proc proc = { 0, -1 };
    ArenaTemp scratch = ScratchGet(0, 0);
    char **cargv = PushArray(scratch.arena, char*, argc + 1);
    for (u32 i = 0; i < argc; i++) cargv[i] = Str8CStr(scratch.arena, argv[i]);
    int out[2];
    if (pipe2(out, O_CLOEXEC) == 0) {
        pid_t pid = fork();
        if (pid == 0) {
            dup2(out[1], 1);
            int nul = open("/dev/null", O_RDONLY);
            if (nul >= 0) dup2(nul, 0);
            execvp(cargv[0], cargv);
            _exit(127);
        }
        close(out[1]);
        if (pid > 0) { proc.pid = pid; proc.out = out[0]; } else close(out[0]);
    }
    ScratchRelease(scratch);
    return proc;
}

i32 OS_ProcWait(OS_Proc *proc) {
    if (!proc->pid) return 127;
    OS_Close(proc->out);
    int status = 0;
    while (waitpid((pid_t)proc->pid, &status, 0) < 0 && errno == EINTR) {}
    proc->pid = 0; proc->out = -1;
    return WIFEXITED(status) ? WEXITSTATUS(status) : 128;
}

void OS_ProcStop(OS_Proc *proc) {
    if (!proc->pid) return;
    kill((pid_t)proc->pid, SIGTERM);
    OS_ProcWait(proc);
}

typedef struct { OS_ThreadFn *fn; void *ctx; } os_thread_start;

internal void *os_thread_main(void *p) {
    os_thread_start *st = (os_thread_start*)p;
    st->fn(st->ctx);
    ScratchThreadFree();   /* thread-local scratch reservations die with the thread */
    return 0;
}

void OS_ParallelRun(u32 count, OS_ThreadFn *fn, void *ctx) {
    if (count <= 1) { fn(ctx); return; }
    pthread_t threads[64];
    count = Min(count, (u32)ArrayCount(threads) + 1);
    os_thread_start st = { fn, ctx };
    u32 started = 0;
    for (u32 i = 1; i < count; i++) {
        if (pthread_create(&threads[started], 0, os_thread_main, &st) == 0) started++;
    }
    fn(ctx);
    for (u32 i = 0; i < started; i++) pthread_join(threads[i], 0);
}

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

u32 OS_WaitReadable(i32 *fds, u32 count, u32 timeout_ms) {
    struct pollfd p[8];
    Assert(count <= ArrayCount(p));
    for (u32 i = 0; i < count; i++) { p[i].fd = fds[i]; p[i].events = POLLIN; p[i].revents = 0; }
    int rc = poll(p, count, (int)timeout_ms);
    u32 mask = 0;
    if (rc > 0) for (u32 i = 0; i < count; i++) if (p[i].revents & (POLLIN | POLLHUP | POLLERR)) mask |= 1u << i;
    return mask;
}
