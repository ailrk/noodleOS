#include "http.h"
#include "../os/os.h"

#define HTTP_BUF      KB(64)
#define HTTP_QUIET_MS (90 * 1000)   /* a server that says nothing for so long is taken to be gone */

internal String8 auth_file(Arena *arena, String8 own) { return Str8Cat2(arena, own, Str8Lit("/auth")); }

b32 Http_AuthWrite(String8 own, String8 token) {
    ArenaTemp scratch = ScratchGet(0, 0);
    b32 ok = OS_FileWrite(auth_file(scratch.arena, own), Str8F(scratch.arena, "Authorization: Bearer %.*s\n", Str8Expand(token)));
    ScratchRelease(scratch);
    return ok;
}

b32 Http_Open(Arena *arena, String8 url, String8 token, String8 own, Http *out) {
    Http h = {0};
    h.tls = Str8HasPrefix(url, Str8Lit("https://"));
    if (!h.tls && !Str8HasPrefix(url, Str8Lit("http://"))) return b_false;
    String8 rest  = Str8Skip(url, h.tls ? 8 : 7);
    usize   slash = Str8FindByte(rest, '/');
    String8 auth  = slash == STR8_NOT_FOUND ? rest : Str8Prefix(rest, slash);
    h.prefix = slash == STR8_NOT_FOUND ? Str8Lit("") : Str8Skip(rest, slash);
    while (h.prefix.size && h.prefix.str[h.prefix.size - 1] == '/') h.prefix = Str8Chop(h.prefix, 1);
    usize colon = Str8FindByteRev(auth, ':');
    h.host = colon == STR8_NOT_FOUND ? auth : Str8Prefix(auth, colon);
    h.port = colon == STR8_NOT_FOUND ? (h.tls ? 443 : 80) : (u16)Str8ToU64(Str8Skip(auth, colon + 1), 10);
    if (!h.host.size || !h.port) return b_false;
    h.host   = Str8Copy(arena, h.host);
    h.prefix = Str8Copy(arena, h.prefix);
    h.base   = Str8F(arena, "%s://%.*s%.*s", h.tls ? "https" : "http", Str8Expand(auth), Str8Expand(h.prefix));
    h.token  = Str8Copy(arena, token);
    h.own    = Str8Copy(arena, own);
    *out = h;
    return b_true;
}

String8 Http_Escape(Arena *arena, String8 s) {
    static char const hex[] = "0123456789ABCDEF";
    u8 *out = (u8*)ArenaPushAligned(arena, s.size * 3 + 1, 1), *p = out;
    for (usize i = 0; i < s.size; i++) {
        u8 c = s.str[i];
        b32 plain = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')
                 || c == '-' || c == '_' || c == '.' || c == '~' || c == '/';
        if (plain) *p++ = c;
        else { *p++ = '%'; *p++ = (u8)hex[c >> 4]; *p++ = (u8)hex[c & 15]; }
    }
    return Str8(out, p - out);
}

/* ------------------------------------------------------------------ */
/* an answer being read: its head, then its body however it's framed   */
/* ------------------------------------------------------------------ */

typedef enum { Body_Length, Body_Chunked, Body_UntilClose } BodyKind;

typedef struct {
    i32      fd;
    u8      *buf;           /* what's been read and not yet taken */
    usize    len, cap;
    BodyKind kind;
    u64      left;          /* Body_Length: bytes still to come; Body_Chunked: of this chunk */
    b32      chunk_end;     /* Body_Chunked: the chunk is over, and the \r\n after it is still to come */
    b32      done;
    b32      broken;        /* the connection ended before the body did */
    b32      closing;       /* the server said it hangs up after this answer */
} Reader;

internal b32 reader_fill(Reader *r) {
    if (r->len == r->cap) return b_false;
    isize n = OS_ReadSome(r->fd, r->buf + r->len, r->cap - r->len);
    if (n <= 0) return b_false;
    r->len += (usize)n;
    return b_true;
}

