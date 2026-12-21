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
