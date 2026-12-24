/* Windows' os.h, on Win32 alone.
 *
 * What the rest of the program holds are small numbers, as on the other
 * systems (a file, a socket, a pipe from a program it started, the watch):
 * here they're places in a table of what Windows calls them by.
 *
 * Paths are UTF-8 with '/' between their parts, as everywhere in the
 * program, and are made wide for Windows as they're handed to it (which
 * takes '/' too). A name Windows wouldn't keep as it's written (one with
 * \ : * ? " < > | in it, or ending in a dot or a space) is refused where a
 * file would be made: "a:b" would otherwise be written into a stream of "a".
 *
 * (Linked with ws2_32 and shell32: the system's own.) */
#define WIN32_LEAN_AND_MEAN
#define _WIN32_WINNT 0x0A00
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <shellapi.h>
#include <stdarg.h>
#include <stdio.h>   /* vsnprintf */

#include "os.h"

/* ---- the table ---------------------------------------------------------- */

typedef enum { OS_Slot_Free = 0, OS_Slot_File, OS_Slot_Pipe, OS_Slot_Socket, OS_Slot_Watch } os_slot_kind;
typedef struct { os_slot_kind kind; HANDLE handle; SOCKET socket; } os_slot;

global os_slot          g_slots[256];
global CRITICAL_SECTION g_slots_lock;

internal i32 os_slot_take(os_slot_kind kind, HANDLE handle, SOCKET socket) {
    i32 at = -1;
    EnterCriticalSection(&g_slots_lock);
    for (i32 i = 3; i < (i32)ArrayCount(g_slots) && at < 0; i++) {       /* (0, 1 and 2 are the program's in, out and err) */
        if (g_slots[i].kind == OS_Slot_Free) { g_slots[i] = (os_slot){ kind, handle, socket }; at = i; }
    }
    LeaveCriticalSection(&g_slots_lock);
    return at;
}

internal os_slot os_slot_of(i32 fd) {
    os_slot none = {0};
    if (fd == OS_STDOUT) return (os_slot){ OS_Slot_File, GetStdHandle(STD_OUTPUT_HANDLE), 0 };
    if (fd == OS_STDERR) return (os_slot){ OS_Slot_File, GetStdHandle(STD_ERROR_HANDLE), 0 };
    if (fd < 3 || fd >= (i32)ArrayCount(g_slots)) return none;
    EnterCriticalSection(&g_slots_lock);
    os_slot slot = g_slots[fd];
    LeaveCriticalSection(&g_slots_lock);
    return slot;
}

/* ---- memory: reserved at once, there as it's first touched -------------- */

/* An arena reserves far more than it will use (gigabytes), counting on memory
 * being there only once it's written to. Windows keeps what's reserved and
 * what's there apart: so it's reserved, and a page that's touched before it's
 * there is put there then, in the handler below, and the touch done again. */
typedef struct { u8 *base; usize size; } os_reserve;
global os_reserve g_reserves[512];
global LONG       g_reserve_count;
#define OS_COMMIT_STEP MB(1)

internal LONG CALLBACK os_commit_on_touch(EXCEPTION_POINTERS *e) {
    if (e->ExceptionRecord->ExceptionCode != EXCEPTION_ACCESS_VIOLATION) return EXCEPTION_CONTINUE_SEARCH;
    u8 *at = (u8*)e->ExceptionRecord->ExceptionInformation[1];
    for (LONG i = 0; i < g_reserve_count; i++) {
        os_reserve r = g_reserves[i];
        if (!r.base || at < r.base || at >= r.base + r.size) continue;
        usize from = ((usize)(at - r.base) / OS_COMMIT_STEP) * OS_COMMIT_STEP;
        usize size = Min((usize)OS_COMMIT_STEP, r.size - from);
        return VirtualAlloc(r.base + from, size, MEM_COMMIT, PAGE_READWRITE) ? EXCEPTION_CONTINUE_EXECUTION : EXCEPTION_CONTINUE_SEARCH;
    }
    return EXCEPTION_CONTINUE_SEARCH;
}

void *OS_MemReserve(usize size) {
    void *mem = VirtualAlloc(0, size, MEM_RESERVE, PAGE_READWRITE);
    if (!mem) OS_Die(Str8Lit("reserving memory failed"));
    LONG at = InterlockedIncrement(&g_reserve_count) - 1;
    if (at >= (LONG)ArrayCount(g_reserves)) OS_Die(Str8Lit("too many arenas"));
    g_reserves[at] = (os_reserve){ (u8*)mem, size };
    return mem;
}

