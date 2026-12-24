/*
 * What's on the Home desktop: file links, desktop tools, and boxes that hold
 * some of them. This module knows what each one is: how it's drawn, what
 * opening it does, and how to name it to the workspace doc. Where the icons
 * stand and how they're moved is home.ts.
 */

import * as Workspace from '../windows/workspace.js';
import type { HLink, HomeBox, HomeRef } from '../windows/workspace.js';
import * as Plugins from '../plugins/pluginLaunch.js';
import { registerOpener } from '../plugins/pluginUI.js';
import * as Editor from '../files/editor.js';
import Viewer from '../../ui/viewer.js';
import { fileArt, toolArt } from '../../ui/fileArt.js';
import * as Thumbnails from '../files/thumbnails.js';
import { tr } from '../../lib/i18n.js';
import { freeSpot, freeSpots, type Area, type Spot } from './homeSpots.js';

/** A link or a tool: what a box can hold. */
export type Leaf =
  | { kind: 'link'; link: HLink }
  | { kind: 'tool'; tool: Plugins.DesktopTool; x: number; y: number; box: string | null };

export type Item = Leaf | { kind: 'box'; box: HomeBox; members: Leaf[] };

/** The icons on the desktop itself. A box comes with what's in it; an empty box isn't shown. */
export function onDesktop(): Item[] {
  const links: Leaf[] = Workspace.getHLinks().map(link => ({ kind: 'link', link }));
  const placed = Workspace.getToolIcons();
  // (A tool nobody has placed stands where there's room until `settleNewTools` gives it a place to keep.)
  const taken: Spot[] = Object.values(placed).filter(at => at.box === null);
  const free = () => ({ ...freeSpot(taken, homeArea()), box: null });
  const tools: Leaf[] = Plugins.desktopTools().map(tool => {
    const at = placed[tool.key] ?? free();
    taken.push(at);
    return { kind: 'tool', tool, x: at.x, y: at.y, box: at.box };
  });
  const boxOf = (leaf: Leaf) => leaf.kind === 'link' ? leaf.link.box : leaf.box;
  const leaves = [...links, ...tools];
  const boxes: Item[] = Workspace.getHomeBoxes()
    .map(box => ({ kind: 'box' as const, box, members: leaves.filter(l => boxOf(l) === box.id) }))
    .filter(b => b.members.length > 0);
  return [...leaves.filter(l => boxOf(l) === null), ...boxes];
}

/** How big the desktop is. */
function homeArea(): Area {
  const canvas = document.getElementById('home-canvas');
  return { width: canvas?.clientWidth || window.innerWidth, height: canvas?.clientHeight || window.innerHeight };
}

/** Where what's on the desktop itself stands (not what's in a box). */
function takenOnDesktop(): Spot[] {
  return [
    ...Object.values(Workspace.getToolIcons()).filter(at => at.box === null),
    ...Workspace.getHomeBoxes(),
    ...Workspace.getHLinks().filter(l => l.box === null),
  ];
}

/** Places on the desktop for `n` things to stand in, where there's room now: for what comes out of a box. */
export function roomFor(n: number): Spot[] {
  return freeSpots(n, takenOnDesktop(), homeArea());
}

/**
 * Give the tools nobody has placed yet (a plugin just added, a noodleOS
 * just set up) a place to keep, so the others don't shift when one comes.
 * One that says which box it starts in (`desktop.group`) goes in a box by
 * that name, with the others of its group: a noodleOS's tools and games
 * come in two boxes, not twenty icons. The rest stand where there's room.
 * From then on each is wherever the person puts it.
 */
export function settleNewTools(): void {
  const placed = Workspace.getToolIcons();
  const fresh = Plugins.desktopTools().filter(t => !placed[t.key]);
  if (fresh.length === 0) return;
  const taken = takenOnDesktop(), area = homeArea();
  const spot = () => { const at = freeSpot(taken, area); taken.push(at); return at; };
  for (const group of new Set(fresh.map(t => t.group).filter((g): g is string => !!g))) {
    const id = `${Workspace.activeWorkspace()}/group/${group}`;
    const at = Workspace.getHomeBoxes().find(b => b.id === id) ?? spot();
    // (What's in a box takes no room on the desktop: each is written as standing where its box does.)
    Workspace.ensureHomeBox(id, group, at, fresh.filter(t => t.group === group).map(t => ({ ref: { kind: 'tool', key: t.key }, x: at.x, y: at.y })));
  }
  Workspace.placeHomeItems(fresh.filter(t => !t.group).map(t => ({ ref: { kind: 'tool', key: t.key }, ...spot() })));
}

