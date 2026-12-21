/*
 * Tests for who may sit where in a window's seats (seatRules.ts): nobody takes
 * the seat of someone who's there, and nobody sits in two.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isFree, isHeld, seatFor, seatOf, sitDown, type Sitter, type SeatList } from '../src/desktop/windows/seatRules.ts';

const who = (user: string): Sitter => ({ user, name: user.toUpperCase() });
const present = (...users: string[]) => (user: string) => users.includes(user);

test('the first free seat, unless one is asked for', () => {
  const now = [who('a'), null, null];
  assert.equal(seatFor(now, present('a', 'me')), 1);
  assert.equal(seatFor(now, present('a', 'me'), 2), 2);
});

test('a seat someone in the room has is not to be had; theirs who left, it is', () => {
  const now = [who('a'), who('b')];
  assert.equal(seatFor(now, present('a', 'b', 'me')), -1);
  assert.equal(seatFor(now, present('a', 'b', 'me'), 0), -1);
  assert.equal(seatFor(now, present('a', 'me')), 1, 'b left: their seat is free');
  assert.equal(seatFor(now, present('a', 'me'), 1), 1);
});

test('a seat that isn\'t there is not to be had', () => {
  assert.equal(seatFor([null, null], present('me'), 2), -1);
  assert.equal(seatFor([null, null], present('me'), -1), -1);
});

test('sitting somewhere else is getting up from where you were; nobody else moves', () => {
  const now = [who('me'), who('a'), null];
  assert.deepEqual(sitDown(now, who('me'), 2), [null, who('a'), who('me')]);
  assert.deepEqual(sitDown(now, who('me'), 0), now, 'sitting where you are changes nothing');
});

test('whatever the seats and whoever is there: one seat a person, and the others keep theirs', () => {
  let seed = 11;
  const next = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const people = ['me', 'a', 'b', 'c'];
  for (let round = 0; round < 2000; round++) {
    // Seats as sharing could leave them: anyone in any of them, the same person in two even.
    const now: SeatList = Array.from({ length: 1 + next(4) }, () => next(3) === 0 ? null : who(people[next(people.length)]));
    const here = present(...people.filter(() => next(2) === 0), 'me');
    const wanted = next(2) === 0 ? undefined : next(now.length + 1);
    const i = seatFor(now, here, wanted);
    if (i < 0) continue;
    assert.ok(isFree(now, i, here), 'a seat taken is one that was free');
    const after = sitDown(now, who('me'), i);
    assert.equal(after.filter(s => s?.user === 'me').length, 1, 'me, in one seat');
    assert.equal(seatOf(after, 'me'), i);
    after.forEach((s, n) => { if (n !== i && now[n]?.user !== 'me') assert.equal(s, now[n], 'nobody else is moved'); });
  }
});

test('a window is held by those seated who are here; those who left hold nothing', () => {
  const now = [who('a'), null];
  assert.equal(isHeld(now, present('a', 'me')), true);
  assert.equal(isHeld(now, present('me')), false, 'a left: the window is anyone\'s to close');
  assert.equal(isHeld([null, null], present('me')), false);
});
