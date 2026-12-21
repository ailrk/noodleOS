/*
 * Windows: the frames things open in on the desktop (a title bar to drag
 * them by, buttons to minimise, fill the screen and close), which is in
 * front, and the keys typed while one has the focus.
 */

import { i18n, tr } from '../lib/i18n.js';
import { uid } from '../lib/uid.js';

// ---------------------------------------------------------------------------
// Window keyboard relay
// Forwards document keydown to the focused .noodleos-window as noodleos:keydown.
// Skipped when focus is on an interactive element (input, textarea, etc.)
// so typing in forms is never intercepted.
// ---------------------------------------------------------------------------

document.addEventListener('keydown', (e: KeyboardEvent) => {
  const active = document.activeElement as Element | null;
  if (!active) return;
  const tag = (active as HTMLElement).tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' ||
      (active as HTMLElement).isContentEditable) return;
  const win = active.closest<HTMLElement>('.noodleos-window');
  if (!win) return;
  win.dispatchEvent(new CustomEvent<KeyboardEvent>('noodleos:keydown', {
    detail: e,
    bubbles: false,
  }));
}, { capture: true });

// ---------------------------------------------------------------------------
// Window
// ---------------------------------------------------------------------------

let _topZ = 800;
const Z_BAND = 10; // each window occupies +0 (body) and +1 (per-window overlays)
const Z_WIN_MAX = 4800; // under what's over the windows ("z-index" in style.css: popups, the context menu, the workspaces' islands)

let _front: HTMLElement | null = null;

function stackOnTop(el: HTMLElement) {
  _topZ = Math.min(_topZ + Z_BAND, Z_WIN_MAX);
  el.style.zIndex = String(_topZ);
  el.dispatchEvent(new CustomEvent('noodleos:windowmoved'));
}

/** The window in front has this class (while it's maximised, what floats above the windows is gone: see the CSS). */
const FRONT = 'is-front';

function bringToFront(el: HTMLElement) {
  _front?.classList.remove(FRONT);
  _front = el;
  el.classList.add(FRONT);
  el.focus({ preventScroll: true });
  stackOnTop(el);
}

/**
 * Put a window just behind the one in front, and leave the focus where it is:
 * for windows that appear without the person asking (someone else opened it).
 */
function placeBehindFront(el: HTMLElement) {
  stackOnTop(el);
  if (_front?.isConnected && _front !== el) stackOnTop(_front);
}

/** A small icon at the start of the titlebar, with a tooltip. */
export interface WindowBadge {
  icon: string;          // boxicons class, e.g. 'bx-cloud'
  label: string;         // tooltip and accessible name
  tone?: 'normal' | 'warning' | 'live';
}

/**
 * A window that's someone else's to place (seats.ts: others are seated at it,
 * and this person isn't) has this class: it isn't moved, resized, minimised
 * or closed from here. Where it stands is everyone's, so it's its holders'.
 */
export const HELD = 'is-held';

/** Is this window someone else's to place? */
export function isHeld(root: HTMLElement): boolean { return root.classList.contains(HELD); }

/** May this person close the window? An admin always may: no window is left that nobody can be rid of. */
export function mayClose(root: HTMLElement): boolean { return !isHeld(root) || i18n().admin; }

export interface WindowHandle {
  readonly id: string;
  readonly root: HTMLElement;
  readonly body: HTMLElement;
  onFocus?:    () => void;
  onMinimize?: () => void;
  onClose?:    () => void;
  /** A tool's window that's open was asked for again, at somewhere in it (see launchTool). */
  onLaunch?:   (at: unknown) => void;
  show(): void;
  close(): void;
  minimize(): void;
  /** Un-minimise. In front and focused, unless `background`. */
  restore(background?: boolean): void;
  /** Show a badge in the titlebar, or remove it with null. */
  setBadge(badge: WindowBadge | null): void;
}

export interface WindowOptions {
  id?:        string;
  title?:     string;
  width?:     number;
  height?:    number;
  x?:         number;
  y?:         number;
  container?: HTMLElement;
  transient?: boolean;
  /** Shown behind the window in front, without taking the focus. */
  background?: boolean;
}

