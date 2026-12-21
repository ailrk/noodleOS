/*
 * Tests for a workspace as a file (sync/transfer.ts): what's on it is in the
 * file, and taken in it's a new workspace beside what's there, with nothing
 * of the file's ids, and nothing left pointing at what stayed behind.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Doc from '../src/sync/doc.ts';
import * as Text from '../src/sync/text.ts';
import * as Transfer from '../src/sync/transfer.ts';
import type { Stamp, WorkspaceDoc } from '../src/sync/doc.ts';
import { readFileSync } from 'node:fs';
import { elements, map, tuple, unfold, type Gen } from './lib/gen.ts';
import { forAll } from './lib/prop.ts';
import { applyOp, genOp } from './workspaceOps.ts';

let n = 0;
const stamp = (): Stamp => ({ replica: 'r', wall: 1000 + ++n, counter: 0 });
const win = (pluginName: string, workspaceId: string) =>
  ({ meta: { pluginName, title: pluginName, workspaceId }, geometry: { x: 1, y: 2, width: 300, height: 200 }, minimized: false });

/** Two workspaces: `a` with two windows cabled together and to its own input, one cabled to a window of `b`. */
function sample(): WorkspaceDoc {
  let d = Doc.emptyDoc();
  d = Doc.create(d, 'workspaces', 'a', { name: 'Sound', io: { inputs: [{ name: 'in 1', kind: 'any' }], outputs: [] } }, stamp());
  d = Doc.create(d, 'workspaces', 'b', { name: 'Other' }, stamp());
  d = Doc.create(d, 'windows', 'w1', win('Signal source', 'a'), stamp());
  d = Doc.create(d, 'windows', 'w2', win('Oscilloscope', 'a'), stamp());
  d = Doc.create(d, 'windows', 'w3', win('Speaker', 'b'), stamp());
  for (const ends of [
    { fromWindowId: 'w1', toWindowId: 'w2', toPortName: 'signal' },
    { fromWindowId: Doc.workspaceNodeId('a'), fromPortName: 'in:in 1', toWindowId: 'w1', toPortName: 'file' },
    { fromWindowId: 'w1', toWindowId: 'w3', toPortName: 'signal' },
  ]) d = Doc.create(d, 'cables', Doc.cableId(ends), { ends }, stamp());
  d = Doc.setWindowState(d, 'w1', 'speed', 2, stamp());
  d = Doc.setWindowState(d, 'w1', 'seat:0', { user: 'u', name: 'U' }, stamp());
  d = Doc.setWindowState(d, 'w3', 'volume', 5, stamp());
  d = Text.setText(d, { windowId: 'w2', key: 'note' }, 'hello', stamp());
  d = Doc.create(d, 'boxes', 'box', { home: { workspaceId: 'a' }, name: 'Tools', position: { x: 0, y: 0 } }, stamp());
  d = Doc.boxToolIcon(d, 'a', 'Speaker', { x: 3, y: 4 }, 'box', stamp());
  return d;
}

test('a workspace\'s file has what\'s on it, and nothing of the others', () => {
  const slice = Transfer.sliceOf(sample(), 'a')!;
  assert.deepEqual(slice.windows.map(w => w.id), ['w1', 'w2']);
  assert.equal(slice.cables.length, 2, 'the cable to the other workspace\'s window stays behind');
  assert.deepEqual(slice.state.map(s => s.owner.key), ['speed'], 'who was seated isn\'t in it');
  assert.deepEqual(slice.texts, [{ owner: { windowId: 'w2', key: 'note' }, text: 'hello' }]);
  assert.equal(Transfer.sliceOf(sample(), 'nowhere'), null);
});

