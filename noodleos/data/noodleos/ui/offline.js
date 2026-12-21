/*
 * Without the server.
 *
 * The page opens without it (the service worker keeps the app:
 * serviceWorker.ts), with the desktop as this browser has it: Home, the
 * windows, the tools that need nothing from the server. What's in storage
 * isn't there until the server is. While that's so:
 *
 *   - a mark at the foot of the screen says so (a click asks again);
 *   - the page has the class `is-offline`: storage in the sidebar is dimmed
 *     and isn't gone to, and nothing is said of whether it's reachable;
 *   - what would ask the server (htmx) isn't sent, and says why instead of
 *     failing; what the service worker keeps (Settings) still is;
 *   - Home is shown, if a folder was: its listing is from before.
 *
 * When the server answers again, what was missed is fetched; a page that was
 * opened without the server is loaded again, to be the server's.
 */
import { tr } from '../lib/i18n.js';
import * as Balloon from './balloon.js';
const ASK_AGAIN_MS = 15_000;
/** What's asked of the server through htmx that the service worker answers without it. */
const KEPT = ['/settings'];
let offline = false;
const listeners = new Set();
export const isOffline = () => offline;
/** Called when the server stops being reachable, or is again. */
export function listen(cb) { listeners.add(cb); }
export function watch(hooks) {
    const mark = document.createElement('button');
    mark.type = 'button';
    mark.className = 'offline-mark';
    mark.hidden = true;
    const title = document.createElement('strong');
    title.textContent = tr('Offline');
    const about = document.createElement('span');
    about.textContent = tr('Your desktop is as this browser has it. Files come back with the server.');
    const again = document.createElement('span');
    again.className = 'offline-mark-again';
    again.textContent = tr('Try again');
    mark.innerHTML = '<i class="bx bx-wifi-off"></i>';
    mark.append(title, about, again);
    document.body.append(mark);
    /** Was the page opened without the server, or changed here to do without it? Then it's loaded again when the server is back. */
    let stale = false;
    let asked = false;
    let timer = 0;
    const ask = async () => {
        window.clearTimeout(timer);
        const reached = await fetch('/healthz', { cache: 'no-store' }).then(r => r.ok, () => false);
        if (!reached)
            timer = window.setTimeout(ask, ASK_AGAIN_MS);
        if (!asked && !reached)
            stale = true;
        asked = true;
        if (reached !== offline)
            return;
        offline = !reached;
        mark.hidden = reached;
        document.body.classList.toggle('is-offline', offline);
        if (offline && !document.getElementById('home-canvas')) {
            stale = true;
            hooks.showHome();
        }
        for (const cb of listeners)
            cb(offline);
        if (reached) {
            if (stale)
                location.reload();
            else
                hooks.back();
        }
    };
    // Before anyone else hears of the request: it isn't sent, and nothing waits for it.
    let said = 0;
    document.addEventListener('htmx:beforeRequest', (e) => {
        if (!offline || KEPT.includes((e.detail?.pathInfo?.requestPath ?? e.detail?.requestConfig?.path ?? '').split('?')[0]))
            return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (Date.now() - said < 4000)
            return;
        said = Date.now();
        Balloon.pushBalloon({ kind: 'InfoMsg', msg: tr('Not while offline: this needs the server.'), duration: 3000 });
    }, true);
    document.addEventListener('htmx:sendError', () => void ask());
    mark.addEventListener('click', ask);
    window.addEventListener('online', ask);
    window.addEventListener('offline', ask);
    void ask();
}