/** How the workspace doc names it. */
export function refOf(item: Item): HomeRef {
  switch (item.kind) {
    case 'link': return { kind: 'link', id: item.link.id };
    case 'tool': return { kind: 'tool', key: item.tool.key };
    case 'box':  return { kind: 'box', id: item.box.id };
  }
}

/** One string per item, for the DOM and for sets. */
export function keyOf(item: Item): string {
  const ref = refOf(item);
  return ref.kind + ':' + (ref.kind === 'tool' ? ref.key : ref.id);
}

/** Where it stands on the desktop (for something in a box: where it stood before). */
export function placeOf(item: Item): { x: number; y: number } {
  switch (item.kind) {
    case 'link': return { x: item.link.x, y: item.link.y };
    case 'tool': return { x: item.x, y: item.y };
    case 'box':  return { x: item.box.x, y: item.box.y };
  }
}

export function labelOf(item: Item): string {
  switch (item.kind) {
    case 'link': return item.link.label ?? basename(item.link.path);
    case 'tool': return item.tool.label;
    case 'box':  return item.box.name;
  }
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

/** The icon: its art and its label. home.ts places it and gives it its behaviour. */
export function icon(item: Item): HTMLElement {
  const el = document.createElement('div');
  el.className = 'hlink-icon';
  el.dataset.key = keyOf(item);
  el.title = titleOf(item);
  el.appendChild(art(item, true));

  const label = document.createElement('span');
  label.className = 'hlink-label';
  label.textContent = labelOf(item);
  el.appendChild(label);
  return el;
}

/** `pictures`: show an image or video itself (not for the small icons on a box). */
function art(item: Item, pictures: boolean): HTMLElement {
  switch (item.kind) {
    case 'tool': return toolArt(item.tool.icon);
    case 'link': {
      const { link } = item;
      return fileArt({
        name: basename(link.path), mime: link.mime, isDir: isFolder(link),
        thumbnail: pictures
          ? (link.mime.startsWith('image/') ? '/thumbnail' : '/serve') + '?file=' + encodeURIComponent(link.clientPath) + '&target=' + encodeURIComponent(link.targetId)
          : undefined,
      });
    }
    case 'box': return boxArt(item.box.id, item.members);
  }
}

/** The page of each box's tile that's showing (boxes with more than a tile holds). This tab's own. */
const boxPage = new Map<string, number>();

/**
 * A box's tile: what's inside, each as its own icon, small. Up to four stand
 * two by two; more, three by three; more than nine are in pages, turned with
 * the arrows under them (or the wheel). See "Home boxes" in style-desktop.css.
 */
function boxArt(id: string, members: Leaf[]): HTMLElement {
  const tile = document.createElement('div');
  tile.className = 'file-art';
  tile.dataset.art = 'box';
  const side = members.length > 4 ? 3 : 2, each = side * side;
  const pages = Math.ceil(members.length / each);
  tile.dataset.side = String(side);
  const grid = document.createElement('div');
  grid.className = 'box-grid';
  tile.append(grid);
  let dots: HTMLElement | null = null;
  const show = (page: number) => {
    const n = Math.max(0, Math.min(pages - 1, page));
    boxPage.set(id, n);
    grid.replaceChildren(...members.slice(n * each, (n + 1) * each).map(m => art(m, true)));
    dots?.replaceChildren(...Array.from({ length: pages }, (_, i) => Object.assign(document.createElement('i'), { className: i === n ? 'is-on' : '' })));
    Thumbnails.scan();
  };
  if (pages > 1) {
    // Turning the pages is the tile's own business: it isn't a click on the box, or the start of a drag.
    const pager = document.createElement('div');
    pager.className = 'box-pager';
    const turn = (by: number, label: string, icon: string) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.setAttribute('aria-label', label);
      btn.innerHTML = `<i class="bx ${icon}"></i>`;
      for (const kind of ['pointerdown', 'mousedown', 'dblclick'] as const) btn.addEventListener(kind, e => e.stopPropagation());
      btn.addEventListener('click', e => { e.stopPropagation(); show(((boxPage.get(id) ?? 0) + by + pages) % pages); });
      return btn;
    };
    dots = document.createElement('span');
    dots.className = 'box-dots';
    pager.append(turn(-1, tr('Previous page'), 'bx-chevron-left'), dots, turn(1, tr('Next page'), 'bx-chevron-right'));
    tile.append(pager);
    tile.addEventListener('wheel', e => { e.preventDefault(); show((boxPage.get(id) ?? 0) + (e.deltaY > 0 ? 1 : -1)); }, { passive: false });
  }
  show(boxPage.get(id) ?? 0);
  return tile;
}

