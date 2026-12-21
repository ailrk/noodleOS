#ifndef HTTP_H
#define HTTP_H

#include "../base/base_types.h"
#include "../base/base_arena.h"
#include "../base/base_string.h"

/*
 * Asking the server, with the device's token.
 *
 * http:// is spoken here: a small HTTP/1.1 client, bodies by
 * Content-Length, answers by Content-Length, in chunks, or until the server
 * hangs up. A connection is kept between requests where the caller has one
 * to keep it in (HttpConn): asking for many files doesn't connect for each. https:// runs the curl program, so there's no TLS
 * code here to get wrong (as gyt does, and as ssh does the crypto for ssh).
 * Both are behind the two calls below; nothing else knows which it was.
 */

typedef struct {
    b32     tls;
    String8 host;
    u16     port;
    String8 prefix;     /* what the server's address has after the host, without a trailing '/' */
    String8 base;       /* scheme://host[:port]prefix */
    String8 token;
    String8 own;        /* a folder of this program's own (only its user reads it): what curl is
                           handed, and hands back, is there and nowhere others could look or meddle */
} Http;

typedef struct {
    i32     status;     /* 0: the server wasn't reached, or didn't answer as one */
    String8 entry;      /* the answer's X-Sync-Entry, if it had one */
    String8 body;       /* what was answered, when it wasn't put in a file */
} HttpResponse;

/* A connection kept between requests: one a thread, never shared. Begin
 * with HTTP_CONN_NONE; it's made when first needed, and made again when the
 * server has let go of it. (https: curl connects by itself each time.) */
typedef struct { i32 fd; } HttpConn;
#define HTTP_CONN_NONE ((HttpConn){ -1 })
void         Http_ConnClose(HttpConn *conn);

/* false: not an address (http://… or https://…). `own`: see Http. */
b32          Http_Open(Arena *arena, String8 url, String8 token, String8 own, Http *out);
/* the token, as curl is handed it: in a file in `own`, not among its arguments (which anyone on
 * the machine can list). Written when the folder is made a synced one. */
b32          Http_AuthWrite(String8 own, String8 token);

/* `conn`: the connection to ask over and keep (0: one for this request).
 * `path`: from the server's address ("/sync/tree"). `send`: a file whose
 * bytes are the request's body (empty: none). `keep`: a file the answer's
 * body is written to when the answer is 200 (empty: it's in `body`). */
HttpResponse Http_Do(Arena *arena, Http *http, HttpConn *conn, char const *method, String8 path, String8 send, String8 keep);

/* an answer that's held open, read a line at a time */
typedef struct HttpStream HttpStream;
HttpStream  *Http_StreamOpen(Arena *arena, Http *http, String8 path);   /* 0: not reached, or not 200 */
i32          Http_StreamFd(HttpStream *stream);                        /* readable when there's more */
/* 1: a line (without its end), 0: none whole yet, -1: it's over. Call
 * again after a line: more may have come with it. */
i32          Http_StreamLine(HttpStream *stream, String8 *line);
void         Http_StreamClose(HttpStream *stream);

/* a value as it's written in an address's query */
String8      Http_Escape(Arena *arena, String8 s);

#endif /* HTTP_H */
