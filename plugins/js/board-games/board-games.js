// Board games: seven old games, each a window a room shares.
//
//   For two, each in a seat (those not seated watch):
//     Four in a row   drop discs; four in a line wins
//     Checkers        English draughts: taking is a must, and goes on while it can
//     Go              9, 13 or 19 lines; stones without a breath are taken, ko is refused,
//                     two passes end it and it's counted by area (white has 6.5 more)
//     Sea battle      five ships each, hidden; a shot each in turn
//   For one, or for a room solving the same one:
//     Sudoku          one answer only, three sizes of hard
//     Mines           the first square opened is never one
//     Solitaire       Klondike, a card at a time: click a card and it goes where it can
//
// A game is its window's state: the same for everyone, whoever moves. So in
// Sea battle a fleet is hidden by what's drawn, not by where it's kept.
(() => {
  const { T, h, open } = window.noodleos.toolkit;
  const pick = (list, random = Math.random) => list[Math.floor(random() * list.length)];
  const shuffled = (list, random = Math.random) => { const out = [...list]; for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; } return out; };
  const put = (text, at, c) => text.slice(0, at) + c + text.slice(at + 1);

  // -- The rules, each a game's positions and what a move makes of one --------------------------------------------------

  const four = {
    start: () => ({ cells: '.'.repeat(42), turn: 0, won: null }),          // (seven across, six down, from the top left)
    /** Four of one's in a line, as where they are; null if there's none. */
    line(cells) {
      for (let r = 0; r < 6; r++) for (let c = 0; c < 7; c++) for (const [dr, dc] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
        const who = cells[r * 7 + c], at = [0, 1, 2, 3].map(k => [r + dr * k, c + dc * k]);
        if (who !== '.' && at.every(([rr, cc]) => rr < 6 && cc >= 0 && cc < 7 && cells[rr * 7 + cc] === who)) return at.map(([rr, cc]) => rr * 7 + cc);
      }
      return null;
    },
    /** A disc dropped down a column. `won`: { who (-1: nobody, it's full), line }. */
    drop(s, col) {
      if (s.won) return null;
      for (let row = 5; row >= 0; row--) if (s.cells[row * 7 + col] === '.') {
        const cells = put(s.cells, row * 7 + col, String(s.turn)), line = four.line(cells);
        return { cells, turn: 1 - s.turn, won: line ? { who: s.turn, line } : cells.includes('.') ? null : { who: -1, line: [] } };
      }
      return null;
    },
  };

  const checkers = {
    // 'a' and 'b' are men, 'A' and 'B' kings; a's start at the bottom and go up, and move first.
    start: () => ({ board: Array.from({ length: 64 }, (_, i) => (i >> 3) + (i & 7) & 1 ? (i >> 3) < 3 ? 'b' : (i >> 3) > 4 ? 'a' : '.' : '.').join(''), turn: 0, must: null, won: null }),
    /** What may be played: [{ from, to, takes }]. A take, where there is one, is all that may be; `must` is a piece in the middle of taking. */
    moves(board, turn, must = null) {
      const mine = turn ? 'bB' : 'aA', theirs = turn ? 'aA' : 'bB', out = [];
      for (let i = 0; i < 64; i++) {
        const p = board[i];
        if (!mine.includes(p) || (must !== null && must !== i)) continue;
        for (const dr of p === p.toUpperCase() ? [-1, 1] : [turn ? 1 : -1]) for (const dc of [-1, 1]) {
          const r = (i >> 3) + dr, c = (i & 7) + dc, r2 = r + dr, c2 = c + dc;
          if (r < 0 || r > 7 || c < 0 || c > 7) continue;
          if (board[r * 8 + c] === '.') out.push({ from: i, to: r * 8 + c });
          else if (theirs.includes(board[r * 8 + c]) && r2 >= 0 && r2 <= 7 && c2 >= 0 && c2 <= 7 && board[r2 * 8 + c2] === '.') out.push({ from: i, to: r2 * 8 + c2, takes: r * 8 + c });
        }
      }
      const takes = out.filter(m => m.takes !== undefined);
      return takes.length ? takes : must !== null ? [] : out;
    },
    play(s, from, to) {
      const move = s.won === null && checkers.moves(s.board, s.turn, s.must).find(m => m.from === from && m.to === to);
      if (!move) return null;
      const crowned = s.board[from] === s.board[from].toLowerCase() && (to >> 3) === (s.turn ? 7 : 0);
      let board = put(put(s.board, from, '.'), to, crowned ? s.board[from].toUpperCase() : s.board[from]);
      if (move.takes !== undefined) board = put(board, move.takes, '.');
      // (Whoever took goes on taking with that piece while it can; a man just crowned stops there.)
      if (move.takes !== undefined && !crowned && checkers.moves(board, s.turn, to).length) return { board, turn: s.turn, must: to, won: null };
      return { board, turn: 1 - s.turn, must: null, won: checkers.moves(board, 1 - s.turn).length ? null : s.turn };
    },
  };

  const go = {
    // 'X' is black, who begins; 'O' white.
    start: (size = 9) => ({ size, board: '.'.repeat(size * size), turn: 0, before: null, passes: 0, taken: [0, 0], last: null, over: null }),
    beside: (size, at) => [...(at >= size ? [at - size] : []), ...(at < size * (size - 1) ? [at + size] : []), ...(at % size ? [at - 1] : []), ...(at % size < size - 1 ? [at + 1] : [])],
    /** The stones joined to the one at `at`, and whether they have a breath (an empty point beside any of them). */
    group(board, size, at) {
      const stones = new Set([at]), todo = [at];
      let breath = false;
      while (todo.length) for (const n of go.beside(size, todo.pop())) {
        if (board[n] === '.') breath = true;
        else if (board[n] === board[at] && !stones.has(n)) { stones.add(n); todo.push(n); }
      }
      return { stones: [...stones], breath };
    },
    /** A stone put down; null where it may not be (taken, its own death, or ko: the board as it just was). */
    play(s, at) {
      if (s.over || s.board[at] !== '.') return null;
      const me = 'XO'[s.turn], them = 'XO'[1 - s.turn], board = [...s.board];
      let took = 0;
      board[at] = me;
      for (const n of go.beside(s.size, at)) if (board[n] === them) { const g = go.group(board, s.size, n); if (!g.breath) { for (const stone of g.stones) board[stone] = '.'; took += g.stones.length; } }
      if (!go.group(board, s.size, at).breath || board.join('') === s.before) return null;
      const taken = [...s.taken]; taken[s.turn] += took;
      return { size: s.size, board: board.join(''), turn: 1 - s.turn, before: s.board, passes: 0, taken, last: at, over: null };
    },
    pass: s => s.over ? null : { ...s, turn: 1 - s.turn, before: null, passes: s.passes + 1, last: null, over: s.passes ? go.score(s.board, s.size) : null },
    /** By area: a side's stones, and the empty points only its stones are around. White has 6.5 besides. */
    score(board, size) {
      const points = { X: 0, O: 0 }, seen = new Set();
      for (let i = 0; i < board.length; i++) {
        if (board[i] !== '.') { points[board[i]]++; continue; }
        if (seen.has(i)) continue;
        const region = [i], around = new Set(), todo = [i];
        seen.add(i);
        while (todo.length) for (const n of go.beside(size, todo.pop())) { if (board[n] !== '.') around.add(board[n]); else if (!seen.has(n)) { seen.add(n); region.push(n); todo.push(n); } }
        if (around.size === 1) points[[...around][0]] += region.length;
      }
      return { black: points.X, white: points.O + 6.5 };
    },
  };

  const sea = {
    SHIPS: [5, 4, 3, 3, 2],
    /** A fleet put down at random on the ten by ten: each ship the squares it's on, none on another's. */
    placed(random = Math.random) {
      const ships = [], taken = new Set();
      for (const length of sea.SHIPS) for (;;) {
        const across = random() < 0.5, r = Math.floor(random() * (across ? 10 : 11 - length)), c = Math.floor(random() * (across ? 11 - length : 10));
        const cells = Array.from({ length }, (_, k) => across ? r * 10 + c + k : (r + k) * 10 + c);
        if (cells.some(cell => taken.has(cell))) continue;
        cells.forEach(cell => taken.add(cell)); ships.push(cells);
        break;
      }
      return ships;
    },
    sunk: (ships, shots) => ships.filter(ship => ship.every(cell => shots.includes(cell))),
    lost: (ships, shots) => sea.sunk(ships, shots).length === ships.length,
    /** Whose shot it is: the first seat's whenever both have had as many. */
    turn: (first, second) => first.length === second.length ? 0 : 1,
  };

  const sudoku = {
    /** A full grid, right: one made by rule, its rows, columns and digits then mixed in the ways that keep it right. */
    full(random = Math.random) {
      const lines = () => shuffled([0, 1, 2], random).flatMap(band => shuffled([0, 1, 2], random).map(k => band * 3 + k));
      const rows = lines(), cols = lines(), digits = shuffled([1, 2, 3, 4, 5, 6, 7, 8, 9], random);
      return rows.flatMap(r => cols.map(c => digits[(3 * (r % 3) + Math.floor(r / 3) + c) % 9]));
    },
    /** The digits a square could still be, going by its row, column and box. */
    could(cells, at) {
      const r = Math.floor(at / 9), c = at % 9, used = new Set();
      for (let k = 0; k < 9; k++) { used.add(cells[r * 9 + k]); used.add(cells[k * 9 + c]); used.add(cells[(r - r % 3 + Math.floor(k / 3)) * 9 + c - c % 3 + k % 3]); }
      return [1, 2, 3, 4, 5, 6, 7, 8, 9].filter(d => !used.has(d));
    },
    /** How many ways a grid (0: empty) can be finished, counted as far as `most`. */
    answers(cells, most = 2) {
      let best = -1, choices = null;
      for (let i = 0; i < 81; i++) if (!cells[i]) { const can = sudoku.could(cells, i); if (!choices || can.length < choices.length) { best = i; choices = can; if (!can.length) return 0; } }
      if (best < 0) return 1;
      let found = 0;
      for (const d of choices) { cells[best] = d; found += sudoku.answers(cells, most - found); if (found >= most) break; }
      cells[best] = 0;
      return found;
    },
    /** A puzzle with one answer: squares taken out of a full grid while it stays so, down to `givens` of them where that can be. */
    puzzle(givens = 34, random = Math.random) {
      const cells = sudoku.full(random);
      let left = 81;
      for (const at of shuffled([...Array(81).keys()], random)) {
        if (left <= givens) break;
        const was = cells[at];
        cells[at] = 0;
        if (sudoku.answers(cells) === 1) left--; else cells[at] = was;
      }
      return cells.join('');
    },
    /** The squares that can't be right: a digit twice in a row, column or box. */
    wrong(cells) {
      const bad = new Set();
      for (let a = 0; a < 81; a++) for (let b = a + 1; b < 81; b++) {
        if (!cells[a] || cells[a] !== cells[b]) continue;
        const [ra, ca, rb, cb] = [Math.floor(a / 9), a % 9, Math.floor(b / 9), b % 9];
        if (ra === rb || ca === cb || (Math.floor(ra / 3) === Math.floor(rb / 3) && Math.floor(ca / 3) === Math.floor(cb / 3))) { bad.add(a); bad.add(b); }
      }
      return bad;
    },
  };

  const mines = {
    start: (w = 9, hgt = 9, count = 10) => ({ w, h: hgt, count, mines: null, open: '0'.repeat(w * hgt), flags: '0'.repeat(w * hgt), over: null, hit: null }),
    beside(s, at) {
      const out = [], r = Math.floor(at / s.w), c = at % s.w;
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) if ((dr || dc) && r + dr >= 0 && r + dr < s.h && c + dc >= 0 && c + dc < s.w) out.push((r + dr) * s.w + c + dc);
      return out;
    },
    near: (s, at) => mines.beside(s, at).filter(n => s.mines.includes(n)).length,
    /** A square opened. The mines are laid at the first, away from it and the squares around it. One with none near opens those around it. */
    open(s, at, random = Math.random) {
      if (s.over || s.open[at] === '1' || s.flags[at] === '1') return null;
      const laid = s.mines ?? shuffled([...Array(s.w * s.h).keys()].filter(i => i !== at && !mines.beside(s, at).includes(i)), random).slice(0, s.count), now = { ...s, mines: laid };
      if (laid.includes(at)) return { ...now, over: 'lost', hit: at };
      const opened = [...s.open], todo = [at];
      while (todo.length) { const i = todo.pop(); if (opened[i] === '1' || s.flags[i] === '1') continue; opened[i] = '1'; if (!mines.near(now, i)) todo.push(...mines.beside(s, i)); }
      return { ...now, open: opened.join(''), over: opened.filter(o => o === '1').length === s.w * s.h - s.count ? 'won' : null };
    },
    flag: (s, at) => s.over || s.open[at] === '1' ? null : { ...s, flags: put(s.flags, at, s.flags[at] === '1' ? '0' : '1') },
  };

  const klondike = {
    value: card => 'A23456789TJQK'.indexOf(card[0]) + 1,
    red: card => card[1] === 'H' || card[1] === 'D',
    /** Seven piles, the first of one card and the last of seven, the top of each face up; the rest is the stock. */
    start(random = Math.random) {
      const deck = shuffled(['S', 'H', 'D', 'C'].flatMap(suit => [...'A23456789TJQK'].map(rank => rank + suit)), random);
      return { piles: Array.from({ length: 7 }, (_, n) => deck.splice(0, n + 1).map((card, i) => ({ card, up: i === n }))), stock: deck, waste: [], found: [[], [], [], []] };
    },
    onFound: (s, card) => klondike.value(card) === s.found['SHDC'.indexOf(card[1])].length + 1,
    onPile: (pile, card) => pile.length ? pile[pile.length - 1].up && klondike.red(pile[pile.length - 1].card) !== klondike.red(card) && klondike.value(pile[pile.length - 1].card) === klondike.value(card) + 1 : klondike.value(card) === 13,
    /** A card turned from the stock onto the waste; with the stock empty, the waste turned back over. */
    draw(s) {
      if (!s.stock.length && !s.waste.length) return null;
      return s.stock.length ? { ...s, stock: s.stock.slice(0, -1), waste: [...s.waste, s.stock[s.stock.length - 1]] } : { ...s, stock: [...s.waste].reverse(), waste: [] };
    },
    /**
     * What's clicked goes where it can: `from` is { waste }, { found: which } or { pile, at } (that card and those on
     * it). Up to its suit's pile if it's the next there, else onto the first pile that takes it. Null if nowhere.
     */
    move(s, from) {
      const next = JSON.parse(JSON.stringify(s));
      const source = from.waste ? next.waste : from.found !== undefined ? next.found[from.found] : next.piles[from.pile];
      const at = from.pile !== undefined ? from.at : source.length - 1, moving = source.slice(at).map(c => c.card ?? c);
      if (!moving.length || (from.pile !== undefined && !source[at].up)) return null;
      const to = moving.length === 1 && from.found === undefined && klondike.onFound(next, moving[0]) ? next.found['SHDC'.indexOf(moving[0][1])]
        : next.piles.filter((pile, n) => n !== from.pile && klondike.onPile(pile, moving[0])).sort((a, b) => !!b.length - !!a.length)[0];
      if (!to) return null;
      source.splice(at);
      to.push(...moving.map(card => next.found.includes(to) ? card : { card, up: true }));
      if (from.pile !== undefined && source.length) source[source.length - 1].up = true;
      return next;
    },
    won: s => s.found.every(pile => pile.length === 13),
  };
  window.noodleosBoardGames = { four, checkers, go, sea, sudoku, mines, klondike };

  // -- A game's window ---------------------------------------------------------------------------------------------------

  /**
   * A game: `start()` its first position, kept as the window's state; `view(s, g, board, bar)` draws a position into
   * `board` (and what it needs besides into `bar`) and gives what to say of it. `g` is what a view plays with:
   * `set(next)`, `plays(side)` whether that side is mine to move, `seat()` (mine, or -1), `fresh(…)` a new game, `kept` the other values named by `keys`, `local`
   * what's this device's alone (a piece picked up), and `draw()` after changing either.
   */
  function game({ name, icon, description, size, seats: labels, keys = {}, start, view }) {
    window.noodleos.registerPlugin({
      name, icon, description,
      desktop: { group: 'Games' },
      node: {
        output: { produces: 'text' },
        run(_inputs, output, ui) {
          const { win, body } = open(ui, T(name), ...size);
          const state = win.state('game', null), seats = labels ? win.seats({ count: labels.length, labels: labels.map(l => T(l)) }) : null;
          const board = h('div', { class: 'tl-grow game-board', style: 'display:grid; place-items:center; min-height:0; overflow:auto' }), bar = h('div', { class: 'tl-row', style: 'gap:6px' });
          const says = h('span', { class: 'tl-grow game-says' });
          // (Without logins there's nobody to seat: whoever is at the device plays the side whose turn it is, or the one they pick.)
          const seated = !!seats && !!ui.me();
          const g = { ui, seated, set: next => { if (next) { state.set(next); draw(); } }, seat: () => seated ? seats.mine() : g.local.side ?? 0, plays: side => seated ? seats.mine() === side : true, fresh: (...how) => g.set(start(...how)), draw: () => draw(), kept: {}, local: {} };
          for (const [key, initial] of Object.entries(keys)) { g.kept[key] = win.state(key, initial); g.kept[key].subscribe(() => draw()); }
          let told = '';
          function draw() {
            const s = state.get();
            if (!s) return;
            bar.replaceChildren();
            const now = view(s, g, board, bar);
            says.textContent = now; says.dataset.says = now;
            if (now !== told) { told = now; output.emit({ kind: 'text', value: `${name}: ${now}` }); }
          }
          state.subscribe(draw); seats?.subscribe(draw);
          body.append(board, h('div', { class: 'tl-row' }, says, bar));
          win.show();
          if (!state.get()) state.set(start());
          draw();
        },
      },
    });
  }
  const button = (words, go, accent) => h('button', { class: 'btn btn-sm' + (accent ? ' btn-accent' : ''), onclick: go }, words);
  /** "New game", asked first while one is going. */
  const again = (g, going, ...how) => button(T('New game'), () => { if (!going || confirm(T('Start over? This game is lost.'))) g.fresh(...how); });
  const whose = (g, turn, names) => g.plays(turn) ? T('Your move ({side}).', { side: T(names[turn]) }) : T("{side}'s move.", { side: T(names[turn]) });
  const grid = (across, square, gap = 0) => h('div', { style: `display:grid; grid-template-columns:repeat(${across}, ${square}px); gap:${gap}px; user-select:none` });
  const DISC = ['#d1344b', '#f2c94c'];

  game({
    name: 'Four in a row', icon: 'bx-grid-alt', size: [400, 430], seats: ['Red', 'Yellow'], start: four.start,
    description: T('Two take turns dropping discs down seven columns. Four of your own in a line, any way, wins.'),
    view(s, g, board, bar) {
      const frame = grid(7, 44, 4);
      frame.style.cssText += 'padding:8px; border-radius:12px; background:#2456a6';
      [...s.cells].forEach((cell, at) => frame.append(h('div', { 'data-at': at, 'data-disc': cell, style: `width:44px; height:44px; border-radius:50%; cursor:pointer; background:${cell === '.' ? 'var(--background1)' : DISC[cell]}; ${s.won?.line.includes(at) ? 'outline:3px solid #fff' : ''}`,
        onclick: () => { if (g.plays(s.turn)) g.set(four.drop(s, at % 7)); } })));
      board.replaceChildren(frame);
      bar.append(again(g, !s.won && s.cells !== four.start().cells));
      return s.won ? s.won.who < 0 ? T('Full: nobody wins.') : T('{side} wins.', { side: T(['Red', 'Yellow'][s.won.who]) }) : whose(g, s.turn, ['Red', 'Yellow']);
    },
  });

  game({
    name: 'Checkers', icon: 'bx-radio-circle-marked', size: [440, 480], seats: ['Red', 'White'], start: checkers.start,
    description: T('English draughts for two. Men go forward a square at a slant and are crowned at the far side; a piece that can take must, and goes on taking while it can.'),
    view(s, g, board, bar) {
      const may = s.won === null && g.plays(s.turn) ? checkers.moves(s.board, s.turn, s.must) : [], held = may.some(m => m.from === g.local.held) ? g.local.held : s.must;
      const frame = grid(8, 46);
      [...s.board].forEach((p, at) => {
        const dark = (at >> 3) + (at & 7) & 1, to = may.find(m => m.from === held && m.to === at);
        frame.append(h('div', { 'data-at': at, 'data-piece': p, 'data-to': String(!!to), style: `width:46px; height:46px; display:grid; place-items:center; background:${dark ? '#6b4a34' : '#e8d3b0'}; ${to ? 'box-shadow:inset 0 0 0 4px #7bd88f; cursor:pointer' : ''}`,
          onclick: () => { if (to) { g.local.held = null; g.set(checkers.play(s, held, at)); } else if (may.some(m => m.from === at)) { g.local.held = at; g.draw(); } } },
          p === '.' ? '' : h('div', { style: `width:34px; height:34px; border-radius:50%; display:grid; place-items:center; font-size:18px; color:#0008; cursor:pointer; background:${'aA'.includes(p) ? '#d1344b' : '#f4f0e6'}; box-shadow:0 2px 0 #0006${held === at ? ', 0 0 0 3px #7bd88f' : ''}` }, p === p.toUpperCase() ? '♛' : '')));
      });
      board.replaceChildren(frame);
      bar.append(again(g, s.won === null && s.board !== checkers.start().board));
      return s.won !== null ? T('{side} wins.', { side: T(['Red', 'White'][s.won]) }) : whose(g, s.turn, ['Red', 'White']) + (may.some(m => m.takes !== undefined) ? ' ' + T('You must take.') : '');
    },
  });

  game({
    name: 'Go', icon: 'bx-circle', size: [520, 580], seats: ['Black', 'White'], start: go.start,
    description: T('Go for two, on 9, 13 or 19 lines. Stones left without a breath are taken; two passes end the game, counted by area. Take dead stones off before passing.'),
    view(s, g, board, bar) {
      const cell = Math.floor(Math.min(460, 46 * 9) / s.size), across = cell * s.size, NS = 'http://www.w3.org/2000/svg';
      const el = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };
      const svg = el('svg', { width: across, height: across, viewBox: `0 0 ${across} ${across}`, style: 'background:#dcb35c; border-radius:6px' }), mid = i => i * cell + cell / 2;
      for (let i = 0; i < s.size; i++) svg.append(el('line', { x1: mid(0), x2: mid(s.size - 1), y1: mid(i), y2: mid(i), stroke: '#3b2a12' }), el('line', { y1: mid(0), y2: mid(s.size - 1), x1: mid(i), x2: mid(i), stroke: '#3b2a12' }));
      [...s.board].forEach((p, at) => {
        const x = mid(at % s.size), y = mid(Math.floor(at / s.size));
        if (p !== '.') svg.append(el('circle', { cx: x, cy: y, r: cell * 0.46, fill: p === 'X' ? '#1b1b1f' : '#f7f5ef', stroke: '#0006' }));
        if (s.last === at) svg.append(el('circle', { cx: x, cy: y, r: cell * 0.16, fill: p === 'X' ? '#f7f5ef' : '#1b1b1f' }));
        const spot = el('rect', { x: x - cell / 2, y: y - cell / 2, width: cell, height: cell, fill: 'transparent', 'data-at': at, 'data-stone': p });
        spot.addEventListener('click', () => { if (g.plays(s.turn)) g.set(go.play(s, at)); });
        svg.append(spot);
      });
      board.replaceChildren(svg);
      const sizes = h('select', { 'aria-label': T('Size of a new board') }, ...[9, 13, 19].map(n => h('option', { value: n, selected: n === s.size }, `${n} × ${n}`)));
      bar.append(button(T('Pass'), () => { if (g.plays(s.turn)) g.set(go.pass(s)); }), sizes, button(T('New game'), () => { if (s.over || s.board === go.start(s.size).board || confirm(T('Start over? This game is lost.'))) g.fresh(Number(sizes.value)); }));
      if (s.over) return T('Black {b}, White {w}: {side} wins.', { b: s.over.black, w: s.over.white, side: T(s.over.black > s.over.white ? 'Black' : 'White') });
      return whose(g, s.turn, ['Black', 'White']) + ' ' + T('Taken: {b} by Black, {w} by White.', { b: s.taken[0], w: s.taken[1] }) + (s.passes ? ' ' + T('The other passed.') : '');
    },
  });

  game({
    name: 'Sea battle', icon: 'bx-anchor', size: [620, 420], seats: ['First', 'Second'], start: () => ({ game: 1 }),
    keys: { 'fleet:0': null, 'fleet:1': null, 'shots:0': null, 'shots:1': null },
    description: T('Two fleets of five ships, each hidden from the other side. A shot each in turn; whoever sinks all five first wins.'),
    view(s, g, board, bar) {
      // (Each side's fleet and shots are values of their own, so both can place at once. They're this game's while they say so.)
      const of = key => { const v = g.kept[key].get(); return v?.game === s.game ? v.is : null; };
      const fleets = [of('fleet:0'), of('fleet:1')], shots = [of('shots:0') ?? [], of('shots:1') ?? []], me = g.seat();
      const ready = fleets[0] && fleets[1], turn = sea.turn(shots[0], shots[1]);
      const won = !ready ? -1 : sea.lost(fleets[1], shots[0]) ? 0 : sea.lost(fleets[0], shots[1]) ? 1 : -1;
      const waters = (side, title) => {
        // `side`'s sea: its ships where I may see them (mine, or all once it's over), and the shots fired at it.
        const ships = fleets[side] ?? [], at = shots[1 - side], seen = side === me || won >= 0, sunk = sea.sunk(ships, at).flat();
        const frame = grid(10, 26, 2);
        for (let i = 0; i < 100; i++) {
          const ship = ships.some(cells => cells.includes(i)), shot = at.includes(i);
          frame.append(h('div', { 'data-sea': side, 'data-at': i, 'data-shot': shot ? ship ? 'hit' : 'miss' : '', 'data-ship': String(ship && seen),
            style: `width:26px; height:26px; border-radius:4px; display:grid; place-items:center; font-size:14px; background:${sunk.includes(i) ? '#7a1f2b' : shot && ship ? '#d1344b' : ship && seen ? '#5c6b7a' : '#9cc9e8'}; ${side !== me && me >= 0 && ready && won < 0 && turn === me && !shot ? 'cursor:crosshair' : ''}`,
            onclick: () => { if (side !== me && me >= 0 && ready && won < 0 && turn === me && !shot) { g.kept['shots:' + me].set({ game: s.game, is: [...shots[me], i] }); g.draw(); } } }, shot && !ship ? '·' : ''));
        }
        return h('div', { style: 'display:flex; flex-direction:column; gap:6px; align-items:center' }, h('strong', {}, title), frame);
      };
      board.replaceChildren(h('div', { style: 'display:flex; gap:24px' },
        waters(me === 1 ? 1 : 0, me === 0 ? T('Your sea') : me === 1 ? T('Your sea') : T("First's sea")), waters(me === 1 ? 0 : 1, me >= 0 ? T('Their sea') : T("Second's sea"))));
      // (Ships are put down at random, as often as wanted until a shot is fired.)
      if (me >= 0 && !shots[0].length) bar.append(button(fleets[me] ? T('Place them again') : T('Place my ships'), () => { g.kept['fleet:' + me].set({ game: s.game, is: sea.placed() }); g.draw(); }, !fleets[me]));
      if (!g.seated) bar.append(button(T('Other side'), () => { g.local.side = 1 - me; g.draw(); }));
      bar.append(button(T('New game'), () => { if (won >= 0 || !shots[0].length || confirm(T('Start over? This game is lost.'))) g.set({ game: s.game + 1 }); }));
      if (won >= 0) return T('{side} wins: every ship of the other is sunk.', { side: T(['First', 'Second'][won]) });
      if (!ready) return me >= 0 && !fleets[me] ? T('Place your ships.') : T('Waiting for both fleets.');
      return me === turn ? T('Your shot.') : T("{side}'s shot.", { side: T(['First', 'Second'][turn]) });
    },
  });

  const HARD = { easy: 40, medium: 34, hard: 28 };
  game({
    name: 'Sudoku', icon: 'bx-table', size: [430, 560], start: (level = 'medium') => ({ givens: sudoku.puzzle(HARD[level]), level, id: Math.random().toString(36).slice(2, 8) }),
    // (A square is a value of its own: two people filling two squares both keep theirs.)
    keys: Object.fromEntries(Array.from({ length: 81 }, (_, i) => ['c:' + i, null])),
    description: T('Fill the grid so every row, column and box has 1 to 9 once. Each puzzle has one answer; a room can solve one together.'),
    view(s, g, board, bar) {
      const cells = [...s.givens].map((d, i) => Number(d) || (v => v?.of === s.id ? v.v : 0)(g.kept['c:' + i].get())), bad = sudoku.wrong(cells), done = !cells.includes(0) && !bad.size;
      const enter = d => { const at = g.local.at; if (at !== undefined && s.givens[at] === '0' && !done) { g.kept['c:' + at].set({ of: s.id, v: d }); g.draw(); } };
      const frame = grid(9, 40);
      frame.tabIndex = 0; frame.style.outline = 'none';
      frame.addEventListener('keydown', e => { if (/^[1-9]$/.test(e.key)) enter(Number(e.key)); else if (['Backspace', 'Delete', '0'].includes(e.key)) enter(0); });
      cells.forEach((d, at) => frame.append(h('div', { 'data-at': at, 'data-given': String(s.givens[at] !== '0'), 'data-digit': d,
        style: `width:40px; height:40px; display:grid; place-items:center; font-size:20px; cursor:pointer; box-sizing:border-box; border:1px solid var(--border); ${at % 9 % 3 === 0 ? 'border-left:2px solid #8d8d8d;' : ''}${Math.floor(at / 9) % 3 === 0 ? 'border-top:2px solid #8d8d8d;' : ''}${at % 9 === 8 ? 'border-right:2px solid #8d8d8d;' : ''}${at >= 72 ? 'border-bottom:2px solid #8d8d8d;' : ''}`
          + `font-weight:${s.givens[at] !== '0' ? 700 : 400}; color:${bad.has(at) ? '#d93025' : s.givens[at] !== '0' ? 'inherit' : 'var(--primary)'}; background:${g.local.at === at ? 'var(--background3)' : 'transparent'}`,
        onclick: () => { g.local.at = at; g.draw(); } }, d ? String(d) : '')));
      const pad = h('div', { class: 'tl-row', style: 'gap:4px; justify-content:center' }, ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(d => h('button', { class: 'btn btn-sm', 'data-digit-key': d, onclick: () => enter(d) }, String(d))), h('button', { class: 'btn btn-sm', 'aria-label': T('Rub out'), onclick: () => enter(0) }, h('i', { class: 'bx bx-eraser' })));
      board.replaceChildren(h('div', { style: 'display:flex; flex-direction:column; gap:10px; align-items:center' }, frame, pad));
      if (g.local.at !== undefined) frame.focus({ preventScroll: true });
      const level = h('select', { 'aria-label': T('How hard') }, ...Object.keys(HARD).map(k => h('option', { value: k, selected: k === s.level }, T(k[0].toUpperCase() + k.slice(1)))));
      bar.append(level, button(T('New puzzle'), () => { if (done || !cells.some((d, i) => d && s.givens[i] === '0') || confirm(T('Start over? This game is lost.'))) { g.local.at = undefined; g.fresh(level.value); } }));
      return done ? T('Solved.') : bad.size ? T('Something is there twice.') : T('{n} to go.', { n: cells.filter(d => !d).length });
    },
  });

  const SIZES = { small: [9, 9, 10], medium: [16, 16, 40], large: [30, 16, 99] }, NEAR = ['', '#1565c0', '#2e7d32', '#c62828', '#4527a0', '#6d4c41', '#00838f', '#212121', '#757575'];
  game({
    name: 'Mines', icon: 'bx-bomb', size: [420, 470], start: (size = 'small') => ({ ...mines.start(...SIZES[size]), size }),
    description: T('Open every square that has no mine. A number says how many mines are around it; right-click marks one. The first square opened is always safe.'),
    view(s, g, board, bar) {
      const frame = grid(s.w, 26, 1);
      for (let at = 0; at < s.w * s.h; at++) {
        const opened = s.open[at] === '1', mine = s.mines?.includes(at), near = opened ? mines.near(s, at) : 0, shows = opened ? near || '' : s.flags[at] === '1' ? '⚑' : s.over && mine ? '✹' : '';
        const square = h('div', { 'data-at': at, 'data-open': String(opened), 'data-near': opened ? near : '', 'data-flag': s.flags[at],
          style: `width:26px; height:26px; display:grid; place-items:center; font-weight:700; font-size:14px; border-radius:3px; cursor:${opened || s.over ? 'default' : 'pointer'}; color:${opened ? NEAR[near] : s.flags[at] === '1' ? '#d1344b' : 'inherit'}; background:${s.hit === at ? '#d1344b' : opened ? 'var(--background2)' : 'var(--background3)'}; ${opened ? '' : 'box-shadow:inset -2px -2px 0 #0002, inset 2px 2px 0 #fff3'}`,
          onclick: () => g.set(mines.open(s, at)) }, String(shows));
        square.addEventListener('contextmenu', e => { e.preventDefault(); e.stopPropagation(); g.set(mines.flag(s, at)); });
        frame.append(square);
      }
      board.replaceChildren(frame);
      const size = h('select', { 'aria-label': T('Size') }, ...Object.keys(SIZES).map(k => h('option', { value: k, selected: k === s.size }, T(k[0].toUpperCase() + k.slice(1)))));
      bar.append(size, button(T('New game'), () => g.fresh(size.value)));
      return s.over === 'won' ? T('Cleared.') : s.over === 'lost' ? T('That was a mine.') : T('{n} mines, {f} marked.', { n: s.count, f: [...s.flags].filter(f => f === '1').length });
    },
  });

  game({
    name: 'Solitaire', icon: 'bx-spade', size: [520, 560], start: klondike.start,
    description: T('Klondike: build each suit up from its ace. Click a card and it goes where it can; click the stock for the next card.'),
    view(s, g, board, bar) {
      const cards = window.noodleos.games.cards;
      const slot = (...inside) => h('div', { style: 'width:46px; height:62px; border-radius:5px; box-shadow:inset 0 0 0 2px #fff3; position:relative; flex:none' }, ...inside);
      const face = (card, attrs, down) => { const el = cards.el(card, { scale: 2, down }); el.style.cursor = 'pointer'; for (const [k, v] of Object.entries(attrs)) k === 'onclick' ? el.addEventListener('click', v) : el.setAttribute(k, v); return el; };
      const stock = slot(...(s.stock.length ? [face('', { 'data-stock': s.stock.length, onclick: () => g.set(klondike.draw(s)) }, true)] : []));
      stock.setAttribute('data-stock-slot', ''); stock.style.cursor = 'pointer';
      if (!s.stock.length) stock.addEventListener('click', () => g.set(klondike.draw(s)));
      const waste = slot(...(s.waste.length ? [face(s.waste[s.waste.length - 1], { 'data-waste': '', onclick: () => g.set(klondike.move(s, { waste: true })) })] : []));
      const found = s.found.map((pile, n) => slot(...(pile.length ? [face(pile[pile.length - 1], { 'data-found': n, onclick: () => g.set(klondike.move(s, { found: n })) })] : [h('div', { style: 'position:absolute; inset:0; display:grid; place-items:center; opacity:.5; font-size:20px' }, '♠♥♦♣'[n])])));
      const piles = s.piles.map((pile, p) => h('div', { 'data-pile': p, style: 'width:46px; display:flex; flex-direction:column; flex:none; min-height:62px' },
        ...pile.map((c, at) => { const el = face(c.card, { 'data-pile-card': `${p}:${at}`, 'data-up': String(c.up), onclick: () => { if (c.up) g.set(klondike.move(s, { pile: p, at })); } }, !c.up); el.style.marginTop = at ? (pile[at - 1].up ? '-40px' : '-52px') : '0'; return el; })));
      board.style.placeItems = 'start center';
      board.replaceChildren(h('div', { style: 'display:flex; flex-direction:column; gap:14px; padding:14px; border-radius:10px; background:#2f6b4a; min-height:90%' },
        h('div', { style: 'display:flex; gap:10px' }, stock, waste, h('div', { style: 'width:46px; flex:none' }), ...found), h('div', { style: 'display:flex; gap:10px; align-items:flex-start' }, ...piles)));
      bar.append(again(g, !klondike.won(s) && s.found.some(pile => pile.length)));
      return klondike.won(s) ? T('Out: every suit is built.') : T('{n} cards up, {s} in the stock.', { n: s.found.reduce((n, pile) => n + pile.length, 0), s: s.stock.length });
    },
  });
})();
