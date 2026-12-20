/*
 * Tests for the rules of the board games that come with noodleOS
 * (noodleos/data/games): each game's rules are plain functions of its state,
 * so they're run here without a page. What a game draws isn't tested here.
 *
 * The games are plain JavaScript, and their states plain objects: there are
 * no types of theirs to check this file against.
 */
// @ts-nocheck

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

declare const structuredClone: <T>(value: T) => T;

// The page's side of things, as far as loading a game's file needs it.
const el = (): any => new Proxy(function () {}, { get: (_t, k) => k === 'style' ? {} : k === 'classList' ? { add() {} } : el(), apply: () => el() });
const page = globalThis as any;
page.window = { noodleos: { registerPlugin() {}, t: (s: string) => s, h: () => el() } };
page.document = { createElement: () => el(), head: { append() {} } };
for (const file of ['kit', 'poker', 'eights', 'mahjong', 'diggers']) {
  new Function(readFileSync(new URL(`../../noodleos/data/games/${file}.js`, import.meta.url), 'utf8'))();
}
const games = page.window.noodleos.games;
const eq = (what: string, got: unknown, want: unknown) => assert.deepEqual(got, want, what);

test('poker: hands rank, betting goes round, pots are split', () => {
  const { rank5, best, better, deal, act } = games.poker;
  eq('straight flush', rank5(['9S', 'TS', 'JS', 'QS', 'KS'])[0], 8);
  eq('wheel is a straight, five high', rank5(['AS', '2D', '3C', '4H', '5S']), [4, 3]);
  eq('full house', rank5(['9S', '9D', '9C', 'KH', 'KS']), [6, 7, 11]);
  eq('two pair beats a pair', better(rank5(['9S', '9D', '4C', '4H', 'KS']), rank5(['AS', 'AD', '4C', '7H', 'KS'])) > 0, true);
  eq('best of seven finds the flush', best(['2H', '9H', 'KH', '3H', '7H', 'AS', 'AD'])[0], 5);
  // Three players; everyone calls to the river, checks down.
  let s: any = deal([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }], null);
  eq('blinds posted', s.seats.map(p => p.bet), [0, 10, 20]);
  eq('first to act is after the big blind', s.turn, 0);
  for (let n = 0; n < 40 && s.phase === 'bet'; n++) s = act(s, s.seats[s.turn].id, 'call');
  eq('ends in a showdown with five cards', [s.phase, s.board.length], ['showdown', 5]);
  eq('chips are conserved', s.seats.reduce((n, p) => n + p.chips, 0), 3000);
  eq('someone won', s.result.winners.length > 0, true);
  // Everyone folds to the big blind.
  s = deal([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }], s);
  eq('button moved', s.dealer, 1);
  s = act(s, s.seats[s.turn].id, 'fold'); s = act(s, s.seats[s.turn].id, 'fold');
  eq('last one standing wins without showing', [s.phase, s.result.shown, s.result.winners.length], ['showdown', false, 1]);
  // Not your turn: nothing happens.
  s = deal([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], null);
  eq('heads up: the dealer is the small blind and acts first', [s.seats[s.dealer].bet, s.turn], [10, s.dealer]);
  eq('out of turn is refused', act(structuredClone(s), s.seats[1 - s.turn].id, 'call'), undefined);
  eq('a raise too small is refused', act(structuredClone(s), s.seats[s.turn].id, 'raise', 25), undefined);
  // All in and a call: the board runs out, chips conserved.
  const first = s.seats[s.turn].id;
  s = act(s, first, 'raise', 1000);
  eq('all in', s.seats.find(p => p.id === first).allIn, true);
  s = act(s, s.seats[s.turn].id, 'call');
  eq('runs to showdown', [s.phase, s.board.length, s.seats.reduce((n, p) => n + p.chips, 0)], ['showdown', 5, 2000]);
  // A side pot: a short stack all in, two others keep betting.
  s = deal([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }], { hand: 1, dealer: 2, seats: [{ id: 'a', chips: 100 }, { id: 'b', chips: 1000 }, { id: 'c', chips: 1000 }] });
  for (let n = 0; n < 60 && s.phase === 'bet'; n++) { const p = s.seats[s.turn]; s = act(s, p.id, p.id === 'a' ? 'raise' : (n < 6 && p.id === 'b' && s.toCall < 300 ? 'raise' : 'call'), p.id === 'a' ? 100 : 300) ?? act(s, p.id, 'call'); }
  eq('side pot hand ends, chips conserved', [s.phase, s.seats.reduce((n, p) => n + p.chips, 0)], ['showdown', 2100]);
  eq('the short stack cannot win more than three times what it put in', s.seats[0].chips <= 300, true);
});