internal void reader_take(Reader *r, usize n) {
    MemMove(r->buf, r->buf + n, r->len - n);
    r->len -= n;
}

/* a line ending in \r\n, taken; false if the connection ends first */
internal b32 reader_line(Reader *r, Arena *arena, String8 *line) {
    for (;;) {
        for (usize i = 0; i + 1 < r->len; i++) {
            if (r->buf[i] == '\r' && r->buf[i + 1] == '\n') {
                *line = Str8Copy(arena, Str8(r->buf, i));
                reader_take(r, i + 2);
                return b_true;
            }
        }
        if (!reader_fill(r)) return b_false;
    }
}

internal b32 header_is(String8 line, char const *name, String8 *value) {
    String8 n = Str8C(name);
    if (line.size <= n.size || line.str[n.size] != ':') return b_false;
    for (usize i = 0; i < n.size; i++) {
        u8 c = line.str[i];
        if (c >= 'A' && c <= 'Z') c = (u8)(c + 32);
        if (c != n.str[i]) return b_false;
    }
    *value = Str8Trim(Str8Skip(line, n.size + 1));
    return b_true;
}

/* the answer's first line and headers: its status (0: not an answer) */
internal i32 reader_head(Reader *r, Arena *arena, String8 *entry) {
    ArenaTemp scratch = ScratchGet(&arena, 1);
    String8 line;
    i32 status = 0;
    if (reader_line(r, scratch.arena, &line) && Str8HasPrefix(line, Str8Lit("HTTP/1.")) && line.size >= 12) {
        status = (i32)Str8ToU64(Str8Substr(line, 9, 12), 10);
    }
    r->kind = Body_UntilClose;
    while (status && reader_line(r, scratch.arena, &line) && line.size) {
        String8 v;
        if (header_is(line, "content-length", &v))         { r->kind = Body_Length; r->left = Str8ToU64(v, 10); }
        else if (header_is(line, "transfer-encoding", &v)) { if (Str8FindSubstr(v, Str8Lit("chunked")) != STR8_NOT_FOUND) { r->kind = Body_Chunked; r->left = 0; } }
        else if (header_is(line, "x-sync-entry", &v))      { *entry = Str8Copy(arena, v); }
        else if (header_is(line, "connection", &v))        { r->closing = Str8FindSubstr(v, Str8Lit("close")) != STR8_NOT_FOUND; }
    }
    if (r->kind == Body_Length && r->left == 0) r->done = b_true;
    ScratchRelease(scratch);
    return status;
}

/* some of the body into `out` (at most `cap`); 0 when it's over */
internal usize reader_body(Reader *r, u8 *out, usize cap) {
    for (;;) {
        if (r->done) return 0;
        if (r->kind == Body_Chunked && r->left == 0) {
            /* the next chunk's size line, after what ends the last chunk */
            ArenaTemp scratch = ScratchGet(0, 0);
            String8 line = {0};
            b32 ok = b_true;
            while (ok && r->chunk_end && r->len < 2) ok = reader_fill(r);
            if (ok && r->chunk_end) { reader_take(r, 2); r->chunk_end = b_false; }
            ok = ok && reader_line(r, scratch.arena, &line);
            u64 size = ok ? Str8ToU64(Str8Prefix(line, Min(Str8FindByte(line, ';'), line.size)), 16) : 0;
            ScratchRelease(scratch);
            if (!ok) { r->done = r->broken = b_true; return 0; }
            if (size == 0) { r->done = b_true; return 0; }
            r->left = size;
        }
        if (r->len == 0 && !reader_fill(r)) {
            r->done = b_true;
            r->broken = r->kind != Body_UntilClose;
            return 0;
        }
        usize n = Min(r->len, cap);
        if (r->kind != Body_UntilClose) n = (usize)Min((u64)n, r->left);
        MemCopy(out, r->buf, n);
        reader_take(r, n);
        if (r->kind != Body_UntilClose) {
            r->left -= n;
            if (r->kind == Body_Length && r->left == 0) r->done = b_true;
            /* A chunk's end is taken with it when it's there (it nearly always is): then nothing
             * is left lying that would have a held-open answer waited on for more. */
            if (r->kind == Body_Chunked && r->left == 0) {
                r->chunk_end = b_true;
                if (r->len >= 2) { reader_take(r, 2); r->chunk_end = b_false; }
            }
        }
        if (n) return n;
    }
}

