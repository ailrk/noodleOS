#!/usr/bin/env python3
"""A stand-in for noodleOS's side of a synced folder (NoodleOS.Server.Sync),
for the client's tests: the same requests and answers, over a folder here.

    server.py <folder> <port> [token]

Besides /sync/... it takes what a test needs to make things go wrong:

    POST /test/changed        tell whoever listens that the folder changed
                              (as the server does when it's changed behind it)
    POST /test/fail?n=3       the next 3 requests for a file are answered 500
    POST /test/cut?n=1        the next file sent is cut off half way
    POST /test/chunked?on=1   files are sent in chunks, without a length
    POST /test/hangup         every connection kept open is let go of
    GET  /test/count          how many requests there have been, and connections
"""
import os, shutil, sys, threading, time, urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT, PORT = os.path.abspath(sys.argv[1]), int(sys.argv[2])
TOKEN = sys.argv[3] if len(sys.argv) > 3 else 'test-token'
lock = threading.Condition()
state = dict(changes=0, fail=0, cut=0, chunked=False, requests=0, connections=0, hangup=0)


def escaped(path):
    return path.replace('\\', '\\\\').replace('\t', '\\t').replace('\n', '\\n')


def line(rel):
    st = os.lstat(os.path.join(ROOT, rel))
    if os.path.isdir(os.path.join(ROOT, rel)):
        return 'D\t0\t0\t' + escaped(rel)
    return 'F\t%d\t%d\t%s' % (st.st_size, st.st_mtime_ns // 1_000_000, escaped(rel))


def believed(full):
    if not os.path.lexists(full): return 'none'
    if os.path.isdir(full): return 'dir'
    st = os.lstat(full)
    return '%d-%d' % (st.st_size, st.st_mtime_ns // 1_000_000)


def changed():
    with lock:
        state['changes'] += 1
        lock.notify_all()


class Handler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def log_message(self, *a): pass

    def setup(self):
        super().setup()
        with lock:
            state['connections'] += 1
            self.born = state['hangup']

    def answer(self, status, body=b'', headers=()):
        if isinstance(body, str): body = body.encode()
        self.send_response(status)
        for k, v in headers: self.send_header(k, v)
        self.send_header('Content-Length', str(len(body)))
        with lock:
            if self.born != state['hangup']:
                self.send_header('Connection', 'close')
                self.close_connection = True
        self.end_headers()
        self.wfile.write(body)

    def where(self, query):
        rel = query.get('path', [''])[0]
        parts = rel.split('/') if rel else []
        if any(p in ('', '.', '..') for p in parts): return None, None
        return rel, os.path.join(ROOT, rel) if rel else ROOT

    def handle_one(self, method):
        url = urllib.parse.urlsplit(self.path)
        query = urllib.parse.parse_qs(url.query, keep_blank_values=True)
        body = self.rfile.read(int(self.headers.get('Content-Length') or 0))
        with lock: state['requests'] += 1

        if url.path.startswith('/test/'):
            what, n = url.path[6:], int(query.get('n', ['1'])[0])
            if what == 'changed': changed()
            elif what == 'fail': state['fail'] = n
            elif what == 'cut': state['cut'] = n
            elif what == 'chunked': state['chunked'] = query.get('on', ['1'])[0] == '1'
            elif what == 'hangup': state['hangup'] += 1
            elif what == 'count': return self.answer(200, '%d %d' % (state['requests'], state['connections']))
            return self.answer(200)

        if self.headers.get('Authorization') != 'Bearer ' + TOKEN:
            return self.answer(401, "No such device: its token isn't one that's known")
        rel, full = self.where(query)
        want = query.get('if', [None])[0]
        route = (method, url.path)

        if route == ('GET', '/sync/tree'):    # (nothing is kept here: `fresh` or not, it's walked)
            out = []
            for at, dirs, files in os.walk(ROOT):
                for name in sorted(dirs) + sorted(files):
                    one = os.path.relpath(os.path.join(at, name), ROOT)
                    if not os.path.islink(os.path.join(ROOT, one)): out.append(line(one))
            return self.answer(200, '\n'.join(out) + '\n')

        if route == ('GET', '/sync/events'):
            self.send_response(200)
            self.send_header('Transfer-Encoding', 'chunked')
            self.end_headers()
            say = lambda t: (self.wfile.write(b'%x\r\n%s\n\r\n' % (len(t) + 1, t.encode())), self.wfile.flush())
            try:
                say('ping')
                with lock: seen = state['changes']
                while True:
                    with lock:
                        lock.wait_for(lambda: state['changes'] != seen, timeout=2)
                        now = state['changes']
                    say('changed\t' if now != seen else 'ping')
                    seen = now
            except OSError:
                self.close_connection = True
            return

        if rel is None: return self.answer(400, 'Not a path of the synced folder')
        if url.path == '/sync/file':
            with lock:
                failing = state['fail'] > 0
                if failing: state['fail'] -= 1
            if failing: return self.answer(500, 'made to fail')

        if route == ('GET', '/sync/file'):
            if not os.path.isfile(full): return self.answer(404, 'no such file')
            data, entry = open(full, 'rb').read(), line(rel)
            with lock:
                cut = state['cut'] > 0
                if cut: state['cut'] -= 1
            self.send_response(200)
            self.send_header('X-Sync-Entry', entry)
            if state['chunked'] and not cut:
                self.send_header('Transfer-Encoding', 'chunked')
                self.end_headers()
                for i in range(0, len(data), 7000):
                    piece = data[i:i + 7000]
                    self.wfile.write(b'%x\r\n' % len(piece) + piece + b'\r\n')
                self.wfile.write(b'0\r\n\r\n')
                return
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            if cut:
                self.wfile.write(data[:len(data) // 2])
                self.wfile.flush()
                self.close_connection = True
                self.connection.close()
                return
            self.wfile.write(data)
            return

        if route == ('PUT', '/sync/file'):
            if want is not None and want != believed(full): return self.answer(409, believed(full))
            os.makedirs(os.path.dirname(full), exist_ok=True)
            with open(full + '.put', 'wb') as f: f.write(body)
            os.replace(full + '.put', full)
            changed()
            return self.answer(200, line(rel))

        if route == ('DELETE', '/sync/file'):
            if want is not None and want != believed(full): return self.answer(409, believed(full))
            if os.path.isdir(full): shutil.rmtree(full)
            elif os.path.lexists(full): os.remove(full)
            changed()
            return self.answer(200)

        if route == ('POST', '/sync/dir'):
            os.makedirs(full, exist_ok=True)
            changed()
            return self.answer(200)

        return self.answer(404)

    def do_GET(self): self.handle_one('GET')
    def do_PUT(self): self.handle_one('PUT')
    def do_POST(self): self.handle_one('POST')
    def do_DELETE(self): self.handle_one('DELETE')


class Server(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 128


Server(('127.0.0.1', PORT), Handler).serve_forever()