void OS_MemRelease(void *ptr, usize size) {
    (void)size;
    for (LONG i = 0; i < g_reserve_count; i++) if (g_reserves[i].base == (u8*)ptr) g_reserves[i].base = 0;
    VirtualFree(ptr, 0, MEM_RELEASE);
}

/* Before main: what the rest counts on being there. */
__attribute__((constructor)) internal void os_begin(void) {
    InitializeCriticalSection(&g_slots_lock);
    AddVectoredExceptionHandler(1, os_commit_on_touch);
    WSADATA wsa;
    WSAStartup(MAKEWORD(2, 2), &wsa);
    SetConsoleOutputCP(CP_UTF8);
}

/* ---- text: UTF-8 here, wide for Windows --------------------------------- */

internal wchar_t *os_wide(Arena *arena, String8 s) {
    int need = MultiByteToWideChar(CP_UTF8, 0, (char const*)s.str, (int)s.size, 0, 0);
    wchar_t *w = PushArray(arena, wchar_t, (usize)need + 1);
    MultiByteToWideChar(CP_UTF8, 0, (char const*)s.str, (int)s.size, w, need);
    w[need] = 0;
    return w;
}

internal String8 os_narrow(Arena *arena, wchar_t const *w) {
    int need = WideCharToMultiByte(CP_UTF8, 0, w, -1, 0, 0, 0, 0);
    if (need <= 1) return Str8(0, 0);
    u8 *s = (u8*)ArenaPushAligned(arena, (usize)need, 1);
    WideCharToMultiByte(CP_UTF8, 0, w, -1, (char*)s, need, 0, 0);
    return Str8(s, (usize)need - 1);
}

#define WithWPath(var, path, body) do {                         \
        ArenaTemp scratch_ = ScratchGet(0, 0);                  \
        wchar_t *var = os_wide(scratch_.arena, (path));         \
        body;                                                   \
        ScratchRelease(scratch_);                               \
    } while (0)

/* Is the path's last name one Windows keeps as it's written? */
internal b32 os_name_kept(String8 path) {
    usize from = path.size;
    while (from > 0 && path.str[from - 1] != '/' && path.str[from - 1] != '\\') from--;
    String8 name = Str8Skip(path, from);
    if (!name.size) return b_false;
    for (usize i = 0; i < name.size; i++) {
        u8 c = name.str[i];
        if (c < 32 || c == ':' || c == '*' || c == '?' || c == '"' || c == '<' || c == '>' || c == '|') return b_false;
    }
    u8 last = name.str[name.size - 1];
    return last != '.' && last != ' ';
}

/* ---- printing, and giving up -------------------------------------------- */

void OS_WriteAll(i32 fd, String8 s) { OS_WriteFull(fd, s); }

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
    ExitProcess(128);
}

void OS_DieF(char const *fmt, ...) {
    char buf[4096];
    va_list args;
    va_start(args, fmt);
    int n = vsnprintf(buf, sizeof(buf), fmt, args);
    va_end(args);
    OS_Die(Str8(buf, Clamp(0, n, (int)sizeof(buf) - 1)));
}

void OS_Exit(i32 code) { ExitProcess((UINT)code); }

/* ---- files -------------------------------------------------------------- */

/* A file's time as Windows counts it (100 ns since 1601), in milliseconds since 1970. */
internal u64 os_unix_ms(FILETIME t) { return ((((u64)t.dwHighDateTime << 32) | t.dwLowDateTime) - 116444736000000000ULL) / 10000; }

OS_Stat OS_StatPath(String8 path) {
    OS_Stat r = {0};
    WIN32_FILE_ATTRIBUTE_DATA about;
    BOOL ok;
    WithWPath(p, path, ok = GetFileAttributesExW(p, GetFileExInfoStandard, &about));
    if (!ok) return r;
    r.kind     = about.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT ? OS_Kind_Other
               : about.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY ? OS_Kind_Dir : OS_Kind_File;
    r.size     = ((u64)about.nFileSizeHigh << 32) | about.nFileSizeLow;
    r.mtime_ms = os_unix_ms(about.ftLastWriteTime);
    return r;
}