/* ------------------------------------------------------------------ */
/* http://, spoken here                                                */
/* ------------------------------------------------------------------ */

/* send the request, over `fd` or (-1) a connection made for it; -1 if that
 * couldn't be done. `lasting`: the connection is asked to be kept after. */
internal i32 plain_send(Http *http, i32 fd, b32 lasting, char const *method, String8 path, String8 send) {
    ArenaTemp scratch = ScratchGet(0, 0);
    if (fd < 0) fd = OS_TcpConnect(http->host, http->port, HTTP_QUIET_MS);
    i32 body = -1;
    b32 ok = fd >= 0;
    u64 size = 0;
    if (ok && send.size) {
        OS_Stat st = OS_StatPath(send);
        body = OS_FileOpenRead(send);
        size = st.size;
        ok = body >= 0 && st.kind == OS_Kind_File;
    }
    if (ok) {
        String8List head = {0};
        Str8ListPushF(scratch.arena, &head, "%s %.*s%.*s HTTP/1.1\r\n", method, Str8Expand(http->prefix), Str8Expand(path));
        Str8ListPushF(scratch.arena, &head, "Host: %.*s:%u\r\n", Str8Expand(http->host), (unsigned)http->port);
        Str8ListPushF(scratch.arena, &head, "Authorization: Bearer %.*s\r\n", Str8Expand(http->token));
        Str8ListPushF(scratch.arena, &head, "Connection: %s\r\n", lasting ? "keep-alive" : "close");
        if (send.size || method[0] == 'P') Str8ListPushF(scratch.arena, &head, "Content-Length: %llu\r\n", (unsigned long long)size);
        Str8ListPushF(scratch.arena, &head, "\r\n");
        ok = OS_WriteFull(fd, Str8ListJoin(scratch.arena, &head, Str8Lit("")));
    }
    if (ok && body >= 0) {
        u8 *buf = (u8*)ArenaPush(scratch.arena, HTTP_BUF);
        u64 sent = 0;
        for (;;) {
            isize n = OS_ReadSome(body, buf, HTTP_BUF);
            if (n <= 0) break;
            if (!OS_WriteFull(fd, Str8(buf, n))) { ok = b_false; break; }
            sent += (u64)n;
        }
        /* (a file that changed size while it was sent: what was said isn't what was sent) */
        ok = ok && sent == size;
    }
    OS_Close(body);
    if (!ok) { OS_Close(fd); fd = -1; }
    ScratchRelease(scratch);
    return fd;
}

internal Reader reader_on(Arena *arena, i32 fd) {
    Reader r = {0};
    r.fd  = fd;
    r.cap = HTTP_BUF;
    r.buf = (u8*)ArenaPush(arena, r.cap);
    return r;
}

/* One request and its answer. *fd: the connection to use (-1: none yet);
 * after, the connection if it can be used again, else -1. */