function titleOf(item: Item): string {
  switch (item.kind) {
    case 'tool': return item.tool.label;
    case 'box':  return `${item.box.name} (${item.members.map(labelOf).join(', ')})`;
    case 'link': {
      // The full name on hover (the label may be cut short, or renamed).
      const name = basename(item.link.path);
      return item.link.label && item.link.label !== name ? `${item.link.label} (${name})` : name;
    }
  }
}

// ---------------------------------------------------------------------------
// Opening
// ---------------------------------------------------------------------------

/** A file somewhere: a link on Home is one, and so is what a search found. */
export type FileRef = Pick<HLink, 'targetId' | 'path' | 'clientPath' | 'mime' | 'icon' | 'label'>;

/**
 * What a plugin asks for to have a file opened as it opens in the list
 * (`ui.open('file', { targetId, path, name, mime })`, the path as `files`
 * gives it): its viewer, or where a folder is.
 */
export function register(): void {
  registerOpener('__files__', 'file', '__files__', (f: { targetId: string; path: string; name: string; mime: string }) =>
    openLink({ targetId: f.targetId, path: decodeURIComponent(f.path), clientPath: f.path, mime: f.mime, icon: '', label: f.name }));
}

/** A link opens as its file does in storage. */
export function openLink(lnk: FileRef): void {
  if (isFolder(lnk)) { goToSource(lnk); return; }

  // A plugin that views this kind of file does, as in the file list.
  const viewer = Plugins.viewerFor(Plugins.fileParams(lnk.targetId, lnk.clientPath, basename(lnk.path), lnk.mime));
  if (viewer) { viewer(); return; }

  if (lnk.mime.startsWith('image/') || lnk.mime.startsWith('video/') || lnk.mime.startsWith('audio/')) {
    new Viewer({ path: lnk.clientPath, mime: lnk.mime, targetId: lnk.targetId }).show();
    return;
  }

  if (lnk.mime === 'application/pdf') {
    window.open(`/serve?file=${encodeURIComponent(lnk.clientPath)}&target=${encodeURIComponent(lnk.targetId)}`, '_blank');
    return;
  }

  Editor.open({ targetId: lnk.targetId, path: lnk.clientPath, name: lnk.label ?? basename(lnk.path) });
}

/** Go to where the file is, in its storage (no viewer). */
export function goToSource(lnk: FileRef): void {
  const tab = findTargetTab(lnk.targetId);
  if (!tab) return;

  const targetDir = lnk.mime === 'inode/directory' ? lnk.clientPath : dirPath(lnk.clientPath);
  const doCD = () => fireHtmxGet('/cd?dir=' + encodeURIComponent(targetDir));

  if (tab.classList.contains('current-target')) {
    doCD();
  } else {
    // Once the page is on that target (client.ts has noted it by then): any
    // other swap settling first would send the cd to the target being left.
    document.body.addEventListener('noodleos:targetChanged', doCD, { once: true });
    htmx.trigger(tab, 'click');
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function findTargetTab(targetId: string): HTMLElement | null {
  for (const tab of document.querySelectorAll<HTMLElement>('.target-tab')) {
    const hxGet = tab.getAttribute('hx-get') ?? '';
    const tid   = new URLSearchParams(hxGet.split('?')[1] ?? '').get('target');
    if (tid === targetId) return tab;
  }
  return null;
}

function fireHtmxGet(url: string): void {
  const el = document.createElement('div');
  el.setAttribute('hx-get', url);
  el.setAttribute('hx-swap', 'none');
  document.body.appendChild(el);
  htmx.process(el);
  htmx.trigger(el, 'click');
  requestAnimationFrame(() => el.remove());
}

function dirPath(clientPath: string): string {
  const parts = clientPath.split('/').filter(Boolean);
  parts.pop();
  return '/' + parts.join('/');
}

/** A link's `icon` is the file type it was pinned with ('dir' for a folder; see HLinkFields). */
function isFolder(lnk: FileRef): boolean {
  return lnk.icon === 'dir' || lnk.icon.includes('folder') || lnk.mime === 'inode/directory';
}

export function basename(path: string): string {
  return path.split('/').filter(Boolean).pop() ?? path;
}