internal i32 os_open(String8 path, DWORD access, DWORD how) {
    HANDLE h;
    WithWPath(p, path, h = CreateFileW(p, access, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, 0, how, FILE_ATTRIBUTE_NORMAL, 0));
    if (h == INVALID_HANDLE_VALUE) return -1;
    i32 fd = os_slot_take(OS_Slot_File, h, 0);
    if (fd < 0) CloseHandle(h);
    return fd;
}

i32 OS_FileOpenRead(String8 path)  { return os_open(path, GENERIC_READ, OPEN_EXISTING); }
i32 OS_FileOpenWrite(String8 path) { return os_name_kept(path) ? os_open(path, GENERIC_WRITE, CREATE_ALWAYS) : -1; }

void OS_Close(i32 fd) {
    if (fd < 3 || fd >= (i32)ArrayCount(g_slots)) return;
    EnterCriticalSection(&g_slots_lock);
    os_slot slot = g_slots[fd];
    g_slots[fd].kind = OS_Slot_Free;
    LeaveCriticalSection(&g_slots_lock);
    if (slot.kind == OS_Slot_Socket) closesocket(slot.socket);
    else if (slot.kind == OS_Slot_File || slot.kind == OS_Slot_Pipe) CloseHandle(slot.handle);
}

isize OS_ReadSome(i32 fd, void *buf, usize size) {
    os_slot slot = os_slot_of(fd);
    if (slot.kind == OS_Slot_Socket) return (isize)recv(slot.socket, (char*)buf, (int)Min(size, (usize)1 << 30), 0);
    if (slot.kind != OS_Slot_File && slot.kind != OS_Slot_Pipe) return -1;
    DWORD got = 0;
    /* (A pipe whose other end is closed has nothing more: that's its end, not a failure.) */
    if (!ReadFile(slot.handle, buf, (DWORD)Min(size, (usize)1 << 30), &got, 0)) return GetLastError() == ERROR_BROKEN_PIPE ? 0 : -1;
    return (isize)got;
}

b32 OS_WriteFull(i32 fd, String8 s) {
    os_slot slot = os_slot_of(fd);
    while (s.size) {
        isize n;
        if (slot.kind == OS_Slot_Socket) n = send(slot.socket, (char const*)s.str, (int)Min(s.size, (usize)1 << 30), 0);
        else if (slot.kind == OS_Slot_File || slot.kind == OS_Slot_Pipe) {
            DWORD put = 0;
            n = WriteFile(slot.handle, s.str, (DWORD)Min(s.size, (usize)1 << 30), &put, 0) ? (isize)put : -1;
        } else n = -1;
        if (n <= 0) return b_false;
        s = Str8Skip(s, (usize)n);
    }
    return b_true;
}

String8 OS_FileRead(Arena *arena, String8 path) {
    if (OS_StatPath(path).kind != OS_Kind_File) return Str8(0, 0);
    i32 fd = OS_FileOpenRead(path);
    if (fd < 0) return Str8(0, 0);
    LARGE_INTEGER size;
    if (!GetFileSizeEx(os_slot_of(fd).handle, &size)) { OS_Close(fd); return Str8(0, 0); }
    usize pos = ArenaPos(arena), want = (usize)size.QuadPart, got = 0;
    u8 *buf = (u8*)ArenaPushAligned(arena, want + 1, 1);
    while (got < want) {
        isize n = OS_ReadSome(fd, buf + got, want - got);
        if (n <= 0) break;
        got += (usize)n;
    }
    OS_Close(fd);
    if (got != want) { ArenaPopTo(arena, pos); return Str8(0, 0); }
    return Str8(buf, got);
}

b32 OS_Rename(String8 from, String8 to) {
    if (!os_name_kept(to)) return b_false;
    ArenaTemp scratch = ScratchGet(0, 0);
    b32 ok = MoveFileExW(os_wide(scratch.arena, from), os_wide(scratch.arena, to), MOVEFILE_REPLACE_EXISTING) != 0;
    ScratchRelease(scratch);
    return ok;
}

/* (Its owner's only, as on the other systems: here that's where it's put, a
 * folder of the person's own, and not something said of the file.) */