internal HttpResponse plain_once(Arena *arena, Http *http, i32 *conn, b32 lasting, char const *method, String8 path, String8 send, String8 keep) {
    HttpResponse res = {0};
    i32 fd = plain_send(http, *conn, lasting, method, path, send);
    *conn = -1;
    if (fd < 0) return res;
    ArenaTemp scratch = ScratchGet(&arena, 1);
    Reader r = reader_on(scratch.arena, fd);
    i32 status = reader_head(&r, arena, &res.entry);
    u8 *chunk = (u8*)ArenaPush(scratch.arena, HTTP_BUF);
    b32 ok = status != 0;
    if (ok && status == 200 && keep.size) {
        i32 out = OS_FileOpenWrite(keep);
        ok = out >= 0;
        for (usize n; ok && (n = reader_body(&r, chunk, HTTP_BUF)) != 0;) ok = OS_WriteFull(out, Str8(chunk, n));
        OS_Close(out);
    } else if (ok) {
        String8List parts = {0};
        for (usize n; (n = reader_body(&r, chunk, HTTP_BUF)) != 0;) Str8ListPush(scratch.arena, &parts, Str8Copy(scratch.arena, Str8(chunk, n)));
        res.body = Str8ListJoin(arena, &parts, Str8Lit(""));
    }
    /* (an answer cut short is no answer: half a file isn't the file) */
    res.status = ok && !r.broken ? status : 0;
    /* It's kept when the answer was read to its end, and the end was said (not: until the server hangs up). */
    if (lasting && res.status && r.done && !r.closing && r.kind != Body_UntilClose && r.len == 0) *conn = fd;
    else OS_Close(fd);
    ScratchRelease(scratch);
    return res;
}

internal HttpResponse plain_do(Arena *arena, Http *http, HttpConn *conn, char const *method, String8 path, String8 send, String8 keep) {
    i32 fd = conn ? conn->fd : -1;
    b32 kept = fd >= 0;
    HttpResponse res = plain_once(arena, http, &fd, conn != 0, method, path, send, keep);
    /* A kept connection the server had let go of meanwhile: asked again, over a new one. */
    if (!res.status && kept) res = plain_once(arena, http, &fd, b_true, method, path, send, keep);
    if (conn) conn->fd = fd;
    return res;
}

void Http_ConnClose(HttpConn *conn) {
    OS_Close(conn->fd);
    conn->fd = -1;
}

/* ------------------------------------------------------------------ */
/* https://, by the curl program                                       */
/* ------------------------------------------------------------------ */

internal u32 curl_argv(Arena *arena, Http *http, char const *method, String8 path, String8 *argv) {
    u32 n = 0;
    argv[n++] = Str8Lit("curl");
    argv[n++] = Str8Lit("-sS");
    argv[n++] = Str8Lit("-X");
    argv[n++] = Str8C(method);
    argv[n++] = Str8Lit("-H");
    argv[n++] = Str8Cat2(arena, Str8Lit("@"), auth_file(arena, http->own));
    argv[n++] = Str8Cat2(arena, http->base, path);
    return n;
}

internal String8 read_all(Arena *arena, i32 fd) {
    ArenaTemp scratch = ScratchGet(&arena, 1);
    String8List parts = {0};
    u8 *chunk = (u8*)ArenaPush(scratch.arena, HTTP_BUF);
    for (isize n; (n = OS_ReadSome(fd, chunk, HTTP_BUF)) > 0;) Str8ListPush(scratch.arena, &parts, Str8Copy(scratch.arena, Str8(chunk, n)));
    String8 all = Str8ListJoin(arena, &parts, Str8Lit(""));
    ScratchRelease(scratch);
    return all;
}

/* The body goes to a file (`keep`, or one beside it that's read and
 * removed), so curl's own output is only what's asked for with -w: the
 * status, and the entry. */
internal HttpResponse curl_do(Arena *arena, Http *http, char const *method, String8 path, String8 send, String8 keep) {
    HttpResponse res = {0};
    ArenaTemp scratch = ScratchGet(&arena, 1);
    String8 argv[24];
    u32 n = curl_argv(scratch.arena, http, method, path, argv);
    static u32 answers;     /* (a name of its own for each: several ask at once) */
    String8 into = keep.size ? keep : Str8F(scratch.arena, "%.*s/answer-%u", Str8Expand(http->own), AtomicFetchAdd(&answers, 1));
    argv[n++] = Str8Lit("-o");
    argv[n++] = into;
    argv[n++] = Str8Lit("-w");
    argv[n++] = Str8Lit("%{http_code}\t%header{x-sync-entry}");
    if (send.size) {
        argv[n++] = Str8Lit("--data-binary");
        argv[n++] = Str8Cat2(scratch.arena, Str8Lit("@"), send);
        argv[n++] = Str8Lit("-H");
        argv[n++] = Str8Lit("Content-Type: application/octet-stream");
    }
    OS_Proc proc = OS_ProcStart(argv, n);
    if (proc.pid) {
        String8 said = read_all(scratch.arena, proc.out);
        if (OS_ProcWait(&proc) == 0) {
            res.status = (i32)Str8ToU64(Str8Eat(&said, '\t'), 10);
            res.entry  = Str8Copy(arena, said);
        }
    }
    if (!keep.size || res.status != 200) {
        if (!keep.size) res.body = OS_FileRead(arena, into);
        OS_Remove(into);
    }
    ScratchRelease(scratch);
    return res;
}

