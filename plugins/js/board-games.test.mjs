// The Board games plugin: each game's rules held to what the game is, and a
// few played in their windows, on two devices.
//
//   just test_plugins
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { after, before, describe, test } from 'node:test'
import { Desk, admin } from '../../ui-test/desk.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const sleep = ms => new Promise(done => setTimeout(done, ms))

describe('the Board games plugin', () => {
  let desk, page, other

  before(async () => {
    desk = await Desk.open(folder => writeFileSync(join(folder, 'a.txt'), 'a'), { plugins: [join(here, 'board-games/board-games.js')] })
    page = desk.page
    await page.size(1500, 1000)
    other = await desk.loggedIn(admin.name, admin.password)
    await other.click('.target-tab[data-target-type="home"]')
  })
  after(() => desk?.close())

  const rules = body => page.evaluate(`(() => { const { four, checkers, go, sea, sudoku, mines, klondike } = noodleosBoardGames; ${body} })()`)
  const tool = async title => {
    await page.click('.target-tab[data-target-type="home"]')
    const icon = `.home-box-panel .hlink-icon[data-key="tool:${title}/${title}"]`
    for (let tries = 0; tries < 4 && !await page.evaluate(`!!document.querySelector(${JSON.stringify(icon)})`); tries++) { await page.click('.hlink-icon[data-key="box:default/group/Games"]'); await sleep(500) }
    await page.click(icon)
    await page.shown('.noodleos-window .game-says')
  }
  const closeAll = async () => { await page.evaluate('document.querySelectorAll(".noodleos-window .noodleos-window-btn.closes-held").forEach(b => b.click())'); await page.until('!document.querySelector(".noodleos-window")', 'the windows to close') }
  const says = who => who.evaluate('document.querySelector(".noodleos-window .game-says")?.dataset.says')

  test('Four in a row: discs fall to the bottom, four in a line wins whichever way, a full column takes no more', async () => {
    const out = await rules(`
      const play = cols => cols.reduce((s, c) => four.drop(s, c), four.start())
      const up = play([0, 1, 0, 1, 0, 1, 0]), slant = play([0, 1, 1, 2, 2, 3, 2, 3, 3, 6, 3])
      return { first: play([3]).cells.indexOf('0'), up: up.won, slant: slant.won, after: four.drop(up, 2), full: four.drop(play([0, 0, 0, 0, 0, 0]), 0), turn: play([3, 3]).turn }`)
    assert.equal(out.first, 5 * 7 + 3)
    assert.deepEqual(out.up, { who: 0, line: [14, 21, 28, 35] })
    assert.equal(out.slant.who, 0)
    assert.deepEqual(out.slant.line.sort((a, b) => a - b), [17, 23, 29, 35])
    assert.equal(out.after, null); assert.equal(out.full, null); assert.equal(out.turn, 0)
  })

  test('Checkers: a take is a must and goes on, a man is crowned at the far side, and whoever can\'t move has lost', async () => {
    const out = await rules(`
      const board = pieces => { const b = Array(64).fill('.'); for (const [p, r, c] of pieces) b[r * 8 + c] = p; return b.join('') }
      const at = (r, c) => r * 8 + c
      const double = { board: board([['a', 5, 0], ['b', 4, 1], ['b', 2, 3], ['a', 7, 6], ['b', 0, 7]]), turn: 0, must: null, won: null }
      const one = checkers.play(double, at(5, 0), at(3, 2)), two = checkers.play(one, at(3, 2), at(1, 4))
      const crown = checkers.play({ board: board([['a', 1, 2], ['b', 5, 5]]), turn: 0, must: null, won: null }, at(1, 2), at(0, 1))
      const last = checkers.play({ board: board([['a', 3, 2], ['b', 2, 3]]), turn: 0, must: null, won: null }, at(3, 2), at(1, 4))
      return { opening: checkers.moves(checkers.start().board, 0).length, forced: checkers.moves(double.board, 0).map(m => [m.from, m.to, m.takes]), quiet: checkers.play(double, at(7, 6), at(6, 5)),
        one: [one.turn, one.must, one.board[at(4, 1)]], other: checkers.play(one, at(7, 6), at(6, 5)), two: [two.turn, two.must, two.board[at(2, 3)], two.board[at(1, 4)]],
        crown: crown.board[at(0, 1)], back: checkers.moves(crown.board, 0).length, backward: checkers.moves(board([['a', 3, 2]]), 0).length, last: last.won }`)
    assert.equal(out.opening, 7)
    assert.deepEqual(out.forced, [[40, 26, 33]]); assert.equal(out.quiet, null)
    assert.deepEqual(out.one, [0, 26, '.']); assert.equal(out.other, null)
    assert.deepEqual(out.two, [1, null, '.', 'a'])
    assert.equal(out.crown, 'A'); assert.equal(out.back, 2); assert.equal(out.backward, 2)
    assert.equal(out.last, 0)
  })

  test('Go: a stone with no breath is taken, a stone may not be put where it dies, ko is refused, and the count is by area', async () => {
    const out = await rules(`
      const play = (s, moves) => moves.reduce((s, m) => m === 'pass' ? go.pass(s) : go.play(s, m[0] * s.size + m[1]), s)
      const corner = play(go.start(5), [[0, 1], [0, 0], [1, 0]])
      // A ko: black takes one stone at (1,2); white may not take straight back at (1,1).
      const ko = play(go.start(5), [[0, 1], [0, 2], [1, 0], [1, 3], [2, 1], [2, 2], [4, 4], [1, 1], [1, 2]])
      const wall = play(go.start(5), [[0, 2], [0, 3], [1, 2], [1, 3], [2, 2], [2, 3], [3, 2], [3, 3], [4, 2], [4, 3]])
      return { taken: [corner.board[0], corner.taken], dies: go.play(corner, 0), ko: [ko.board[6], ko.taken[0], go.play(ko, 6)], later: !!go.play(play(ko, [[4, 0], [4, 1]]), 6),
        on: go.play(corner, 1), end: play(wall, ['pass']).over, over: play(wall, ['pass', 'pass']).over, edge: [go.beside(5, 0), go.beside(5, 1), go.beside(5, 24)] }`)
    assert.deepEqual(out.taken, ['.', [1, 0]]); assert.equal(out.dies, null); assert.equal(out.on, null)
    assert.deepEqual(out.ko, ['.', 1, null]); assert.equal(out.later, true)
    assert.equal(out.end, null); assert.deepEqual(out.over, { black: 15, white: 10 + 6.5 })
    assert.deepEqual(out.edge.map(l => l.sort((a, b) => a - b)), [[1, 5], [0, 2, 6], [19, 23]])
  })

  test('Sea battle: a fleet is five ships in straight lines, none on another; it\'s lost when every square of it is hit', async () => {
    const out = await rules(`
      const fleets = Array.from({ length: 50 }, () => sea.placed())
      const straight = ship => ship.every((c, k) => k === 0 || c - ship[k - 1] === 1 && Math.floor(c / 10) === Math.floor(ship[0] / 10)) || ship.every((c, k) => k === 0 || c - ship[k - 1] === 10)
      const fleet = fleets[0], all = fleet.flat()
      return { ok: fleets.every(f => f.map(s => s.length).join() === '5,4,3,3,2' && new Set(f.flat()).size === 17 && f.flat().every(c => c >= 0 && c < 100) && f.every(straight)),
        differ: new Set(fleets.map(f => f.flat().join())).size > 40, sunk: sea.sunk(fleet, fleet[4]).length, almost: sea.lost(fleet, all.slice(1)), lost: sea.lost(fleet, all), turns: [sea.turn([], []), sea.turn([3], []), sea.turn([3], [9])] }`)
    assert.deepEqual(out, { ok: true, differ: true, sunk: 1, almost: false, lost: true, turns: [0, 1, 0] })
  })

  test('Sudoku: a puzzle has one answer and no digit twice; Mines: the first square is safe and one with none near opens its surroundings', async () => {
    const out = await rules(`
      const puzzle = [...sudoku.puzzle(30)].map(Number), full = sudoku.full(), twice = [...full]; twice[1] = twice[0]
      const s = mines.open(mines.start(9, 9, 10), 40), safe = [...Array(81).keys()].filter(i => !s.mines.includes(i))
      const cleared = safe.reduce((now, i) => mines.open(now, i) ?? now, s), flagged = mines.flag(s, s.mines[0])
      return { answers: sudoku.answers([...puzzle]), givens: puzzle.filter(Boolean).length, clean: sudoku.wrong(puzzle).size + sudoku.wrong(full).size, complete: !full.includes(0), twice: [...sudoku.wrong(twice)].slice(0, 2),
        open: sudoku.answers(Array(81).fill(0)),
        laid: s.mines.length, away: [40, ...mines.beside(s, 40)].some(i => s.mines.includes(i)), opened: [...s.open].filter(o => o === '1').length > 9, numbered: [...s.open].every((o, i) => o === '0' || !s.mines.includes(i)),
        won: cleared.over, lost: mines.open(s, s.mines[0]).over, kept: mines.open(flagged, s.mines[0]), again: mines.open(s, 40) }`)
    assert.equal(out.answers, 1); assert.ok(out.givens >= 17 && out.givens <= 40, `${out.givens} given`); assert.equal(out.clean, 0); assert.equal(out.complete, true)
    assert.deepEqual(out.twice, [0, 1]); assert.equal(out.open, 2)
    assert.deepEqual([out.laid, out.away, out.opened, out.numbered, out.won, out.lost, out.kept, out.again], [10, false, true, true, 'won', 'lost', null, null])
  })

  test('Solitaire: the deal is Klondike\'s, a card goes up to its suit or onto the next higher of the other colour, and the stock turns over', async () => {
    const out = await rules(`
      const dealt = klondike.start(), up = (...cards) => cards.map(card => ({ card, up: true }))
      const s = { piles: [[{ card: '9C', up: false }, ...up('AS')], up('8S', '7H'), up('8D'), [], up('KH', 'QS'), [], []], stock: ['2S', '5D'], waste: ['KC'], found: [[], [], [], []] }
      const ace = klondike.move(s, { pile: 0, at: 1 }), run = klondike.move(s, { pile: 1, at: 1 }), king = klondike.move(s, { waste: true })
      const drawn = klondike.draw(s), turned = klondike.draw(klondike.draw(drawn)), two = klondike.move(klondike.draw({ ...ace, stock: ['2S'] }), { waste: true })
      return { dealt: [dealt.piles.map(p => p.length), dealt.stock.length, dealt.piles.every(p => p.every((c, i) => c.up === (i === p.length - 1))), new Set([...dealt.stock, ...dealt.piles.flat().map(c => c.card)]).size],
        ace: [ace.found[0], ace.piles[0]], stuck: klondike.move(s, { pile: 1, at: 0 }), run: run, king: [king.piles[3], king.waste], facedown: klondike.move(s, { pile: 0, at: 0 }),
        drawn: [drawn.stock, drawn.waste], turned: [turned.stock, turned.waste], two: two.found[0], won: [klondike.won(s), klondike.won({ found: [1, 2, 3, 4].map(() => Array(13).fill('x')) })] }`)
    assert.deepEqual(out.dealt, [[1, 2, 3, 4, 5, 6, 7], 24, true, 52])
    assert.deepEqual(out.ace, [['AS'], [{ card: '9C', up: true }]])
    assert.equal(out.run, null, 'a red seven has no black eight free but its own')
    assert.equal(out.stuck, null); assert.equal(out.facedown, null)
    assert.deepEqual(out.king, [[{ card: 'KC', up: true }], []])
    assert.deepEqual(out.drawn, [['2S'], ['KC', '5D']]); assert.deepEqual(out.turned, [['2S', '5D', 'KC'], []])        // (turned over: the first that was drawn is drawn first again)
    assert.deepEqual(out.two, ['AS', '2S']); assert.deepEqual(out.won, [false, true])
  })

  test('played in their windows: a seat taken and a disc dropped is on the other device, and it\'s then the other side\'s move; mines opened; a sudoku square filled', async () => {
    await tool('Four in a row')
    await page.click('.noodleos-window .noodleos-seat.is-free')
    await page.until('document.querySelector(".noodleos-window .game-says")?.dataset.says === "Your move (Red)."', 'the seat to be mine')
    await page.click('.noodleos-window [data-at="3"]')
    await other.until('document.querySelector(".noodleos-window [data-at=\\"38\\"]")?.dataset.disc === "0"', 'the disc on the other device')
    assert.equal(await says(page), "Yellow's move.")
    await page.click('.noodleos-window [data-at="3"]')        // (not mine to move: nothing falls)
    await sleep(300)
    assert.equal(await page.evaluate('document.querySelectorAll(".noodleos-window [data-disc=\\"0\\"], .noodleos-window [data-disc=\\"1\\"]").length'), 1)
    await closeAll()

    await tool('Mines')
    await page.click('.noodleos-window [data-at="40"]')
    await page.until('document.querySelector(".noodleos-window [data-at=\\"40\\"]")?.dataset.open === "true"', 'the square to open')
    assert.ok(await page.evaluate('document.querySelectorAll(".noodleos-window [data-open=true]").length') >= 9)
    await other.until('document.querySelectorAll(".noodleos-window [data-open=true]").length >= 9', 'the same squares open on the other device')
    await closeAll()

    await tool('Sudoku')
    const empty = await page.evaluate('Number(document.querySelector(".noodleos-window [data-given=false]").dataset.at)')
    await page.click(`.noodleos-window [data-at="${empty}"]`)
    await page.click('.noodleos-window [data-digit-key="7"]')
    await other.until(`document.querySelector(".noodleos-window [data-at=\\"${empty}\\"]")?.dataset.digit === "7"`, 'the digit on the other device')
    await closeAll()

    await tool('Solitaire')
    const before = await page.evaluate('Number(document.querySelector(".noodleos-window [data-stock]").dataset.stock)')
    await page.click('.noodleos-window [data-stock]')
    await page.until(`document.querySelector(".noodleos-window [data-stock]")?.dataset.stock === "${before - 1}" && !!document.querySelector(".noodleos-window [data-waste]")`, 'a card turned from the stock')
    for (const title of ['Checkers', 'Go', 'Sea battle']) { await closeAll(); await tool(title); assert.ok((await says(page)).length > 0, `${title} says where it stands`) }
  })
})
