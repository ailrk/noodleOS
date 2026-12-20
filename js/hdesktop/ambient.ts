/*
 * Ambient plugins: parts of the desktop that are there all the time, not in
 * a window someone opens and closes (chat bubbles, say).
 *
 *   registerPlugin({
 *     name: 'Chat bubbles',
 *     ambient: {
 *       run(ui) {
 *         const layer = ui.layer();                      // drawn over the desktop
 *         ui.hotkey('Ctrl+Enter', () => …);              // a key, anywhere on the page
 *         ui.taskbarButton({ icon: 'bx-chat', label: 'Say something', run: () => … });
 *         return () => { … };                            // (optional) when it's switched off
 *       },
 *     },
 *   });
 *
 * It starts with the desktop, and runs until it's switched off in Settings →
 * Plugins (a choice kept in this browser) or its file goes or changes. What
 * `ui` made for it (the layer, keys, buttons) is taken away then: `run` only
 * returns something to undo what it did elsewhere. Besides those, `ui` is
 * what every plugin gets (pluginUI.ts): windows, people, channels.
 */

import * as PluginLog from '../pluginLog.js';
import { createPluginUI, PluginUI } from './pluginUI.js';

export interface AmbientUI extends PluginUI {
  /** An element over the whole desktop to draw in. Clicks pass through it, except on what's put in it with `pointer-events: auto`. */
  layer(): HTMLElement;
  /** Call `run` when the keys are pressed, e.g. 'Ctrl+Enter', 'Alt+Shift+C' (not while typing in a field). Returns a way to stop. */
  hotkey(keys: string, run: () => void): () => void;
  /** A button in the taskbar, beside search. */
  taskbarButton(opts: { icon: string; label: string; run: () => void }): HTMLElement;
}

interface Running { def: JsPluginDef; stop: () => void }

const OFF_KEY = 'noodleos-ambient-off';
const running = new Map<string, Running>();
let started = false;

function switchedOff(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(OFF_KEY) ?? '[]') as string[]); } catch { return new Set(); }
}

/** Is this ambient plugin switched on in this browser? (They are, until switched off.) */
export function isOn(name: string): boolean { return !switchedOff().has(name); }

export function setOn(name: string, on: boolean): void {
  const off = switchedOff();
  if (on) off.delete(name); else off.add(name);
  try { localStorage.setItem(OFF_KEY, JSON.stringify([...off])); } catch { /* private mode: until the page goes */ }
  sync();
}

/** The desktop is up: ambient plugins run from now on. */
export function start(): void { started = true; sync(); }

/** Make what's running match what's registered and switched on. Called whenever either changes. */
export function sync(): void {
  if (!started) return;
  const defs = (window.noodleos?._jsPlugins ?? []).filter(d => d.ambient);
  for (const [name, r] of running) {
    if (!defs.includes(r.def) || !isOn(name)) { r.stop(); running.delete(name); }
  }
  for (const def of defs) {
    if (!running.has(def.name) && isOn(def.name)) running.set(def.name, { def, stop: run(def) });
  }
}

function run(def: JsPluginDef): () => void {
  const undo: (() => void)[] = [];
  /** Undone when it stops, whether or not the plugin does it itself. */
  const kept = (off: () => void) => { undo.push(off); return off; };
  const base = createPluginUI(def.name);
  const ui: AmbientUI = {
    ...base,
    // What it listens to is let go of when it stops, as what it draws is: a
    // listener left behind would keep the stopped plugin, and all it made.
    onPeople: cb => kept(base.onPeople(cb)),
    channel(name) {
      const said = base.channel(name);
      return { ...said, on: cb => kept(said.on(cb)) };
    },
    layer() {
      const el = document.createElement('div');
      el.className = 'noodleos-ambient-layer';
      document.body.appendChild(el);
      undo.push(() => el.remove());
      return el;
    },
    hotkey(keys, pressed) {
      const want = keys.toLowerCase().split('+').map(k => k.trim());
      const key = want[want.length - 1];
      const has = (mod: string) => want.slice(0, -1).includes(mod);
      const onKey = (e: KeyboardEvent) => {
        if (e.key.toLowerCase() !== key || e.ctrlKey !== has('ctrl') || e.altKey !== has('alt')
            || e.shiftKey !== has('shift') || e.metaKey !== (has('meta') || has('cmd'))) return;
        const at = e.target as HTMLElement | null;
        if (at?.closest?.('input, textarea, select, [contenteditable]')) return;
        e.preventDefault();
        PluginLog.guard(def.name, pressed);
      };
      document.addEventListener('keydown', onKey);
      return kept(() => document.removeEventListener('keydown', onKey));
    },
    taskbarButton(opts) {
      const btn = document.createElement('button');
      btn.className = 'noodleos-taskbar-panel-btn tooltip';
      btn.setAttribute('data-tooltip', opts.label);
      btn.setAttribute('aria-label', opts.label);
      btn.innerHTML = `<i class="bx ${opts.icon.replace(/[^\w-]/g, '')}"></i>`;
      btn.addEventListener('click', () => { PluginLog.guard(def.name, opts.run); });
      document.getElementById('noodleos-taskbar-panel')?.prepend(btn);
      undo.push(() => btn.remove());
      return btn;
    },
  };
  const theirs = PluginLog.guard(def.name, () => def.ambient!.run(ui));
  return () => {
    if (typeof theirs === 'function') PluginLog.guard(def.name, theirs);
    for (const f of undo.reverse()) f();
  };
}
