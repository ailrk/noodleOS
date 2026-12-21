/*
 * Search everywhere: one box (Ctrl+K, or the taskbar's magnifier) that finds
 * tools, the boxes on Home, Settings tabs, storage, and files by name in all
 * of it.
 *
 * Tools, boxes, tabs and targets are known here and match as you type, by
 * their name in any language: the server is asked once how each is said in
 * the others (NoodleOS.Locale.ways), so "设置" finds Settings in an English
 * page. Only what the interface itself says has other names: a name someone
 * made up is found as it was typed. Files come
 * from the server's index of names (NoodleOS.FileIndex), asked for a moment
 * after the typing stops: no storage is asked, so it's quick wherever the
 * files are. Enter opens what's chosen; for a file, Ctrl+Enter goes to the
 * folder it's in instead.
 */

import { iconEl } from '../ui/fileArt.js';
import { tr } from '../lib/i18n.js';
import * as Client from '../lib/client.js';
import * as Home from './home/home.js';
import * as HomeItems from './home/homeItems.js';
import * as Location from '../lib/location.js';
import * as Plugins from './plugins/pluginLaunch.js';
import * as Workspace from './windows/workspace.js';

declare const htmx: any;

interface Item {
  group: string;
  icon: string;
  label: string;
  /** Said beside it, quietly: where a file is. */
  hint?: string;
  run(): void;
  /** What Ctrl+Enter does, where that's something else. */
  alt?(): void;
}

/** A file as the server answers with it (see searchEverywhere): where it is, and what its storage is called. */
interface Found {
  at: string; in: string;
  name: string; dir: boolean; mime: string;
}

export interface Hooks {
  /** Open Settings, at a tab. */
  openSettings(tab: string): void;
  /** May this person see the tabs only an admin has? */
  admin(): boolean;
}

const SETTINGS_TABS = [
  { tab: 'profile',    label: 'Profile',    icon: 'bx-user',    admin: false },
  { tab: 'plugins',    label: 'Plugins',    icon: 'bx-plug',    admin: true  },
  { tab: 'targets',    label: tr('Storage'),    icon: 'bx-data',    admin: true  },
  { tab: 'appearance', label: 'Appearance', icon: 'bx-palette', admin: false },
  { tab: 'history',    label: 'History',    icon: 'bx-history', admin: false },
  { tab: 'state',      label: 'State',      icon: 'bx-transfer', admin: false },
  { tab: 'sync',       label: 'Sync',       icon: 'bx-sync',     admin: false },
  { tab: 'debug',      label: 'Debug',      icon: 'bx-bug-alt', admin: false },
];

/** How long after the last key the files are asked for. */
const ASK_AFTER_MS = 120;

let hooks: Hooks;
let root: HTMLElement | null = null;
let input: HTMLInputElement;
let list: HTMLElement;
let foot: HTMLElement;
let shown: Item[] = [];
let active = 0;
let files: Item[] = [];
let indexing: string[] = [];
let asked = 0;          // the latest request: an older answer is dropped
let askTimer = 0;

export function init(h: Hooks): void {
  hooks = h;
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (root) close(); else open();
    }
  });
}

export function open(): void {
  if (root) { input.focus(); return; }
  root = document.createElement('div');
  root.className = 'palette';
  root.addEventListener('mousedown', e => { if (e.target === root) close(); });

  const box = document.createElement('div');
  box.className = 'palette-box';
  const top = document.createElement('label');
  top.className = 'palette-input';
  const glass = document.createElement('i');
  glass.className = 'bx bx-search';
  input = document.createElement('input');
  input.type = 'text';
  input.placeholder = tr('Search files, tools and settings');
  input.spellcheck = false;
  input.autocomplete = 'off';
  top.append(glass, input);
  list = document.createElement('div');
  list.className = 'palette-list';
  foot = document.createElement('div');
  foot.className = 'palette-foot';
  box.append(top, list, foot);
  root.append(box);
  document.body.append(root);

  input.addEventListener('input', () => { active = 0; askForFiles(); draw(); });
  input.addEventListener('keydown', onKey);
  files = []; indexing = []; active = 0;
  draw();
  void learnWays(known().map(item => item.label));
  input.focus();
}

export function close(): void {
  window.clearTimeout(askTimer);
  asked++;
  root?.remove();
  root = null;
}

function onKey(e: KeyboardEvent): void {
  switch (e.key) {
    case 'Escape':    e.preventDefault(); close(); break;
    case 'ArrowDown': e.preventDefault(); move(1); break;
    case 'ArrowUp':   e.preventDefault(); move(-1); break;
    case 'Enter': {
      e.preventDefault();
      const item = shown[active];
      if (item) choose(item, e.ctrlKey || e.metaKey);
      break;
    }
  }
}

function move(by: number): void {
  if (shown.length === 0) return;
  active = (active + by + shown.length) % shown.length;
  mark();
  list.querySelector('.palette-item.is-active')?.scrollIntoView({ block: 'nearest' });
}

function choose(item: Item, alt: boolean): void {
  close();
  if (alt && item.alt) item.alt(); else item.run();
}

/** The words typed, in lower case. */
function words(): string[] {
  return input.value.toLowerCase().split(/\s+/).filter(Boolean);
}

/** Every way a name here is said, in the languages there are; none for a name the interface doesn't say. */
const ways = new Map<string, string[]>();

