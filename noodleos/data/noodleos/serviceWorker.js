"use strict";
/*
 * The service worker: noodleOS opens when the server can't be reached.
 *
 * It keeps the app shell: the page as it was last loaded (with the plugins,
 * which are written into it), and what the page is made of (the scripts,
 * styles and icons under /static, the theme). Nothing of what's in storage:
 * files and listings are asked of the server as ever, and without it aren't
 * there. The desktop itself (windows, workspaces, cables) isn't kept here
 * either: it's the workspace document, which the page keeps in IndexedDB and
 * merges with the server's when it's back (sync/browser.ts). The two don't
 * meet: this is the Cache, of what the server serves to anyone's page.
 *
 * The server is always asked first, so with it there, nothing is older than
 * it would be without this; what's kept is only what's answered with when it
 * doesn't answer. The page is one person's (their storage's names are on
 * it), as Settings is: when the server says they're no longer logged in,
 * they're dropped.
 *
 * So that everything is there, also what the page hasn't asked for yet (a
 * window never opened), the server lists what the shell is (GET /shell,
 * with a version: NoodleOS.Server.Static), and all of it is fetched when
 * that version isn't the one kept.
 */
// (A script, not a module: not every browser has service workers that are modules. So no imports, and no exports.)
((self) => {
    const SHELL = 'noodleos-shell';
    const PAGE = '/';
    /** One person's, like the page: asked for by the page when it's wanted, and kept then. */
    const THEIRS = ['/settings'];
    const LIST = '/shell';
    const OFFLINE_URL = '/offline';
    /** What the page is made of besides /static. */
    const BESIDES = ['/theme.css', '/theme.js', '/manifest.json', '/favicon.ico', OFFLINE_URL];
    self.addEventListener('install', (event) => {
        event.waitUntil(caches.open(SHELL).then(cache => cache.add(OFFLINE_URL)).then(() => self.skipWaiting()));
    });
    self.addEventListener('activate', (event) => {
        // (`offline-cache`: what this was kept in before.)
        event.waitUntil(caches.delete('offline-cache').then(() => self.clients.claim()));
    });
    self.addEventListener('fetch', (event) => {
        const request = event.request, url = new URL(request.url);
        if (request.method !== 'GET' || url.origin !== self.location.origin)
            return;
        if (request.mode === 'navigate')
            event.respondWith(page(event, request, url));
        else if (url.pathname.startsWith('/static/') || BESIDES.includes(url.pathname) || THEIRS.includes(url.pathname))
            event.respondWith(part(request));
    });
    /** Keep an answer, where it can be kept. */
    async function keep(cache, key, response) {
        try {
            await cache.put(key, response);
        }
        catch { /* not one that's kept (it varies on everything): asked for again next time */ }
    }
    /** A part of the shell: the server's, and kept; without the server, the one kept. */
    async function part(request) {
        const cache = await caches.open(SHELL);
        try {
            const response = await fetch(request);
            if (response.ok)
                void keep(cache, request, response.clone());
            return response;
        }
        catch {
            return (await cache.match(request, { ignoreSearch: true })) ?? Response.error();
        }
    }
    /** Going to a page: the server's. Without the server: the page as it last was, or one that says there's no server. */
    async function page(event, request, url) {
        const cache = await caches.open(SHELL);
        try {
            const response = await fetch(request);
            if (url.pathname === PAGE) {
                if (response.ok) {
                    await keep(cache, PAGE, response.clone());
                    event.waitUntil(complete(cache));
                    // Sent elsewhere (to log in), or refused: the page kept is no longer theirs to be shown.
                }
                else if (response.type === 'opaqueredirect' || response.status === 401 || response.status === 403) {
                    for (const theirs of [PAGE, ...THEIRS])
                        await cache.delete(theirs, { ignoreSearch: true });
                }
            }
            // "Log in first", said to a page that was asked for: to where that's done. (The server sends
            // a page there itself when it knows one is asked for; handed on from here, a browser that
            // goes by the letter no longer says so, and an older server answers as it would a script.)
            if (response.status === 401)
                return Response.redirect('/login', 302);
            return response;
        }
        catch {
            return (url.pathname === PAGE ? await cache.match(PAGE) : undefined)
                ?? (await cache.match(OFFLINE_URL))
                ?? new Response('noodleOS can\'t be reached, and nothing of it is kept here yet.', { status: 503, headers: { 'Content-Type': 'text/plain' } });
        }
    }
    /** Have all of the shell the server lists, if what's kept isn't of the version it's at. (The version is kept last: cut short, it's done again.) */
    async function complete(cache) {
        try {
            const answer = await fetch(LIST, { cache: 'no-store' });
            if (!answer.ok)
                return;
            const now = await answer.clone().json();
            const had = await (await cache.match(LIST))?.json().catch(() => null);
            if (had?.version === now.version)
                return;
            const wanted = [...now.files, ...BESIDES];
            const fetched = await Promise.all(wanted.map(async (file) => {
                const response = await fetch(file, { cache: 'no-cache' }).catch(() => null);
                if (response?.ok)
                    await keep(cache, file, response);
                return !!response?.ok;
            }));
            // What isn't of the shell any more goes (a file an older version had).
            const still = new Set([...wanted, PAGE, LIST, ...THEIRS]);
            for (const kept of await cache.keys())
                if (!still.has(new URL(kept.url).pathname))
                    await cache.delete(kept);
            if (fetched.every(Boolean))
                await keep(cache, LIST, answer);
        }
        catch { /* the server went away meanwhile: next time */ }
    }
})(self);
