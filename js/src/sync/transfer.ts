/*
 * A workspace as a file, and a file's workspace added to a document.
 *
 * A state file is one of three levels: a workspace (made and taken in here,
 * by the browser: it's part of a document it has), a room, or the whole
 * project (the server's: NoodleOS.Server.Transfer). They share the envelope
 * { noodleos: 1, level, … }.
 *
 * A workspace in a file is what's on it, without the document's history:
 * its windows and their state, the cables among them (and to its own inputs
 * and outputs), the texts written in them, and its Home (links, where the
 * tools' icons are, boxes). Cables to other workspaces stay behind: their
 * other end isn't in the file.
 *
 * Taken in, it's a new workspace: every id is made anew, so it's added
 * beside what's there and is never put over anything. What it names that
 * isn't here is left as it is, and shows as such: a window of a plugin that
 * isn't installed isn't opened until the plugin is, a link to a file that
 * isn't there says so. Who was seated at a window is left out: the seats
 * are for those who are here.
 */

import * as Doc from './doc.ts';
import * as Text from './text.ts';
import type { BoxFields, CableFields, HLinkFields, Live, Stamp, TextOwner, ToolIconFields, WindowFields, WindowStateFields, WorkspaceDoc, WorkspaceIO } from './doc.ts';

export const FORMAT = 1;

export interface WorkspaceSlice {
  id: string;
  name: string;
  io?: WorkspaceIO;
  windows: Live<WindowFields>[];
  cables: CableFields[];
  state: WindowStateFields[];
  texts: { owner: TextOwner; text: string }[];
  links: HLinkFields[];
  toolIcons: ToolIconFields[];
  boxes: Live<BoxFields>[];
}

export type Level = 'workspace' | 'room' | 'project';

/** A state file. `workspace`: the browser's level; `rooms` and `desktops` (each with a document): the server's. */
export interface StateFile {
  noodleos: number;
  level: Level;
  workspace?: WorkspaceSlice;
  rooms?: { name: string; document?: unknown }[];
  desktops?: { document?: unknown }[];
}

const SEAT = /^seat:\d+$/;      // (desktop/windows/seats.ts)

/** What's on a workspace, as a file has it. Null: there's no such workspace. */
export function sliceOf(doc: WorkspaceDoc, workspaceId: string): WorkspaceSlice | null {
  const ws = Doc.get(doc, 'workspaces', workspaceId);
  if (!ws) return null;
  const plain = <T extends { id: string }>({ id: _, ...fields }: T) => fields;
  const windows = Doc.live(doc, 'windows').filter(w => w.meta.workspaceId === workspaceId);
  const inside = new Set([...windows.map(w => w.id), Doc.workspaceNodeId(workspaceId)]);
  const owned = (o: TextOwner) => inside.has(o.windowId);
  const owners = new Map([...Doc.live(doc, 'textRuns')].filter(t => owned(t.owner)).map(t => [Doc.windowStateId(t.owner.windowId, t.owner.key), t.owner]));
  return {
    id: workspaceId, name: ws.name, ...(ws.io ? { io: ws.io } : {}),
    windows,
    cables: Doc.live(doc, 'cables').filter(c => inside.has(c.ends.fromWindowId) && inside.has(c.ends.toWindowId)).map(plain),
    state: Doc.live(doc, 'windowState').filter(s => owned(s.owner) && !SEAT.test(s.owner.key)).map(plain),
    texts: [...owners.values()].map(owner => ({ owner, text: Text.text(doc, owner) })).filter(t => t.text !== ''),
    links: Doc.live(doc, 'hLinks').filter(h => h.target.workspaceId === workspaceId).map(plain),
    toolIcons: Doc.live(doc, 'toolIcons').filter(t => t.owner.workspaceId === workspaceId).map(plain),
    boxes: Doc.live(doc, 'boxes').filter(b => b.home.workspaceId === workspaceId),
  };
}

export const fileOf = (workspace: WorkspaceSlice): StateFile => ({ noodleos: FORMAT, level: 'workspace', workspace });

/** A file's text as a state file. Null: it isn't one (or is of a version this one doesn't know). */
export function parse(text: string): StateFile | null {
  try {
    const file = JSON.parse(text) as StateFile;
    const levels: Level[] = ['workspace', 'room', 'project'];
    if (file?.noodleos !== FORMAT || !levels.includes(file.level)) return null;
    return file.level !== 'workspace' || isSlice(file.workspace) ? file : null;
  } catch { return null; }
}

