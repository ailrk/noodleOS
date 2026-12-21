/*
 * Settings → State: what's here as a file, and a file taken in.
 *
 * Three levels: a workspace (anyone's to export and take in: it's part of
 * the desktop they have; sync/transfer.ts), a room, and the whole project
 * (an admin's, done by the server: NoodleOS.Server.Transfer).
 *
 * Taking a file in is two steps: first what it would come to here is shown
 * (what's kept, and what's left out because it isn't here), then it's done
 * if that's wanted. It only ever adds: a new workspace, new rooms.
 */

import * as Client from '../lib/client.js';
import { i18n, tr } from '../lib/i18n.js';
import * as Transfer from '../sync/transfer.js';
import * as Workspace from './windows/workspace.js';

const URL_ = '/admin/transfer';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  e.append(...children);
  return e;
}

function section(icon: string, title: string, hint: string, ...children: Node[]): HTMLElement {
  return el('section', 'settings-section', el('h3', 'settings-section-title', el('i', `bx ${icon}`), ' ' + title), el('p', 'settings-hint', hint), ...children);
}

function download(name: string, file: unknown): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(file)], { type: 'application/json' }));
  Object.assign(document.createElement('a'), { href: url, download: `${name.replace(/[^\p{L}\p{N} ._-]+/gu, '_')}.noodleos.json` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const json = async (res: Response | null) => res?.ok ? res.json() : Promise.reject(new Error(await res?.text() || tr('The server didn\'t answer')));

export function mount(root: HTMLElement): void {
  const admin = i18n().admin;
  root.replaceChildren(el('div', 'state-file', exporting(admin), el('hr', 'settings-divider'), importing(admin)));
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

function exporting(admin: boolean): HTMLElement {
  const option = (value: string, label: string) => Object.assign(el('option', '', label), { value });
  const level = el('select', 'form-control', option('workspace', tr('A workspace')));
  const which = el('select', 'form-control');
  const personal = el('input'); personal.type = 'checkbox';
  const withPersonal = el('label', 'state-file-check', personal, ' ' + tr('With everyone\'s own desktop'));
  const said = el('p', 'settings-hint');
  const go = el('button', 'btn btn-secondary', el('i', 'bx bx-download'), ' ' + tr('Export'));
  let rooms: string[] = [];
  level.setAttribute('aria-label', tr('What to export'));
  which.setAttribute('aria-label', tr('Which one'));

  const draw = () => {
    const names = level.value === 'workspace' ? Workspace.workspaceList().map(ws => [ws.id, ws.name]) : rooms.map(r => [r, r]);
    which.replaceChildren(...names.map(([value, label]) => option(value, label)));
    which.hidden = level.value === 'project';
    withPersonal.hidden = level.value !== 'project';
    go.disabled = level.value !== 'project' && names.length === 0;
  };
  level.addEventListener('change', draw);
  if (admin) {
    level.append(option('room', tr('A room')), option('project', tr('The whole project')));
    Client.noodleosFetch('/admin/state').then(json).then((s: { rooms: { name: string }[] }) => { rooms = s.rooms.map(r => r.name); draw(); }).catch(() => {});
  }

  go.addEventListener('click', async () => {
    said.textContent = '';
    try {
      if (level.value === 'workspace') {
        const slice = Workspace.workspaceSlice(which.value);
        if (slice) download(slice.name, Transfer.fileOf(slice));
        return;
      }
      const query = level.value === 'room' ? `?room=${encodeURIComponent(which.value)}` : `?personal=${personal.checked}`;
      download(level.value === 'room' ? which.value : 'project', await json(await Client.noodleosFetch(URL_ + query)));
    } catch (e) { said.textContent = (e as Error).message; }
  });

  draw();
  return section('bx-export', tr('Export'),
    admin ? tr('A workspace, a room, or everything, as a file. Files themselves aren\'t in it: it\'s what\'s on the desktops, the rooms and who\'s in them.')
          : tr('A workspace as a file: its windows, their cables and what\'s on its Home. Files themselves aren\'t in it.'),
    el('div', 'state-file-row', level, which, withPersonal, go), said);
}

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

interface RoomReport { name: string; as: string; members: number; membersLeftOut: string[]; grants: number; grantsLeftOut: number }
interface Report { rooms: RoomReport[]; desktops: number; desktopsLeftOut: string[] }

/** The plugins a file's windows are of that aren't here, as a line to show; none: nothing. */
function missingPlugins(file: Transfer.StateFile): string[] {
  const missing = [...Transfer.pluginsIn(file)].filter(([name]) => !Workspace.canShow(name));
  const windows = missing.reduce((n, [, count]) => n + count, 0);
  return missing.length === 0 ? [] : [tr('{n} windows are of plugins that aren\'t installed here ({names}): they stay closed until the plugin is there.',
    { n: String(windows), names: missing.map(([name]) => name).join(', ') })];
}

/** What a workspace file comes to here. */
function workspaceLines(file: Transfer.StateFile): string[] {
  const ws = file.workspace!;
  return [tr('A workspace, "{name}": {windows} windows, {cables} cables, {links} links on its Home. It\'s added as a new workspace.',
    { name: ws.name, windows: String(ws.windows.length), cables: String(ws.cables.length), links: String(ws.links.length) }),
    ...missingPlugins(file)];
}

/** What the server says a room or project file comes to here. */
function reportLines(file: Transfer.StateFile, r: Report): string[] {
  const rooms = r.rooms.flatMap(room => [
    room.as === room.name ? tr('The room "{name}" is added, with members: {members}, grants: {grants}.', { name: room.name, members: String(room.members), grants: String(room.grants) })
      : tr('The room "{name}" is added as "{as}" (there\'s one of that name), with members: {members}, grants: {grants}.', { name: room.name, as: room.as, members: String(room.members), grants: String(room.grants) }),
    ...(room.membersLeftOut.length ? [tr('Left out of it, not being users here: {names}.', { names: room.membersLeftOut.map(n => n || '?').join(', ') })] : []),
    ...(room.grantsLeftOut ? [tr('Left out of it: {n} grants in storage that isn\'t here.', { n: String(room.grantsLeftOut) })] : []),
  ]);
  return [
    ...(rooms.length ? rooms : [tr('No rooms in it.')]),
    ...(r.desktops ? [tr('{n} people\'s own desktops are merged into what they have.', { n: String(r.desktops) })] : []),
    ...(r.desktopsLeftOut.length ? [tr('Left out, not being users here, the desktops of: {names}.', { names: r.desktopsLeftOut.map(n => n || '?').join(', ') })] : []),
    ...missingPlugins(file),
  ];
}

function importing(admin: boolean): HTMLElement {
  const pick = el('input'); pick.type = 'file'; pick.accept = '.json,application/json'; pick.hidden = true;
  const choose = el('label', 'btn btn-secondary', el('i', 'bx bx-upload'), ' ' + tr('Choose a file'), pick);
  const shown = el('div', 'state-file-report');
  const say = (...lines: string[]) => shown.replaceChildren(...lines.map(l => el('p', '', l)));

  /** What it would come to, and the two ways on from there. */
  const offer = (lines: string[], take: () => Promise<string>) => {
    const yes = el('button', 'btn btn-accent', tr('Take it in')), no = el('button', 'btn btn-secondary', tr('Cancel'));
    say(...lines);
    shown.append(el('div', 'state-file-row', yes, no));
    no.addEventListener('click', () => say());
    yes.addEventListener('click', async () => {
      yes.disabled = no.disabled = true;
      say(await take().catch((e: Error) => e.message));
    });
  };

  pick.addEventListener('change', async () => {
    const chosen = pick.files?.[0];
    pick.value = '';
    if (!chosen) return;
    const file = Transfer.parse(await chosen.text());
    if (!file) { say(tr('This isn\'t a noodleOS state file (or it\'s of a version this one doesn\'t know).')); return; }
    if (file.level === 'workspace') {
      offer(workspaceLines(file), async () => { Workspace.addWorkspaceFrom(file.workspace!); return tr('Added: it\'s the workspace shown now.'); });
      return;
    }
    if (!admin) { say(tr('This file is a room or a whole project: taking it in is an admin\'s.')); return; }
    const send = (apply: boolean): Promise<Report> => Client.noodleosFetch(`${URL_}?apply=${apply}`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(file) }).then(json);
    try { offer(reportLines(file, await send(false)), async () => { await send(true); return tr('Taken in.'); }); }
    catch (e) { say((e as Error).message); }
  });

  return section('bx-import', tr('Import'),
    tr('Take in a file exported here or elsewhere. It only adds: what\'s here stays as it is. You\'re shown what it comes to before anything is done.'),
    el('div', 'state-file-row', choose), shown);
}