b32 OS_FileWrite(String8 path, String8 data) {
    ArenaTemp scratch = ScratchGet(0, 0);
    String8 tmp = Str8Cat2(scratch.arena, path, Str8Lit(".tmp"));
    b32 ok = b_false;
    i32 fd = OS_FileOpenWrite(tmp);
    if (fd >= 0) {
        ok = OS_WriteFull(fd, data) && FlushFileBuffers(os_slot_of(fd).handle);
        OS_Close(fd);
        ok = ok && OS_Rename(tmp, path);
        if (!ok) OS_Remove(tmp);
    }
    ScratchRelease(scratch);
    return ok;
}

b32 OS_Remove(String8 path) {
    b32 ok;
    WithWPath(p, path, {
        /* (A file marked read-only can't be removed until it isn't.) */
        DWORD about = GetFileAttributesW(p);
        if (about != INVALID_FILE_ATTRIBUTES && (about & FILE_ATTRIBUTE_READONLY)) SetFileAttributesW(p, about & ~(DWORD)FILE_ATTRIBUTE_READONLY);
        ok = DeleteFileW(p) || RemoveDirectoryW(p);
    });
    return ok;
}

b32 OS_MakeDirs(String8 path) {
    ArenaTemp scratch = ScratchGet(0, 0);
    /* Each folder on the way, from the top: one that's there (or is a drive, "C:") is passed over. */
    for (usize i = 1; i <= path.size; i++) {
        if (i < path.size && path.str[i] != '/' && path.str[i] != '\\') continue;
        String8 upto = Str8Prefix(path, i);
        if (upto.size == 2 && upto.str[1] == ':') continue;
        if (OS_StatPath(upto).kind == OS_Kind_None && os_name_kept(upto)) CreateDirectoryW(os_wide(scratch.arena, upto), 0);
    }
    ScratchRelease(scratch);
    return OS_StatPath(path).kind == OS_Kind_Dir;
}

OS_DirEntries OS_DirList(Arena *arena, String8 dir) {
    OS_DirEntries r = {0};
    ArenaTemp scratch = ScratchGet(&arena, 1);
    WIN32_FIND_DATAW found;
    HANDLE h = FindFirstFileW(os_wide(scratch.arena, Str8Cat2(scratch.arena, dir, Str8Lit("/*"))), &found);
    if (h != INVALID_HANDLE_VALUE) {
        u32 cap = 64;
        r.names = PushArray(arena, String8, cap);
        r.kinds = PushArray(arena, u8, cap);
        do {
            wchar_t const *n = found.cFileName;
            if (n[0] == L'.' && (n[1] == 0 || (n[1] == L'.' && n[2] == 0))) continue;
            if (r.count == cap) {
                String8 *names = PushArray(arena, String8, cap * 2);
                u8      *kinds = PushArray(arena, u8, cap * 2);
                MemCopy(names, r.names, sizeof(String8) * cap);
                MemCopy(kinds, r.kinds, cap);
                r.names = names; r.kinds = kinds; cap *= 2;
            }
            r.names[r.count] = os_narrow(arena, n);
            r.kinds[r.count] = found.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT ? OS_Kind_Other
                             : found.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY ? OS_Kind_Dir : OS_Kind_File;
            r.count++;
        } while (FindNextFileW(h, &found));
        FindClose(h);
    }
    ScratchRelease(scratch);
    return r;
}

/* ---- time --------------------------------------------------------------- */

u64 OS_TimeMs(void) { return GetTickCount64(); }

u64 OS_TimeUnixMs(void) {
    FILETIME now;
    GetSystemTimeAsFileTime(&now);
    return os_unix_ms(now);
}

void OS_SleepMs(u32 ms) { Sleep(ms); }

String8 OS_DateStamp(Arena *arena) {
    SYSTEMTIME t;
    GetLocalTime(&t);
    return Str8F(arena, "%04d-%02d-%02d %02d.%02d.%02d", t.wYear, t.wMonth, t.wDay, t.wHour, t.wMinute, t.wSecond);
}

/* ---- misc --------------------------------------------------------------- */

/* A path as Windows writes one, with '/' between its parts. */
internal String8 os_slashed(Arena *arena, wchar_t const *w) {
    String8 s = os_narrow(arena, w);
    for (usize i = 0; i < s.size; i++) if (s.str[i] == '\\') s.str[i] = '/';
    return s;
}

