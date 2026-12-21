/*
 * Says when the server can't be reached.
 *
 * The page opens without it (the service worker keeps the app:
 * serviceWorker.ts), with the desktop as this browser has it; what's in
 * storage isn't there until the server is. A small notice says so, and goes
 * when the server answers again: `back` is then called (to fetch what was
 * missed).
 */
import { tr } from '../lib/i18n.js';
const ASK_AGAIN_MS = 15_000;
export function watch(back) {
    const notice = document.createElement('button');
    notice.type = 'button';
    notice.className = 'offline-notice';
    notice.hidden = true;
    notice.innerHTML = '<i class="bx bx-wifi-off"></i>';
    notice.append(' ' + tr('No server: your desktop is as this browser has it, files aren\'t reachable. Click to try again.'));
    document.body.append(notice);
    let timer = 0;
    const ask = async () => {
        window.clearTimeout(timer);
        const reached = await fetch('/healthz', { cache: 'no-store' }).then(r => r.ok, () => false);
        if (reached && !notice.hidden)
            back();
        notice.hidden = reached;
        if (!reached)
            timer = window.setTimeout(ask, ASK_AGAIN_MS);
    };
    notice.addEventListener('click', ask);
    window.addEventListener('online', ask);
    window.addEventListener('offline', ask);
    void ask();
}
