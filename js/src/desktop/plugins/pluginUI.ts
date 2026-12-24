/*
 * The `ui` object handed to JS plugins.
 *
 * Synced state
 * ------------
 * A plugin's window can keep state that persists across reloads and is synced
 * across tabs and devices (a CRDT: see sync/doc.ts):
 *
 *   const win = ui.window({ title: 'Grep' });
 *   const pattern = win.state('pattern', '');    // key, value until first set
 *   input.value = pattern.get();
 *   input.oninput = () => pattern.set(input.value);
 *   pattern.subscribe(v => { input.value = v; }); // changes from other tabs/devices
 *
 * Each key is its own last-writer-wins value: two tabs setting different keys at
 * the same time both win; for one key the later set wins. Store a whole object
 * under one key when its parts must change together. Values must be JSON.
 * `subscribe` is not called for the window's own `set`s.
 *
 * For text that several people may edit at once, use `win.text(key)` instead:
 * concurrent edits merge character by character (a Fugue CRDT: see
 * sync/text.ts) rather than the later one replacing the other.
 *
 *   const text = win.text('body');
 *   ta.value = text.get();
 *   ta.oninput = () => text.set(ta.value);        // records only what changed
 *   text.subscribe((v, move) => {                 // keep the caret in place
 *     const [s, e] = [move(ta.selectionStart), move(ta.selectionEnd)];
 *     ta.value = v;
 *     ta.setSelectionRange(s, e);
 *   });
 *
 * State and text are synced only for windows the workspace can reopen (node
 * plugins); for other windows they stay in this tab, with the same API.
 *
 * Synced state must be self-contained: it must say everything needed to show
 * it in any tab or device, without relying on what that tab has on screen
 * (its current target, folder or file list). E.g. the viewer stores
 * { targetId, path, mime } and loads the file from that alone; the file list
 * on screen only adds extras (prev/next) when it happens to match.
 *
 * Seats
 * -----
 * A window that only some should use (a game's players) has seats: those
 * seated use it, everyone else watches, and may be shown something else than
 * what's in it. See seats.ts.
 *
 *   const seats = win.seats({ count: 2, labels: ['White', 'Black'] });
 *
 * Opening something with another plugin
 * -------------------------------------
 * A plugin doesn't call another plugin: it asks for a kind of thing to be
 * opened, and whichever plugin opens that kind does it.
 *
 *   ui.open('plugin-script', script);            // asks
 *   registerPlugin({ name: 'My editor',          // answers
 *     opens: [{ kind: 'plugin-script', label: 'My editor', run(script, ui) { … } }] });
 *
 * Several plugins may open the same kind; which one does is the person's
 * choice, kept in their browser (`chooseOpener`). Neither side knows the
 * other, so either can be replaced. What a subject is, is the kind's to say.
 */

import * as Balloon from '../../ui/balloon.js';
import * as Workspace from '../windows/workspace.js';
import * as Client from '../../lib/client.js';
import * as PluginLog from './pluginLog.js';
import * as Seats from '../windows/seats.js';
import * as Presence from '../windows/presence.js';
import * as Channels from '../windows/channel.js';
import * as NodeGraph from '../windows/nodeGraph.js';
import { currentFolder } from './folder.js';
import * as LiveFolder from '../../ui/liveFolder.js';
import type { WindowHandle, WindowOptions } from '../../ui/window.js';
export type { WindowHandle } from '../../ui/window.js';
export type { SharedValue, SharedText } from '../windows/workspace.js';

/** A plugin's window: a WindowHandle plus its synced state and texts. */
export interface PluginWindow extends WindowHandle {
  state<T>(key: string, initial: T): Workspace.SharedValue<T>;
  text(key: string): Workspace.SharedText;
  /** Give the window seats: only those seated use it, the others watch (see seats.ts). */
  seats(opts: Seats.SeatsOptions): Seats.Seats;
}

export interface PluginUI {
  window(opts?: { title?: string; width?: number; height?: number }): PluginWindow;
  notify(msg: string, kind?: 'info' | 'error'): void;
  fetch(path: string, opts?: RequestInit): Promise<Response>;
  selectedFiles(): string[];
  /** The folder the file view shows: its storage, its path (empty: the top) and its name. Null on Home. */
  folder(): { targetId: string; path: string; name: string } | null;
  refresh(): void;
  /** Have a plugin that opens this kind of thing open it. False: none does. */
  open(kind: string, subject: unknown): boolean;
  /** Who this is, as the others see them. Null: there are no logins (or it isn't known yet). */
  me(): Presence.Peer | null;
  /** The others who have the workspace document open now: one for each of their tabs, with where it is. */
  people(): Presence.Peer[];
  /** Called when someone comes, goes or moves. Returns unsubscribe. */
  onPeople(cb: () => void): () => void;
  /** The workspace this tab is showing. */
  workspace(): string;
  /** Say things to the others as they happen, kept nowhere (see channel.ts). */
  channel(name: string): Channels.Channel;
  /**
   * Open another node plugin's window, as if it had been picked from the
   * menu: `at` says where, `into` cables its output into a window's input
   * (a game's table opening a player's hand, already plugged in; `under`
   * draws that cable beneath the windows, out of the table's way). The new
   * window's id; null if there's no such node plugin.
   */
  spawn(pluginName: string, opts?: { at?: { x: number; y: number }; into?: { window: string; port: string; under?: boolean } }): string | null;
}