export function createWindow(opts: WindowOptions = {}): WindowHandle {
  const id = opts.id ?? uid();
  const win = document.createElement('div');
  win.className = 'noodleos-window';
  win.setAttribute('tabindex', '-1');

  const titlebar = document.createElement('div');
  titlebar.className = 'noodleos-window-titlebar';

  const badgeEl = document.createElement('span');
  badgeEl.className = 'noodleos-window-badge';
  badgeEl.hidden = true;

  const titleEl = document.createElement('span');
  titleEl.className = 'noodleos-window-title';
  titleEl.textContent = opts.title ?? '';

  const controls = document.createElement('div');
  controls.className = 'noodleos-window-controls';

  const minBtn = document.createElement('button');
  minBtn.className = 'noodleos-window-btn';
  minBtn.setAttribute('aria-label', tr('Minimize'));
  minBtn.innerHTML = `<i class="bx bx-minus"></i>`;
  minBtn.addEventListener('click', () => { if (!isHeld(win)) handle.minimize(); });

  type SavedGeom = { left: string; top: string; width: string; height: string };
  let saved: SavedGeom | null = null;

  const maxBtn = document.createElement('button');
  maxBtn.className = 'noodleos-window-btn';
  maxBtn.setAttribute('aria-label', tr('Maximize'));
  maxBtn.innerHTML = `<i class="bx bx-expand"></i>`;
  maxBtn.addEventListener('click', () => {
    const isMax = win.classList.toggle('noodleos-window-maximized');
    const icon  = maxBtn.querySelector('i')!;
    if (isMax) {
      saved = { left: win.style.left, top: win.style.top,
                width: win.style.width, height: win.style.height };
      icon.className = 'bx bx-collapse';
    } else {
      if (saved) {
        win.style.left = saved.left; win.style.top  = saved.top;
        win.style.width = saved.width; win.style.height = saved.height;
      }
      icon.className = 'bx bx-expand';
    }
  });

  const closeBtn = document.createElement('button');
  closeBtn.className = 'noodleos-window-btn';
  closeBtn.setAttribute('aria-label', tr('Close'));
  closeBtn.innerHTML = `<i class="bx bx-x"></i>`;
  closeBtn.classList.toggle('closes-held', i18n().admin);
  closeBtn.addEventListener('click', () => { if (mayClose(win)) handle.close(); });

  controls.appendChild(minBtn);
  controls.appendChild(maxBtn);
  controls.appendChild(closeBtn);
  titlebar.appendChild(badgeEl);
  titlebar.appendChild(titleEl);
  titlebar.appendChild(controls);

  const body = document.createElement('div');
  body.className = 'noodleos-window-body';

  win.appendChild(titlebar);
  win.appendChild(body);

  /* Declare handle early so event listeners can reference it safely.
   * All listeners fire asynchronously so handle is always assigned by then. */
  let handle!: WindowHandle;

  win.addEventListener('mousedown', () => {
    bringToFront(win);
    handle.onFocus?.();
  }, { capture: true });

  titlebar.addEventListener('mousedown', (e: MouseEvent) => {
    if ((e.target as Element).closest('button')) return;
    if (win.classList.contains('noodleos-window-maximized') || isHeld(win)) return;
    e.preventDefault();

    const ox = e.clientX - win.offsetLeft;
    const oy = e.clientY - win.offsetTop;

    const onMove = (ev: MouseEvent) => {
      win.style.left = (ev.clientX - ox) + 'px';
      win.style.top  = (ev.clientY - oy) + 'px';
      win.dispatchEvent(new CustomEvent('noodleos:windowmoved'));
    };
    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup',   onUp);
      win.dispatchEvent(new CustomEvent('noodleos:windowdragend'));
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup',   onUp);
  });

  handle = {
    id, root: win, body,

    show() {
      if (opts.width)  win.style.width  = opts.width  + 'px';
      if (opts.height) win.style.height = opts.height + 'px';

      win.style.visibility = 'hidden';
      (opts.container ?? document.body).appendChild(win);
      if (opts.x != null && opts.y != null) {
        win.style.left = opts.x + 'px';
        win.style.top  = opts.y + 'px';
      } else {
        const w = win.offsetWidth;
        const h = win.offsetHeight;
        win.style.left = Math.round((window.innerWidth  - w) / 2) + 'px';
        win.style.top  = Math.round((window.innerHeight - h) / 2) + 'px';
      }
      win.style.visibility = '';
      raise(opts.background ?? false);
      win.dispatchEvent(new CustomEvent('noodleos:windowshown'));
      // zoomIn animation uses transform:scale which skews getBoundingClientRect;
      // fire again after animation so ports get the correct final rect.
      win.addEventListener('animationend', () => {
        win.dispatchEvent(new CustomEvent('noodleos:windowmoved'));
      }, { once: true });
    },

    close() {
      // (No longer the front one, nor kept by being remembered as it.)
      const gone = () => { win.remove(); if (_front === win) _front = null; handle.onClose?.(); };
      if (win.style.display === 'none') { gone(); return; }
      win.classList.add('noodleos-window-closing');
      win.addEventListener('animationend', gone, { once: true });
    },

    minimize() { win.style.display = 'none'; handle.onMinimize?.(); },

    setBadge(badge) {
      badgeEl.hidden = badge === null;
      if (!badge) return;
      badgeEl.innerHTML = `<i class="bx ${badge.icon}"></i>`;
      badgeEl.title = badge.label;
      badgeEl.setAttribute('aria-label', badge.label);
      badgeEl.dataset.tone = badge.tone ?? 'normal';
    },

    restore(background = false) {
      win.style.display = '';
      void win.offsetWidth; // force reflow so getBoundingClientRect is accurate when ports reposition
      raise(background);
    },
  };

  function raise(background: boolean) {
    if (background) { placeBehindFront(win); return; }
    bringToFront(win);
    handle.onFocus?.();
  }

  return handle;
}
