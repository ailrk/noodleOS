/*
 * Tests for where things go on the Home desktop (homeSpots.ts): on desktops of
 * every size, filled at random, a new thing never stands on another.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freeSpot, freeSpots, overlaps, type Spot } from '../src/desktop/home/homeSpots.ts';

/** The same "random" numbers every run: a failure can be run again. */
function random(seed: number): () => number {
  return () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
}

const desktops = (count: number) => {
  const next = random(7);
  return Array.from({ length: count }, () => {
    const area = { width: Math.floor(next() * 1900), height: Math.floor(next() * 1100) };
    const taken: Spot[] = Array.from({ length: Math.floor(next() * 60) }, () => ({ x: Math.floor(next() * area.width), y: Math.floor(next() * area.height) }));
    return { area, taken };
  });
};

test('the first place on an empty desktop is the top of the rightmost column', () => {
  assert.deepEqual(freeSpot([], { width: 1440, height: 900 }), { x: 1300, y: 64 });
});

test('a column fills down, then the one to its left', () => {
  const area = { width: 1440, height: 400 };
  assert.deepEqual(freeSpots(4, [], area), [{ x: 1300, y: 64 }, { x: 1300, y: 184 }, { x: 1180, y: 64 }, { x: 1180, y: 184 }]);
});

test('whatever is on it, a new thing stands on nothing, inside the desktop\'s left edge and below its top', () => {
  for (const { area, taken } of desktops(500)) {
    const at = freeSpot(taken, area);
    assert.ok(!taken.some(t => overlaps(t, at)), `${JSON.stringify(at)} on ${JSON.stringify(area)}`);
    assert.ok(at.x >= 0 && at.y >= 64);
    assert.ok(at.x <= Math.max(0, area.width - 140), 'no further right than the rightmost column');
  }
});

test('things placed one after another stand on neither each other nor what was there', () => {
  for (const { area, taken } of desktops(200)) {
    const placed = freeSpots(12, taken, area);
    placed.forEach((at, i) => {
      assert.ok(!taken.some(t => overlaps(t, at)));
      assert.ok(!placed.slice(0, i).some(p => overlaps(p, at)), `two of the new on each other: ${JSON.stringify(placed)}`);
    });
  }
});

test('a desktop too narrow for two columns, or too short for a row, still has room: down the left edge', () => {
  const placed = freeSpots(5, [{ x: 0, y: 64 }], { width: 120, height: 50 });
  assert.ok(placed.every(p => p.x === 0));
  assert.deepEqual(placed.map(p => p.y), [184, 304, 424, 544, 664]);
});

test('a column that ends near the left edge doesn\'t put a thing on one standing there', () => {
  // The rightmost column is at x = 20; it's full. What comes next can't be at x = 0, 20 away.
  const area = { width: 160, height: 300 };
  const full = freeSpots(2, [], area);
  assert.deepEqual(full.map(p => p.x), [20, 20]);
  const next = freeSpot(full, area);
  assert.ok(!full.some(p => overlaps(p, next)), JSON.stringify(next));
});