HttpResponse Http_Do(Arena *arena, Http *http, HttpConn *conn, char const *method, String8 path, String8 send, String8 keep) {
    return http->tls ? curl_do(arena, http, method, path, send, keep) : plain_do(arena, http, conn, method, path, send, keep);
}

/* ------------------------------------------------------------------ */
/* an answer held open                                                 */
/* ------------------------------------------------------------------ */

struct HttpStream {
    i32     fd;
    OS_Proc curl;           /* https: whose output this is */
    Reader  reader;         /* http: the answer's framing is undone here */
    b32     framed;
    u8     *line;           /* bytes of the body not yet given as lines */
    usize   len, cap;
    usize   given;          /* of those, the line the last call gave: gone at the next */
    b32     over;
};

HttpStream *Http_StreamOpen(Arena *arena, Http *http, String8 path) {
    HttpStream *s = PushStruct(arena, HttpStream);
    s->cap  = KB(16);
    s->line = (u8*)ArenaPush(arena, s->cap);
    s->fd   = -1;
    if (http->tls) {
        ArenaTemp scratch = ScratchGet(&arena, 1);
        String8 argv[16];
        u32 n = curl_argv(scratch.arena, http, "GET", path, argv);
        argv[n++] = Str8Lit("-N");
        argv[n++] = Str8Lit("--fail");
        s->curl = OS_ProcStart(argv, n);
        s->fd   = s->curl.out;
        ScratchRelease(scratch);
        return s->curl.pid ? s : 0;
    }
    i32 fd = plain_send(http, -1, b_false, "GET", path, Str8Lit(""));
    if (fd < 0) return 0;
    s->reader = reader_on(arena, fd);
    s->framed = b_true;
    String8 entry;
    if (reader_head(&s->reader, arena, &entry) != 200) { OS_Close(fd); return 0; }
    s->fd = fd;
    return s;
}

i32 Http_StreamFd(HttpStream *stream) { return stream->fd; }

i32 Http_StreamLine(HttpStream *s, String8 *line) {
    /* (a line is given where it lies, and is the caller's until the next call) */
    if (s->given) {
        MemMove(s->line, s->line + s->given, s->len - s->given);
        s->len -= s->given;
        s->given = 0;
    }
    for (;;) {
        for (usize i = 0; i < s->len; i++) {
            if (s->line[i] != '\n') continue;
            *line = Str8(s->line, i);
            s->given = i + 1;
            return 1;
        }
        if (s->over) return -1;
        if (s->len == s->cap) s->len = 0;                 /* a line that long isn't one of ours */
        /* Only what's there is taken: this is called when the fd is readable, and is not to wait for a whole line. */
        if (s->framed && s->reader.len == 0 && OS_WaitReadable(&s->fd, 1, 0) == 0) return 0;
        if (!s->framed && OS_WaitReadable(&s->fd, 1, 0) == 0) return 0;
        usize n = s->framed ? reader_body(&s->reader, s->line + s->len, s->cap - s->len)
                            : (usize)Max((isize)0, OS_ReadSome(s->fd, s->line + s->len, s->cap - s->len));
        if (n == 0) { s->over = b_true; continue; }
        s->len += n;
    }
}

void Http_StreamClose(HttpStream *s) {
    if (!s) return;
    if (s->curl.pid) OS_ProcStop(&s->curl);
    else OS_Close(s->fd);
    s->fd = -1;
}