test('through a file and back: a new workspace beside the old, the same on it, under new ids', () => {
  const doc = sample();
  const file = Transfer.parse(JSON.stringify(Transfer.fileOf(Transfer.sliceOf(doc, 'a')!)))!;
  let id = 0;
  const newId = () => `n${++id}`;
  const at = Transfer.placesFor(file.workspace!, newId);
  let got = Transfer.addSlice(doc, file.workspace!, at, 'Sound (2)', newId, stamp());
  for (const t of Transfer.textsOf(file.workspace!, at)) got = Text.setText(got, t.owner, t.text, stamp());

  assert.deepEqual(Transfer.sliceOf(got, 'a'), Transfer.sliceOf(doc, 'a'), 'what was there is as it was');
  const added = Transfer.sliceOf(got, at.workspaceId)!;
  assert.equal(added.name, 'Sound (2)');
  assert.deepEqual(added.io, file.workspace!.io);
  assert.deepEqual(added.windows.map(w => w.meta.pluginName).sort(), ['Oscilloscope', 'Signal source']);
  assert.ok(added.windows.every(w => !['w1', 'w2'].includes(w.id) && w.meta.workspaceId === at.workspaceId));
  const ids = new Set([...added.windows.map(w => w.id), Doc.workspaceNodeId(at.workspaceId)]);
  assert.equal(added.cables.length, 2);
  assert.ok(added.cables.every(c => ids.has(c.ends.fromWindowId) && ids.has(c.ends.toWindowId)), 'its cables are among its own');
  assert.deepEqual(added.state.map(s => [s.owner.key, s.value]), [['speed', 2]]);
  assert.deepEqual(added.texts.map(t => t.text), ['hello']);
  assert.equal(added.toolIcons[0].box, added.boxes[0].id, 'the icon is in the box that came with it');
  assert.notEqual(added.boxes[0].id, 'box');
});

test('what isn\'t a state file is not taken for one', () => {
  for (const text of ['', 'nonsense', '{}', '{"noodleos":2,"level":"workspace"}', '{"noodleos":1,"level":"workspace"}', '{"noodleos":1,"level":"planet"}']) {
    assert.equal(Transfer.parse(text), null, text);
  }
  assert.equal(Transfer.parse('{"noodleos":1,"level":"project","rooms":[]}')?.level, 'project');
});

test('the plugins a file\'s windows are of, whichever its level', () => {
  const doc = sample();
  assert.deepEqual([...Transfer.pluginsIn(Transfer.fileOf(Transfer.sliceOf(doc, 'a')!))], [['Signal source', 1], ['Oscilloscope', 1]]);
  const project = { noodleos: 1, level: 'project' as const, rooms: [{ name: 'den', document: doc }, { name: 'bare' }], desktops: [{ document: 'junk' }] };
  assert.equal(Transfer.pluginsIn(project).size, 3);
});

// ---------------------------------------------------------------------------
// Whatever the document: what must hold of a workspace taken out and put in
// ---------------------------------------------------------------------------

/** A document after a run of random edits (windows opened, moved, closed, cabled; workspaces and links added). */
const edited: Gen<WorkspaceDoc> = map(
  unfold({ doc: Doc.create(Doc.emptyDoc(), 'workspaces', 'first', { name: 'First' }, stamp()), at: 5000 }, ({ doc, at }) =>
    map(genOp(doc), op => ({ doc: applyOp(doc, op, { replica: 'g', wall: at, counter: 0 }), at: at + 1 })), { max: 40, pMore: 0.95 }),
  ({ doc }) => doc);

/** A document, and one of its workspaces. */
const docAndWorkspace: Gen<[WorkspaceDoc, string]> = src => {
  const doc = edited(src);
  return [doc, elements(...Doc.live(doc, 'workspaces').map(ws => ws.id))(src)];
};

/** Everything live in a document, by table and id, as text: to see what changed. */
const everything = (doc: WorkspaceDoc) => new Map(Doc.TABLE_NAMES.flatMap(table =>
  Doc.live(doc, table).map(e => [`${table}/${e.id}`, Doc.canonicalJson(e)] as [string, string])));

/** A slice without the names its things go by: what's on it, to compare two of them. */
function shape(slice: Transfer.WorkspaceSlice) {
  const index = new Map(slice.windows.map((w, i) => [w.id, `window ${i}`] as [string, string]));
  const name = (id: string) => index.get(id) ?? (id === Doc.workspaceNodeId(slice.id) ? 'the workspace' : id);
  return {
    name: slice.name, io: slice.io,
    windows: slice.windows.map(({ id: _, meta, ...w }) => ({ ...w, meta: { ...meta, workspaceId: '' } })),
    cables: slice.cables.map(c => `${name(c.ends.fromWindowId)} > ${name(c.ends.toWindowId)} ${c.ends.toPortName}`).sort(),
    state: slice.state.map(s => `${name(s.owner.windowId)} ${s.owner.key} = ${JSON.stringify(s.value)}`).sort(),
    links: slice.links.map(l => Doc.canonicalJson({ ...l, target: { ...l.target, workspaceId: '' } })).sort(),
  };
}