// ---------------------------------------------------------------------------
// Openers
// ---------------------------------------------------------------------------

/** Something that opens a kind of thing: a plugin's `opens` entry, or built in. */
export interface Opener {
  /** Who it is, for the choice: the plugin's name. */
  plugin: string;
  kind: string;
  label: string;
  run(subject: unknown): void;
}

const builtinOpeners: Opener[] = [];

/** An opener that's part of noodleOS: it's there when no plugin is, and first among them. */
export function registerOpener(plugin: string, kind: string, label: string, run: (subject: any, ui: PluginUI) => void): void {
  builtinOpeners.push({ plugin, kind, label, run: subject => PluginLog.guard(plugin, () => run(subject, createPluginUI(plugin))) });
}

/** Everything that opens this kind, built in first. */
export function openersOf(kind: string): Opener[] {
  const fromPlugins = (window.noodleos?._jsPlugins ?? []).flatMap(p => (p.opens ?? [])
    .filter(o => o.kind === kind)
    .map(o => ({ plugin: p.name, kind, label: o.label ?? p.name,
                 run: (subject: unknown) => { PluginLog.guard(p.name, () => o.run(subject, createPluginUI(p.name))); } })));
  return [...builtinOpeners.filter(o => o.kind === kind), ...fromPlugins];
}

const choiceKey = (kind: string) => `noodleos-opens-${kind}`;

/** The one the person chose for this kind; else the first there is. */
export function chosenOpener(kind: string): Opener | undefined {
  const all = openersOf(kind);
  let chosen: string | null = null;
  try { chosen = localStorage.getItem(choiceKey(kind)); } catch { /* private mode: the first */ }
  return all.find(o => o.plugin === chosen) ?? all[0];
}

export function chooseOpener(kind: string, plugin: string): void {
  try { localStorage.setItem(choiceKey(kind), plugin); } catch { /* private mode: not kept */ }
}

/** Open a thing with the opener chosen for its kind. False: nothing opens that kind. */
export function open(kind: string, subject: unknown): boolean {
  const opener = chosenOpener(kind);
  opener?.run(subject);
  return opener !== undefined;
}

/**
 * `windowDefaults` override what the plugin asks for; used to reopen a synced
 * window with its saved id, title and geometry.
 */
export function createPluginUI(pluginName: string, windowDefaults: WindowOptions = {}): PluginUI {
  return {

    window(opts = {}) {
      const handle = Workspace.openWindow(pluginName, { ...opts, ...windowDefaults });
      const state = <T>(key: string, initial: T) => Workspace.windowState(handle.id, key, initial);
      return Object.assign(handle, {
        state,
        text: (key: string) => Workspace.windowText(handle.id, key),
        seats: (seated: Seats.SeatsOptions) => Seats.attach({
          root: handle.root, body: handle.body, state,
          closed: cb => { const before = handle.onClose; handle.onClose = () => { cb(); before?.(); }; },
        }, seated),
      });
    },

    notify(msg, kind = 'info') {
      if (kind === 'error') PluginLog.note({ phase: 'said', plugin: pluginName, message: msg });
      Balloon.pushBalloon({
        kind: kind === 'error' ? 'ErrorMsg' : 'InfoMsg',
        msg,
        duration: 3000,
      });
    },

    // What comes back is the plugin's to deal with; a request that failed is noted too.
    async fetch(path, opts = {}) {
      const asked = `${opts.method ?? 'GET'} ${path}`;
      try {
        const res = await Client.noodleosFetch(path, opts);
        if (!res.ok) PluginLog.note({ phase: 'request', plugin: pluginName, message: `${asked} answered ${res.status}` });
        return res;
      } catch (e) {
        PluginLog.note({ phase: 'request', plugin: pluginName, message: `${asked} didn't go through: ${e instanceof Error ? e.message : String(e)}` });
        throw e;
      }
    },

    selectedFiles() {
      return Array.from(
        document.querySelectorAll<HTMLElement>('#table .table-item.selected[data-path]')
      ).map(el => el.dataset.path!);
    },

    folder() {
      return currentFolder();
    },

    refresh() {
      LiveFolder.refresh();
    },

    open,

    me: Presence.me,
    people: Presence.peers,
    onPeople: Presence.listen,
    workspace: Workspace.activeWorkspace,
    channel: Channels.channel,

    spawn(name, opts = {}) {
      const def = NodeGraph.getDef(name);
      if (!def) return null;
      const { inputs, output } = NodeGraph.preparePorts(name, def);
      const ui = createPluginUI(name, opts.at ?? {});
      let made: string | null = null;
      const open = ui.window;
      ui.window = o => { const win = open(o); made ??= win.id; return win; };
      PluginLog.guard(name, () => def.run(inputs, output, ui));
      if (made && opts.into) NodeGraph.connectCable({ fromWindowId: made, toWindowId: opts.into.window, toPortName: opts.into.port }, opts.into.under);
      return made;
    },

  };
}