test('crazy eights: what fits, what the special cards do, going out', () => {
  const { deal, act, fits, worth } = games.eights;
  const P = (n: any) => 'abcdef'.slice(0, n).split('').map(id => ({ id, name: id.toUpperCase() }));
  let s: any = deal(P(2), null);
  eq('two players get seven each', s.seats.map(p => p.cards.length), [7, 7]);
  eq('52 cards in all', s.deck.length + s.pile.length + 14, 52);
  eq('three get five', deal(P(3), null).seats.map(p => p.cards.length), [5, 5, 5]);
  const set = (over: any = {}) => ({ round: 1, phase: 'play', deck: ['3C', '4C', '5C', '6C', '7C', '9C'], pile: ['5H'], suit: 'H', dir: 1, owed: 0, drew: false, turn: 0, result: null, said: '',
    seats: [{ id: 'a', name: 'A', cards: ['9H', '5S', '8D', '2H', 'QH', 'AH', 'KC'] }, { id: 'b', name: 'B', cards: ['2S', '7D', '3D'] }, { id: 'c', name: 'C', cards: ['4D', '4S'] }], ...over });
  eq('same suit fits, same rank fits, an eight fits, another does not', ['9H', '5S', '8D', 'KC'].map(c => fits(set(), c)), [true, true, true, false]);
  eq('a card that does not fit is refused', act(set(), 'a', { play: 'KC' }), undefined);
  eq('out of turn is refused', act(set(), 'b', { play: '7D' }), undefined);
  s = act(set(), 'a', { play: '8D', suit: 'C' });
  eq('an eight names the suit', [s.suit, s.turn], ['C', 1]);
  eq('an eight needs a suit', act(set(), 'a', { play: '8D' }), undefined);
  s = act(set(), 'a', { play: '2H' });
  eq('a two is owed by the next player', [s.owed, s.turn], [2, 1]);
  eq('who owes may only answer with a two', [fits(s, '2S'), fits(s, '7D')], [true, false]);
  let t: any = act(structuredClone(s), 'b', { play: '2S' });
  eq('twos stack', [t.owed, t.turn], [4, 2]);
  t = act(t, 'c', { draw: true });
  eq('paying them ends the turn', [t.owed, t.seats[2].cards.length, t.turn], [0, 6, 0]);
  s = act(set(), 'a', { play: 'QH' });
  eq('a queen skips', s.turn, 2);
  s = act(set(), 'a', { play: 'AH' });
  eq('an ace turns it round', [s.dir, s.turn], [-1, 2]);
  s = act(set(), 'a', { pass: true });
  eq('no passing before drawing', s, undefined);
  s = act(set(), 'a', { draw: true });
  eq('drawing takes one and keeps the turn', [s.seats[0].cards.length, s.turn, s.drew], [8, 0, true]);
  eq('only one draw a turn', act(structuredClone(s), 'a', { draw: true }), undefined);
  s = act(s, 'a', { pass: true });
  eq('then passing moves on', [s.turn, s.drew], [1, false]);
  s = set({ turn: 2, pile: ['4H'], suit: 'H' });
  s = act(s, 'c', { play: '4D' }); s = act(s, 'a', { play: '8D', suit: 'S' });
  eq('who owes two cannot play something else', act(act(structuredClone(s), 'b', { play: '2S' }), 'c', { play: '4S' }), undefined);
  s = act(s, 'b', { draw: true }); s = act(s, 'b', { pass: true });
  s = act(s, 'c', { play: '4S' });
  eq('going out ends the round', [s.phase, s.result.winner], ['over', 'c']);
  eq('the winner scores what the others hold', s.result.score, ['9H', '5S', '2H', 'QH', 'AH', 'KC', '2S', '7D', '3D', '9C'].reduce((n, c) => n + worth(c), 0));
  s = set({ deck: [], pile: ['3S', '6D', '5H'] }); s = act(s, 'a', { draw: true });
  eq('an empty deck is the pile turned over, its top left', [s.pile, s.deck.length, s.seats[0].cards.length], [['5H'], 1, 8]);
});