function takenIn(doc: WorkspaceDoc, workspaceId: string) {
  const file = Transfer.parse(JSON.stringify(Transfer.fileOf(Transfer.sliceOf(doc, workspaceId)!)))!;
  let n = 0;
  const newId = () => `fresh-${++n}`;
  const at = Transfer.placesFor(file.workspace!, newId);
  const after = Transfer.addSlice(doc, file.workspace!, at, 'Taken in', newId, { replica: 'in', wall: 900000, counter: 0 });
  return { file, at, after };
}

test('taking a workspace in changes nothing that was there', () => {
  forAll(docAndWorkspace, ([doc, ws]) => {
    const before = everything(doc), after = everything(takenIn(doc, ws).after);
    for (const [key, was] of before) assert.equal(after.get(key), was, `${key} is as it was`);
  });
});

test('what\'s taken in is what was taken out, under names of its own', () => {
  forAll(docAndWorkspace, ([doc, ws]) => {
    const { file, at, after } = takenIn(doc, ws);
    const added = Transfer.sliceOf(after, at.workspaceId)!;
    assert.deepEqual(shape({ ...added, name: file.workspace!.name }), shape(file.workspace!));
    // None of the names it had is used again, and none of its own was there before.
    const before = everything(doc);
    for (const key of everything(after).keys()) {
      if (before.has(key)) continue;
      assert.ok(!file.workspace!.windows.some(w => key === `windows/${w.id}`), `${key} isn't a window's old name`);
    }
    assert.ok(added.windows.every(w => Doc.get(doc, 'windows', w.id) === null));
  });
});

test('a workspace taken in is whole by itself: nothing in it points outside it', () => {
  forAll(docAndWorkspace, ([doc, ws]) => {
    const { at, after } = takenIn(doc, ws);
    const mine = new Set([...Doc.live(after, 'windows').filter(w => w.meta.workspaceId === at.workspaceId).map(w => w.id), Doc.workspaceNodeId(at.workspaceId)]);
    const added = new Set([...everything(after).keys()].filter(k => !everything(doc).has(k)));
    for (const c of Doc.live(after, 'cables')) {
      if (!added.has(`cables/${c.id}`)) continue;
      assert.ok(mine.has(c.ends.fromWindowId) && mine.has(c.ends.toWindowId), 'a cable that came with it is between its own windows');
    }
    for (const s of Doc.live(after, 'windowState')) if (added.has(`windowState/${s.id}`)) assert.ok(mine.has(s.owner.windowId));
    for (const l of Doc.live(after, 'hLinks')) if (added.has(`hLinks/${l.id}`)) assert.equal(l.target.workspaceId, at.workspaceId);
  });
});

test('a file from before is still read: the workspace it holds comes in as it was written', () => {
  // (Written by the first version that had state files. A file someone kept must go on being taken in.)
  const file = Transfer.parse(readFileSync(new URL('./fixtures/workspace-v1.noodleos.json', import.meta.url), 'utf8'));
  assert.ok(file, 'it\'s still taken for a state file');
  let n = 0;
  const newId = () => `n${++n}`;
  const at = Transfer.placesFor(file.workspace!, newId);
  let doc = Transfer.addSlice(Doc.emptyDoc(), file.workspace!, at, file.workspace!.name, newId, stamp());
  for (const t of Transfer.textsOf(file.workspace!, at)) doc = Text.setText(doc, t.owner, t.text, stamp());
  const got = Transfer.sliceOf(doc, at.workspaceId)!;
  assert.equal(got.name, 'Sound');
  assert.deepEqual(got.io, { inputs: [{ name: 'in 1', kind: 'any' }], outputs: [] });
  assert.deepEqual(got.windows.map(w => [w.meta.pluginName, w.geometry.width]).sort(), [['Oscilloscope', 300], ['Signal source', 300]]);
  assert.equal(got.cables.length, 2);
  assert.deepEqual(got.state.map(s => [s.owner.key, s.value]), [['speed', 2]]);
  assert.deepEqual(got.texts.map(t => t.text), ['hello']);
  assert.equal(got.toolIcons[0].box, got.boxes[0].id);
});
