/*
 * Seats: who may use a window, when not everyone should.
 *
 * A window everyone sees is, by itself, everyone's to click in. A plugin that
 * wants only some to (the two players of a chess game, the one whose hand of
 * cards it is) gives its window seats:
 *
 *   const seats = win.seats({ count: 2, labels: ['White', 'Black'] });
 *
 * The first people to sit have the window; when the seats are taken, everyone
 * else watches: they see it, and can't click or type in it. The seats are in
 * the titlebar, where a free one is taken with a click and one's own is given
 * up the same way. A seat whose holder has left the room can be taken over.
 * While someone is seated, the window is theirs to place too: those watching
 * can't move, resize, minimise or close it (it's one window, for everyone).
 *
 *   seats.mine()        which seat is mine (-1: none, I'm watching)
 *   seats.list()        who's in each seat (null: free)
 *   seats.subscribe(f)  someone sat down or got up
 *
 * Concealed: a window may show those not seated something else than what's
 * in it (the back of a hand of cards):
 *
 *   win.seats({ count: 1, conceal: (cover, sitters) => { cover.textContent = '🂠 🂠 🂠'; } });
 *
 * `conceal: true` covers it with who's seated and nothing more. This is a
 * matter of what's shown: the window's state is in the workspace document
 * like any other, on every device that has the workspace.
 *
 * Who sits is kept as the window's state (one key a seat), so it's the same
 * on every device, and two people taking a seat at once come out as one of
 * them having it. Where there are no logins there's nobody to tell apart:
 * the window is simply everyone's. (While the page is still finding out who
 * it is, it's nobody's.)
 */

import * as Presence from './presence.js';
import { tr } from '../i18n.js';
import { HELD } from '../widget.js';
import type { SharedValue } from './workspace.js';

/** Someone in a seat: enough to show them when they're not around. */
export interface Sitter { user: string; name: string; avatar?: string | null }

export interface SeatsOptions {
  /** How many may use the window at once. */
  count: number;
  /** What each seat is, e.g. ['White', 'Black']. */
  labels?: string[];
  /** What those not seated see instead of the window's content: a cover the plugin draws, or (true) the plain one. */
  conceal?: boolean | ((cover: HTMLElement, sitters: (Sitter | null)[]) => void);
}

export interface Seats {
  list(): (Sitter | null)[];
  /** My seat; -1 if I have none. */
  mine(): number;
  /** May I use the window? (Seated, or there's nobody to tell apart.) */
  holds(): boolean;
  /** Sit in a seat (the first free one if not said). False: it's taken. */
  take(seat?: number): boolean;
  leave(): void;
  /** Called when who's seated changes, here or elsewhere. Returns unsubscribe. */
  subscribe(cb: () => void): () => void;
}

/** What a window gives its seats: where they show, and where they're kept. */
export interface SeatedWindow {
  root: HTMLElement;
  body: HTMLElement;
  state<T>(key: string, initial: T): SharedValue<T>;
  /** Call this when the window closes. */
  closed(cb: () => void): void;
}