test('mahjong: complete hands, calls, the wait after a discard, who pays', () => {
  const { complete, chows, deal, act } = games.mahjong;
  const T = (s: any) => s.split(' ');
  eq('four sets and a pair', complete(T('m1 m2 m3 p4 p5 p6 s7 s8 s9 z1 z1 z1 z5 z5'), 4), true);
  eq('one tile off is not', complete(T('m1 m2 m3 p4 p5 p6 s7 s8 s9 z1 z1 z1 z5 z6'), 4), false);
  eq('runs do not cross suits', complete(T('m8 m9 p1 p4 p5 p6 s7 s8 s9 z1 z1 z1 z5 z5'), 4), false);
  eq('honours make no runs', complete(T('z1 z2 z3 p4 p5 p6 s7 s8 s9 m1 m1 m1 z5 z5'), 4), false);
  eq('a tangle of one suit', complete(T('m1 m1 m1 m2 m3 m4 m5 m6 m7 m8 m9 m9 m9 m5'), 4), true);
  eq('seven pairs', complete(T('m1 m1 m3 m3 p4 p4 p6 p6 s7 s7 z1 z1 z5 z5'), 4), true);
  eq('with one set shown, three and a pair', complete(T('m1 m2 m3 p4 p5 p6 s7 s8 s9 z5 z5'), 3), true);
  eq('chows with a tile', chows({ tiles: T('m3 m4 m6 m7 p5') }, 'm5'), [['m3', 'm4'], ['m4', 'm6'], ['m6', 'm7']]);
  eq('no chow with an honour', chows({ tiles: T('z1 z2 z3') }, 'z2'), []);
  const P = (n: any) => 'abcd'.slice(0, n).split('').map(id => ({ id, name: id.toUpperCase() }));
  let s: any = deal(P(4), null);
  eq('thirteen each, fourteen to the dealer, 136 in all', [s.seats.map(p => p.tiles.length), s.wall.length + 53], [[14, 13, 13, 13], 136]);
  const base = () => ({ round: 1, phase: 'play', stage: 'discard', wall: T('s1 s2 s3 s4'), turn: 0, drawn: 'z7', last: null, passed: [], result: null, said: '',
    seats: [{ id: 'a', name: 'A', tiles: T('m1 m2 m3 p4 p5 p6 s7 s8 s9 z1 z1 z2 z2 z7'), melds: [], discards: [], points: 25000 },
            { id: 'b', name: 'B', tiles: T('m4 m5 p1 p1 p9 p9 s1 s1 s2 z3 z3 z7 z7'), melds: [], discards: [], points: 25000 },
            { id: 'c', name: 'C', tiles: T('m1 m2 m3 p4 p5 p6 s7 s8 s9 z1 z1 z2 z2'), melds: [], discards: [], points: 25000 }] });
  eq('out of turn is refused', act(base(), 'b', { discard: 'm4' }, 0), undefined);
  eq('a tile not held is refused', act(base(), 'a', { discard: 'p9' }, 0), undefined);
  s = act(base(), 'a', { discard: 'z7' }, 1000);
  eq('a discard opens the claims', [s.stage, s.last.tile, s.seats[0].tiles.length], ['claim', 'z7', 13]);
  eq('the next player waits a moment to draw', act(structuredClone(s), 'b', { draw: true }, 1500), undefined);
  eq('…unless the others have passed', act(act(structuredClone(s), 'c', { pass: true }, 1100), 'b', { draw: true }, 1200)?.stage, 'discard');
  eq('…or the moment is over', [act(structuredClone(s), 'b', { draw: true }, 4000)?.turn, act(structuredClone(s), 'b', { draw: true }, 4000)?.seats[1].tiles.length], [1, 14]);
  eq('only the next player draws', act(structuredClone(s), 'c', { draw: true }, 9000), undefined);
  let t: any = act(structuredClone(s), 'b', { pung: true }, 1100);
  eq('a pung shows three, takes the discard away, and it is their discard', [t.seats[1].melds, t.seats[0].discards, t.turn, t.stage, t.seats[1].tiles.length], [[['z7', 'z7', 'z7']], [], 1, 'discard', 11]);
  eq('no pung without two', act(structuredClone(s), 'c', { pung: true }, 1100), undefined);
  s = act(base(), 'a', { discard: 'm3' }, 0);
  t = act(structuredClone(s), 'b', { chow: ['m5', 'm4'] }, 10);
  eq('a chow by the next player', [t.seats[1].melds, t.turn], [[['m3', 'm4', 'm5']], 1]);
  eq('not by anyone else', act(structuredClone(s), 'c', { chow: ['m1', 'm2'] }, 10), undefined);
  s = act(base(), 'a', { discard: 'z2' }, 0);
  t = act(structuredClone(s), 'c', { ron: true }, 10);
  eq('winning on a discard: whoever discarded pays', [t.phase, t.result.how, t.result.change], ['over', 'ron', [-2000, 0, 2000]]);
  eq('not without a complete hand', act(structuredClone(s), 'b', { ron: true }, 10), undefined);
  s = base(); s.seats[0].tiles = T('m1 m2 m3 p4 p5 p6 s7 s8 s9 z1 z1 z1 z2 z2');
  t = act(s, 'a', { tsumo: true }, 0);
  eq('winning on your own draw: everyone pays', [t.phase, t.result.change, t.seats.map(p => p.points)], ['over', [2000, -1000, -1000], [27000, 24000, 24000]]);
  s = act(base(), 'a', { discard: 'z7' }, 0); s.wall = [];
  t = act(s, 'b', { draw: true }, 9000);
  eq('the wall out: nobody wins', [t.phase, t.result.draw], ['over', true]);
});