u32 OS_Args(Arena *arena, int argc, char **argv, String8 **out) {
    (void)argc; (void)argv;       /* (they're in the system's old encoding: the command line is asked for as it was typed) */
    int count = 0;
    wchar_t **wide = CommandLineToArgvW(GetCommandLineW(), &count);
    *out = PushArray(arena, String8, (usize)Max(count, 1));
    for (int i = 0; i < count; i++) (*out)[i] = os_narrow(arena, wide[i]);
    LocalFree(wide);
    return (u32)count;
}

String8 OS_GetCwd(Arena *arena) {
    wchar_t buf[4096];
    if (!GetCurrentDirectoryW(ArrayCount(buf), buf)) return Str8(0, 0);
    return os_slashed(arena, buf);
}

String8 OS_FullPath(Arena *arena, String8 path) {
    ArenaTemp scratch = ScratchGet(&arena, 1);
    wchar_t buf[4096];
    String8 full = path;
    if (GetFullPathNameW(os_wide(scratch.arena, path), ArrayCount(buf), buf, 0)) full = os_slashed(arena, buf);
    ScratchRelease(scratch);
    return full;
}

String8 OS_HostName(Arena *arena) {
    wchar_t buf[256];
    DWORD size = ArrayCount(buf);
    if (!GetComputerNameW(buf, &size)) return Str8Lit("this machine");
    return os_narrow(arena, buf);
}

void OS_IgnoreSigpipe(void) { /* (Windows has none: a closed peer is an error where it's written to) */ }

/* ---- tcp ---------------------------------------------------------------- */

i32 OS_TcpConnect(String8 host, u16 port, u32 quiet_ms) {
    ArenaTemp scratch = ScratchGet(0, 0);
    char *h = Str8CStr(scratch.arena, host);
    char service[8];
    snprintf(service, sizeof(service), "%u", (unsigned)port);
    struct addrinfo hints = {0}, *res = 0;
    hints.ai_socktype = SOCK_STREAM;
    SOCKET s = INVALID_SOCKET;
    if (getaddrinfo(h, service, &hints, &res) == 0) {
        for (struct addrinfo *a = res; a && s == INVALID_SOCKET; a = a->ai_next) {
            /* (not one a program started later is left holding) */
            s = WSASocketW(a->ai_family, a->ai_socktype, a->ai_protocol, 0, 0, WSA_FLAG_NO_HANDLE_INHERIT);
            if (s == INVALID_SOCKET) continue;
            if (connect(s, a->ai_addr, (int)a->ai_addrlen) != 0) { closesocket(s); s = INVALID_SOCKET; }
        }
        freeaddrinfo(res);
    }
    i32 fd = -1;
    if (s != INVALID_SOCKET) {
        BOOL one = TRUE;
        setsockopt(s, IPPROTO_TCP, TCP_NODELAY, (char const*)&one, sizeof(one));
        if (quiet_ms) {
            DWORD ms = quiet_ms;
            setsockopt(s, SOL_SOCKET, SO_RCVTIMEO, (char const*)&ms, sizeof(ms));
            setsockopt(s, SOL_SOCKET, SO_SNDTIMEO, (char const*)&ms, sizeof(ms));
        }
        fd = os_slot_take(OS_Slot_Socket, 0, s);
        if (fd < 0) closesocket(s);
    }
    ScratchRelease(scratch);
    return fd;
}

/* ---- a program run beside this one -------------------------------------- */

/* An argument as CreateProcess wants it in a command line: in quotes, with
 * the quotes in it (and the backslashes before them) marked. */
internal void os_quote(Arena *arena, String8List *line, String8 arg) {
    Str8ListPush(arena, line, Str8Lit("\""));
    usize slashes = 0;
    for (usize i = 0; i < arg.size; i++) {
        u8 c = arg.str[i];
        if (c == '\\') { slashes++; continue; }
        for (usize k = 0; k < (c == '"' ? slashes * 2 + 1 : slashes); k++) Str8ListPush(arena, line, Str8Lit("\\"));
        slashes = 0;
        Str8ListPush(arena, line, Str8Copy(arena, Str8(arg.str + i, 1)));
    }
    for (usize k = 0; k < slashes * 2; k++) Str8ListPush(arena, line, Str8Lit("\\"));
    Str8ListPush(arena, line, Str8Lit("\" "));
}