function isSlice(s: WorkspaceSlice | undefined): boolean {
  const lists: (keyof WorkspaceSlice)[] = ['windows', 'cables', 'state', 'texts', 'links', 'toolIcons', 'boxes'];
  return !!s && typeof s.id === 'string' && typeof s.name === 'string' && lists.every(k => Array.isArray(s[k]));
}

/** The plugins whose windows are in a file, whichever its level, with how many windows each. */
export function pluginsIn(file: StateFile): Map<string, number> {
  const documents = [...(file.rooms ?? []), ...(file.desktops ?? [])]
    .map(d => { try { return Doc.live(d.document as WorkspaceDoc, 'windows'); } catch { return []; } });
  const count = new Map<string, number>();
  for (const w of [...(file.workspace?.windows ?? []), ...documents.flat()]) {
    const name = w.meta?.pluginName;
    if (name) count.set(name, (count.get(name) ?? 0) + 1);
  }
  return count;
}

/** Where a slice's things go: the ids they get here. */
export interface Places { workspaceId: string; of: Map<string, string> }

/** New ids for a slice's workspace, windows and boxes. */
export function placesFor(slice: WorkspaceSlice, newId: () => string): Places {
  const workspaceId = newId();
  return {
    workspaceId,
    of: new Map([[Doc.workspaceNodeId(slice.id), Doc.workspaceNodeId(workspaceId)],
      ...[...slice.windows, ...slice.boxes].map(x => [x.id, newId()] as [string, string])]),
  };
}

/** Add a slice to a document, as a new workspace called `name`. (Its texts are written after: `textsOf`.) */
export function addSlice(doc: WorkspaceDoc, slice: WorkspaceSlice, at: Places, name: string, newId: () => string, stamp: Stamp): WorkspaceDoc {
  const ws = at.workspaceId, to = (id: string) => at.of.get(id);
  /** The box a link or an icon is in, as it's kept here: said only where the file said it. */
  const boxOf = (id: string | null | undefined) => id === undefined ? {} : { box: (id && to(id)) || null };
  doc = Doc.create(doc, 'workspaces', ws, { name, ...(slice.io ? { io: slice.io } : {}) }, stamp);
  for (const { id, ...w } of slice.windows) doc = Doc.create(doc, 'windows', to(id)!, { ...w, meta: { ...w.meta, workspaceId: ws } }, stamp);
  for (const b of slice.boxes) doc = Doc.create(doc, 'boxes', to(b.id)!, { home: { workspaceId: ws }, name: b.name, position: b.position }, stamp);
  for (const c of slice.cables) {
    const fromWindowId = to(c.ends.fromWindowId), toWindowId = to(c.ends.toWindowId);
    if (!fromWindowId || !toWindowId) continue;
    const ends = { ...c.ends, fromWindowId, toWindowId };
    doc = Doc.create(doc, 'cables', Doc.cableId(ends), { ...c, ends }, stamp);
  }
  for (const s of slice.state) {
    const windowId = to(s.owner.windowId);
    if (windowId && !SEAT.test(s.owner.key)) doc = Doc.setWindowState(doc, windowId, s.owner.key, s.value, stamp);
  }
  for (const l of slice.links) doc = Doc.create(doc, 'hLinks', newId(), { ...l, target: { ...l.target, workspaceId: ws }, ...boxOf(l.box) }, stamp);
  for (const t of slice.toolIcons) {
    doc = Doc.create(doc, 'toolIcons', Doc.toolIconId(ws, t.owner.tool), { owner: { workspaceId: ws, tool: t.owner.tool }, position: t.position, ...boxOf(t.box) }, stamp);
  }
  return doc;
}

/** A slice's texts, as they're to be written here (each with a stamp of its own: Text.setText). */
export function textsOf(slice: WorkspaceSlice, at: Places): { owner: TextOwner; text: string }[] {
  return slice.texts.flatMap(t => {
    const windowId = at.of.get(t.owner.windowId);
    return windowId ? [{ owner: { windowId, key: t.owner.key }, text: t.text }] : [];
  });
}