test('gem diggers: digging, building, tools, the last round', () => {
  const { plans, deal, act, KINDS } = games.diggers;
  const all = plans();
  eq('thirty plans, three tools of each kind and more', [all.length, KINDS.map(k => all.filter(c => c.makes === k).length)], [30, [4, 4, 4, 4, 4]]);
  eq('a tool never costs what it digs', all.filter(c => c.makes && c.cost[c.makes]).length, 0);
  eq('every plan costs something', all.every(c => Object.values(c.cost).reduce((a, b) => a + b, 0) >= 3), true);
  const held = (p: any) => KINDS.reduce((n, k) => n + p.gems[k], 0);
  let s: any = deal([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }], null);
  eq('five plans out, the first has two gems, the rest three', [s.market.length, s.deck.length, s.seats.map(held)], [5, 25, [2, 3, 3]]);
  eq('out of turn is refused', act(structuredClone(s), 'b', { dig: true }), undefined);
  s = act(s, 'a', { dig: true });
  eq('digging turns up three and keeps the turn', [s.dug.length, s.turn], [3, 0]);
  eq('nothing else until two are kept', [act(structuredClone(s), 'a', { dig: true }), act(structuredClone(s), 'a', { build: s.market[0].id })], [undefined, undefined]);
  eq('two different ones must be kept', act(structuredClone(s), 'a', { keep: [1, 1] }), undefined);
  s = act(s, 'a', { keep: [0, 2] });
  eq('keeping two ends the turn', [held(s.seats[0]), s.turn, s.dug], [4, 1, null]);
  const rich = (over: any = {}) => { const g = deal([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], null); for (const p of g.seats) for (const k of KINDS) p.gems[k] = 2; return Object.assign(g, over); };
  s = rich(); s.market[0] = { id: 99, cost: { R: 2, S: 1 }, points: 1, makes: 'E' };
  let t: any = act(structuredClone(s), 'a', { build: 99 });
  eq('building pays, scores, gives the tool, refills the market, ends the turn', [t.seats[0].gems.R, t.seats[0].gems.S, t.seats[0].points, t.seats[0].tools, t.market[0].id !== 99, t.turn], [0, 1, 1, ['E'], true, 1]);
  s.market[1] = { id: 98, cost: { R: 3 }, points: 2, makes: null };
  eq('a plan too dear is refused', act(structuredClone(s), 'a', { build: 98 }), undefined);
  t = act(t, 'b', { dig: true }); t = act(t, 'b', { keep: [0, 1] });
  eq('a tool digs at the start of its owner’s turn', [t.turn, t.seats[0].gems.E], [0, 3]);
  s = rich(); s.seats[0].gems.R = 3;
  t = act(structuredClone(s), 'a', { swap: { give: 'R', get: 'A' } });
  eq('three for one, and the turn goes on', [t.seats[0].gems.R, t.seats[0].gems.A, t.turn], [0, 3, 0]);
  eq('not without three', act(structuredClone(s), 'a', { swap: { give: 'S', get: 'A' } }), undefined);
  s = rich(); s.seats[1].tools = ['R', 'R', 'R', 'R']; for (const k of KINDS) s.seats[1].gems[k] = 2; s.seats[1].gems.R = 3;
  t = act(s, 'a', { dig: true }); t = act(t, 'a', { keep: [0, 1] });
  eq('twelve gems at most: tools rest when full', held(t.seats[1]), 12);
  s = rich(); s.seats[0].points = 11; s.market[0] = { id: 99, cost: { R: 1 }, points: 2, makes: null };
  t = act(s, 'a', { build: 99 });
  eq('twelve points: the round is played out, the other still has a turn', [t.final, t.phase, t.turn], [true, 'play', 1]);
  t = act(t, 'b', { dig: true }); t = act(t, 'b', { keep: [0, 1] });
  eq('then it ends, and the most points wins', [t.phase, t.result.winner], ['over', 'a']);
});