OS_Proc OS_ProcStart(String8 *argv, u32 argc) {
    OS_Proc proc = { 0, -1 };
    ArenaTemp scratch = ScratchGet(0, 0);
    String8List line = {0};
    for (u32 i = 0; i < argc; i++) os_quote(scratch.arena, &line, argv[i]);
    SECURITY_ATTRIBUTES handed = { sizeof(handed), 0, TRUE };
    HANDLE read_end, write_end;
    if (CreatePipe(&read_end, &write_end, &handed, 0)) {
        SetHandleInformation(read_end, HANDLE_FLAG_INHERIT, 0);          /* this end is ours alone */
        HANDLE nothing = CreateFileW(L"NUL", GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE, &handed, OPEN_EXISTING, 0, 0);
        STARTUPINFOW start = {0};
        start.cb         = sizeof(start);
        start.dwFlags    = STARTF_USESTDHANDLES;
        start.hStdInput  = nothing;
        start.hStdOutput = write_end;
        start.hStdError  = GetStdHandle(STD_ERROR_HANDLE);
        PROCESS_INFORMATION made;
        if (CreateProcessW(0, os_wide(scratch.arena, Str8ListJoin(scratch.arena, &line, Str8Lit(""))), 0, 0, TRUE, CREATE_NO_WINDOW, 0, 0, &start, &made)) {
            CloseHandle(made.hThread);
            proc.pid = (i64)(usize)made.hProcess;
            proc.out = os_slot_take(OS_Slot_Pipe, read_end, 0);
        } else CloseHandle(read_end);
        CloseHandle(write_end);
        if (nothing != INVALID_HANDLE_VALUE) CloseHandle(nothing);
    }
    ScratchRelease(scratch);
    return proc;
}

i32 OS_ProcWait(OS_Proc *proc) {
    if (!proc->pid) return 127;
    HANDLE h = (HANDLE)(usize)proc->pid;
    OS_Close(proc->out);
    DWORD code = 128;
    WaitForSingleObject(h, INFINITE);
    GetExitCodeProcess(h, &code);
    CloseHandle(h);
    proc->pid = 0; proc->out = -1;
    return (i32)code;
}

void OS_ProcStop(OS_Proc *proc) {
    if (!proc->pid) return;
    TerminateProcess((HANDLE)(usize)proc->pid, 1);
    OS_ProcWait(proc);
}

/* ---- threads ------------------------------------------------------------ */

typedef struct { OS_ThreadFn *fn; void *ctx; } os_thread_start;

internal DWORD WINAPI os_thread_main(void *p) {
    os_thread_start *st = (os_thread_start*)p;
    st->fn(st->ctx);
    ScratchThreadFree();   /* thread-local scratch reservations die with the thread */
    return 0;
}

void OS_ParallelRun(u32 count, OS_ThreadFn *fn, void *ctx) {
    if (count <= 1) { fn(ctx); return; }
    HANDLE threads[63];
    count = Min(count, (u32)ArrayCount(threads) + 1);
    os_thread_start st = { fn, ctx };
    u32 started = 0;
    for (u32 i = 1; i < count; i++) {
        threads[started] = CreateThread(0, 0, os_thread_main, &st, 0, 0);
        if (threads[started]) started++;
    }
    fn(ctx);
    for (u32 i = 0; i < started; i++) { WaitForSingleObject(threads[i], INFINITE); CloseHandle(threads[i]); }
}

/* ---- watching a folder -------------------------------------------------- */

/* Windows tells of everything under a folder, its folders' too, when asked
 * to: so the first folder asked for is the one watched, and those under it
 * need nothing done. What this program keeps of its own there (.noodle-sync)
 * changes at every pass and is nothing to tell of. */
struct OS_Watch {
    HANDLE     dir;
    OVERLAPPED asked;
    String8    root;
    Arena     *arena;
    i32        fd;
    b32        pending;              /* something happened that hasn't been taken (OS_WatchDrain) */
    b32        waiting;              /* Windows has been asked, and hasn't answered */
    u8         buf[64 * 1024];
};