/** Ask how the names not asked about yet are said in the other languages. */
async function learnWays(names: string[]): Promise<void> {
  const unknown = [...new Set(names)].filter(n => !ways.has(n));
  if (unknown.length === 0) return;
  for (const n of unknown) ways.set(n, []);
  try {
    const res = await Client.noodleosFetch('/search/names', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(unknown) });
    if (!res.ok) throw new Error(res.statusText);
    for (const [name, said] of Object.entries(await res.json() as Record<string, string[]>)) ways.set(name, said);
    if (root) draw();
  } catch { for (const n of unknown) ways.delete(n); /* offline: found by the name shown, and asked again next time */ }
}

/** Is every word typed in the item's name, as it's said in some language? */
function matches(item: Item, typed: string[]): boolean {
  const said = [item.label, ...(ways.get(item.label) ?? [])].join('\n').toLowerCase();
  return typed.every(w => said.includes(w));
}

/** What's known here: tools, the boxes on Home, Settings tabs, targets. */
function known(): Item[] {
  const tools: Item[] = Plugins.desktopTools().map(tool => ({
    group: tr('Tools'), icon: tool.icon, label: tool.label, run: () => Plugins.launchTool(tool),
  }));
  const tabs: Item[] = SETTINGS_TABS.filter(t => !t.admin || hooks.admin()).map(t => ({
    group: tr('Settings'), icon: t.icon, label: tr(t.label), hint: tr('Settings'), run: () => hooks.openSettings(t.tab),
  }));
  const targets: Item[] = [...document.querySelectorAll<HTMLElement>('.target-tab')].map(tab => ({
    group: tr('Storage'),
    icon: tab.querySelector('.target-tab-icon i')?.className.replace(/^bx\s+/, '') ?? 'bx-folder',
    label: tab.dataset.targetName ?? tr('Home'),
    run: () => htmx.trigger(tab, 'click'),
  }));
  const home = document.querySelector<HTMLElement>('.target-tab:not([data-target-name])');
  const boxes: Item[] = Workspace.getHomeBoxes().map(box => ({
    group: tr('Home'), icon: 'bx-grid-alt', label: box.name, hint: tr('Box'),
    run: () => { Home.openBox(box.id); if (home) htmx.trigger(home, 'click'); },
  }));
  return [...tools, ...boxes, ...tabs, ...targets];
}

function askForFiles(): void {
  window.clearTimeout(askTimer);
  const q = input.value.trim();
  const mine = ++asked;
  if (q === '') { files = []; indexing = []; return; }
  askTimer = window.setTimeout(async () => {
    try {
      const res = await Client.noodleosFetch('/search/everywhere?q=' + encodeURIComponent(q));
      if (!res.ok || mine !== asked || !root) return;
      const answer = await res.json() as { results: Found[]; indexing: string[] };
      if (mine !== asked || !root) return;
      files = answer.results.map(fileItem);
      indexing = answer.indexing;
      draw();
    } catch { /* offline: what's known here still shows */ }
  }, ASK_AFTER_MS);
}

function fileItem(f: Found): Item {
  const at     = Location.parse(f.at);
  const folder = Location.parent(at);
  const ref    = (where: Location.Location, dir: boolean) => ({
    targetId: where.target, clientPath: Location.clientPath(where), path: where.path,
    mime: dir ? 'inode/directory' : f.mime, label: f.name, icon: dir ? 'dir' : '',
  });
  return {
    group: tr('Files'),
    icon: f.dir ? 'bxs-folder' : 'bx-file',
    label: f.name,
    hint: [f.in, ...Location.way(folder)].join(' › '),
    run: () => HomeItems.openLink(ref(at, f.dir)),
    alt: () => HomeItems.goToSource(ref(folder, true)),
  };
}

function draw(): void {
  const ws = words();
  const local = known().filter(item => matches(item, ws));
  shown = [...local, ...files];
  if (active >= shown.length) active = 0;

  list.replaceChildren();
  let group = '';
  shown.forEach((item, n) => {
    if (item.group !== group) {
      group = item.group;
      const head = document.createElement('div');
      head.className = 'palette-group';
      head.textContent = group;
      list.append(head);
    }
    const row = document.createElement('div');
    row.className = 'palette-item';
    row.dataset.n = String(n);
    const icon = iconEl(item.icon);
    const label = document.createElement('span');
    label.className = 'palette-label';
    label.textContent = item.label;
    row.append(icon, label);
    if (item.hint) {
      const hint = document.createElement('span');
      hint.className = 'palette-hint';
      hint.textContent = item.hint;
      row.append(hint);
    }
    row.addEventListener('mousemove', () => { if (active !== n) { active = n; mark(); } });
    row.addEventListener('click', e => choose(item, e.ctrlKey || e.metaKey));
    list.append(row);
  });
  if (shown.length === 0) {
    const none = document.createElement('div');
    none.className = 'palette-none';
    none.textContent = tr('Nothing by that name.');
    list.append(none);
  }
  mark();

  const still = indexing.length ? tr('Still reading {names}: more may turn up.', { names: indexing.join(', ') }) : '';
  foot.replaceChildren();
  const keys = document.createElement('span');
  keys.textContent = tr('↑↓ choose · Enter open · Ctrl+Enter show in folder · Esc close');
  const note = document.createElement('span');
  note.className = 'palette-note';
  note.textContent = still;
  foot.append(keys, note);
}

function mark(): void {
  for (const row of list.querySelectorAll<HTMLElement>('.palette-item')) {
    row.classList.toggle('is-active', row.dataset.n === String(active));
  }
}