export function attach(win: SeatedWindow, opts: SeatsOptions): Seats {
  const count = Math.max(1, Math.floor(opts.count));
  const kept = Array.from({ length: count }, (_, i) => win.state<Sitter | null>(`seat:${i}`, null));
  const listeners = new Set<() => void>();

  const strip = document.createElement('span');
  strip.className = 'noodleos-window-seats';
  const titlebar = win.root.querySelector('.noodleos-window-titlebar');
  titlebar?.insertBefore(strip, titlebar.querySelector('.noodleos-window-presence, .noodleos-window-controls'));

  let cover: HTMLElement | null = null;

  const list = () => kept.map(k => k.get());
  const mine = () => { const me = Presence.me(); return me ? list().findIndex(s => s?.user === me.user) : -1; };
  // Until the server has said who this tab is, it's nobody's: a hand isn't shown to whoever loads the page first.
  const holds = () => Presence.known() && (Presence.me() === null || mine() >= 0);
  const here = (user: string) => Presence.me()?.user === user || Presence.peers().some(p => p.user === user);

  const seats: Seats = {
    list, mine, holds,
    take(seat) {
      const me = Presence.me();
      if (!me) return true;
      const now = list();
      const free = (i: number) => now[i] === null || !here(now[i]!.user);
      const i = seat ?? now.findIndex((_, n) => free(n));
      if (i < 0 || i >= count || !free(i)) return false;
      // One seat a person: sitting somewhere else is getting up from here.
      now.forEach((s, n) => { if (s?.user === me.user && n !== i) kept[n].set(null); });
      kept[i].set({ user: me.user, name: me.name, avatar: me.avatar ?? null });
      changed();
      return true;
    },
    leave() {
      const i = mine();
      if (i < 0) return;
      kept[i].set(null);
      changed();
    },
    subscribe(cb) { listeners.add(cb); return () => { listeners.delete(cb); }; },
  };

  function changed(): void {
    render();
    for (const cb of listeners) cb();
  }

  function render(): void {
    const me = Presence.me();
    // Nobody to tell apart: no seats to show, the window is everyone's.
    strip.hidden = me === null;
    const now = list(), my = mine(), watching = !holds();

    strip.replaceChildren(...now.map((sitter, i) => {
      const what = opts.labels?.[i];
      const seat = document.createElement('button');
      seat.type = 'button';
      seat.className = 'noodleos-seat';
      if (sitter === null) {
        seat.classList.add('is-free');
        seat.innerHTML = '<i class="bx bx-plus"></i>';
        seat.title = [what, my >= 0 ? tr('Free seat: move here') : tr('Free seat: sit here')].filter(Boolean).join(' · ');
        seat.addEventListener('click', () => seats.take(i));
      } else {
        const away = !here(sitter.user);
        const face = Presence.avatar(sitter);
        face.removeAttribute('title');
        seat.append(face);
        seat.classList.toggle('is-mine', i === my);
        seat.classList.toggle('is-away', away);
        seat.title = [what, sitter.name,
          i === my ? tr('Your seat: click to get up') : away ? tr('Away: click to take the seat') : ''].filter(Boolean).join(' · ');
        if (i === my) seat.addEventListener('click', () => seats.leave());
        else if (away) seat.addEventListener('click', () => seats.take(i));
        else seat.disabled = true;
      }
      seat.setAttribute('aria-label', seat.title);
      return seat;
    }));
    if (watching) {
      const eye = document.createElement('span');
      eye.className = 'noodleos-seat-watching';
      eye.innerHTML = '<i class="bx bx-show"></i>';
      eye.title = now.some(s => s === null) ? tr('Watching: take a seat to join in') : tr('Watching: the seats are taken');
      strip.append(eye);
    }

    // Watching: it's seen, not used. Concealed: what's seen is the cover.
    win.root.classList.toggle('is-watching', watching);
    // Others are seated, and I'm not: where the window stands, and whether it's open, is theirs.
    win.root.classList.toggle(HELD, watching && now.some(s => s !== null));
    win.body.toggleAttribute('inert', watching);
    const concealed = watching && !!opts.conceal;
    win.body.classList.toggle('is-concealed', concealed);
    if (!concealed) { cover?.remove(); cover = null; return; }
    if (!cover) {
      cover = document.createElement('div');
      cover.className = 'noodleos-window-cover';
      win.body.after(cover);
    }
    cover.replaceChildren();
    if (typeof opts.conceal === 'function') opts.conceal(cover, now);
    else {
      const names = now.filter((s): s is Sitter => s !== null).map(s => s.name);
      cover.innerHTML = '<i class="bx bx-hide"></i>';
      cover.append(Object.assign(document.createElement('span'), {
        textContent: names.length ? tr('Only {names} can see this', { names: names.join(', ') }) : tr('Take the seat to see this'),
      }));
    }
  }

  for (const k of kept) k.subscribe(changed);
  // Someone came or went (a seat may be up for taking), or who this tab is has become known (it may be seated).
  win.closed(Presence.listen(changed));
  render();
  return seats;
}