internal void os_watch_ask(OS_Watch *w) {
    if (w->dir == INVALID_HANDLE_VALUE || w->waiting) return;
    ResetEvent(w->asked.hEvent);
    w->waiting = ReadDirectoryChangesW(w->dir, w->buf, sizeof(w->buf), TRUE,
        FILE_NOTIFY_CHANGE_FILE_NAME | FILE_NOTIFY_CHANGE_DIR_NAME | FILE_NOTIFY_CHANGE_SIZE | FILE_NOTIFY_CHANGE_LAST_WRITE | FILE_NOTIFY_CHANGE_ATTRIBUTES,
        0, &w->asked, 0) != 0;
}

/* Take what Windows has answered, if it has, and ask again. True if anything worth telling of is pending. */
internal b32 os_watch_look(OS_Watch *w) {
    if (w->dir == INVALID_HANDLE_VALUE) return b_false;
    DWORD size = 0;
    if (w->waiting && GetOverlappedResult(w->dir, &w->asked, &size, FALSE)) {
        w->waiting = b_false;
        if (size == 0) w->pending = b_true;        /* (more happened than there was room to say: something did) */
        for (FILE_NOTIFY_INFORMATION *e = (FILE_NOTIFY_INFORMATION*)w->buf; size; e = (FILE_NOTIFY_INFORMATION*)((u8*)e + e->NextEntryOffset)) {
            static wchar_t const own[] = L".noodle-sync";
            usize chars = e->FileNameLength / sizeof(wchar_t);
            b32 ours = chars >= ArrayCount(own) - 1 && MemMatch(e->FileName, own, sizeof(own) - sizeof(wchar_t))
                    && (chars == ArrayCount(own) - 1 || e->FileName[ArrayCount(own) - 1] == L'\\');
            if (!ours) w->pending = b_true;
            if (!e->NextEntryOffset) break;
        }
        os_watch_ask(w);
    }
    return w->pending;
}

OS_Watch *OS_WatchAlloc(Arena *arena) {
    OS_Watch *w = PushStruct(arena, OS_Watch);
    w->dir          = INVALID_HANDLE_VALUE;
    w->arena        = arena;
    w->asked.hEvent = CreateEventW(0, TRUE, FALSE, 0);
    w->fd           = os_slot_take(OS_Slot_Watch, (HANDLE)w, 0);
    return w->asked.hEvent && w->fd >= 0 ? w : 0;
}

void OS_WatchDir(OS_Watch *watch, String8 dir) {
    if (watch->dir != INVALID_HANDLE_VALUE) return;       /* (one under the folder watched: told of with it) */
    WithWPath(p, dir, watch->dir = CreateFileW(p, FILE_LIST_DIRECTORY, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, 0,
        OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OVERLAPPED, 0));
    watch->root = Str8Copy(watch->arena, dir);
    os_watch_ask(watch);
}

i32 OS_WatchFd(OS_Watch *watch) { return watch->fd; }

b32 OS_WatchDrain(OS_Watch *watch) {
    b32 any = os_watch_look(watch);
    watch->pending = b_false;
    return any;
}

/* ---- waiting ------------------------------------------------------------ */

/* Is there something to read from it now? */
internal b32 os_readable(i32 fd) {
    os_slot slot = os_slot_of(fd);
    if (slot.kind == OS_Slot_Socket) {
        fd_set set;
        FD_ZERO(&set);
        FD_SET(slot.socket, &set);
        struct timeval none = {0, 0};
        return select(0, &set, 0, 0, &none) > 0;
    }
    if (slot.kind == OS_Slot_Pipe) {
        DWORD there = 0;
        return !PeekNamedPipe(slot.handle, 0, 0, 0, &there, 0) || there > 0;      /* (closed at the other end: reading says so) */
    }
    if (slot.kind == OS_Slot_Watch) return os_watch_look((OS_Watch*)slot.handle);
    return slot.kind == OS_Slot_File;
}

/* A socket, a pipe and the watch are three kinds of thing to Windows, with no
 * one way to wait for any of them: each is looked at in turn, a few times a
 * second, until one has something or the time is up. */
u32 OS_WaitReadable(i32 *fds, u32 count, u32 timeout_ms) {
    u64 until = OS_TimeMs() + timeout_ms;
    for (;;) {
        u32 mask = 0;
        for (u32 i = 0; i < count; i++) if (fds[i] >= 0 && os_readable(fds[i])) mask |= 1u << i;
        u64 now = OS_TimeMs();
        if (mask || now >= until) return mask;
        Sleep((DWORD)Min((u64)20, until - now));
    }
}
