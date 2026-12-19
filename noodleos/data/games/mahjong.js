// Mahjong, for two to four (it's made for four).
//
//   Mahjong Hand ──┐
//   Mahjong Hand ──┼──▶ Mahjong Table ──▶ Scoreboard (optional)
//   Mahjong Hand ──┘
//
// The plain game: thirteen tiles each; on your turn draw one and discard
// one; the first whose fourteen make four sets and a pair wins. (Seven pairs
// win too.) A set is three alike (a pung) or three in a row in one suit (a
// chow).
//
// Someone else's discard can be taken, before the next player draws:
//
//   Pung  by anyone holding two like it
//   Chow  by the next player only, to finish a run
//   Win   by anyone it completes ("ron")
//
// Whoever takes it shows the set, and discards. To give the others the time
// to call, the next player can draw a moment after a discard, or as soon as
// the others have passed.
//
// It's kept simple on purpose: no kongs, no flowers, and any complete hand
// wins (no minimum). Winning on a discard takes 2000 from whoever discarded;
// on your own draw, 1000 from each of the others.
(() => {
  const { h, art, text, drawText, fx, shuffle, table, hand } = window.noodleos.games;
  const WAIT = 2500;            // ms the others have to call before the next player may draw
  const START = 25000;

  // ---------------------------------------------------------------------
  // Tiles: 'm1'…'m9' characters, 'p1'…'p9' dots, 's1'…'s9' bamboo,
  // 'z1'…'z4' the winds (east, south, west, north), 'z5' 'z6' 'z7' the
  // dragons (white, green, red). Four of each.
  // ---------------------------------------------------------------------
  const KINDS = ['m', 'p', 's'].flatMap(suit => [1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => suit + n)).concat([1, 2, 3, 4, 5, 6, 7].map(n => 'z' + n));
  const index = t => KINDS.indexOf(t);
  const sorted = tiles => [...tiles].sort((a, b) => index(a) - index(b));
  const NAMES = { m: 'characters', p: 'dots', s: 'bamboo' }, HONORS = ['east', 'south', 'west', 'north', 'white dragon', 'green dragon', 'red dragon'];
  const nameOf = t => t[0] === 'z' ? HONORS[t[1] - 1] : `${t[1]} of ${NAMES[t[0]]}`;

  const INK = '#23212b', RED = '#d1344b', GREEN = '#2f9e62', BLUE = '#3b6fd1', BONE = '#fbf6e9';
  const SPOTS = { 1: [4], 2: [1, 7], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8], 7: [0, 1, 2, 3, 5, 6, 8], 8: [0, 1, 2, 3, 5, 6, 7, 8], 9: [0, 1, 2, 3, 4, 5, 6, 7, 8] };
  const blank = (fill) => ({ w: 15, h: 21, draw(ctx) {
    ctx.fillStyle = INK; ctx.fillRect(1, 0, 13, 21); ctx.fillRect(0, 1, 15, 19);
    ctx.fillStyle = fill; ctx.fillRect(1, 1, 13, 19);
    ctx.fillStyle = 'rgba(0,0,0,.16)'; ctx.fillRect(1, 18, 13, 2);
  } });
  art.define('tile.face', blank(BONE));
  art.define('tile.back', blank('#2f9e62'));
  const big = (ctx, letter, x, y, color) => { ctx.save(); ctx.translate(x, y); ctx.scale(2, 2); drawText(ctx, letter, 0, 0, color); ctx.restore(); };
  /** Draw a tile's face (on a tile.face already there). */
  function face(ctx, t) {
    const n = Number(t[1]);
    if (t[0] === 'm') { big(ctx, String(n), 5, 2, INK); ctx.fillStyle = RED; ctx.fillRect(4, 14, 7, 1); ctx.fillRect(7, 13, 1, 4); ctx.fillRect(5, 16, 5, 1); }
    if (t[0] === 'p') for (const at of SPOTS[n]) { ctx.fillStyle = at === 4 ? RED : BLUE; ctx.fillRect(3 + (at % 3) * 4, 3 + Math.floor(at / 3) * 5, 2, 3); }
    if (t[0] === 's') for (const at of SPOTS[n]) { ctx.fillStyle = at === 4 ? RED : GREEN; ctx.fillRect(3 + (at % 3) * 4, 2 + Math.floor(at / 3) * 5, 1, 4); ctx.fillRect(4 + (at % 3) * 4, 3 + Math.floor(at / 3) * 5, 1, 2); }
    if (t[0] === 'z' && n <= 4) big(ctx, 'ESWN'[n - 1], 5, 5, INK);
    if (t === 'z5') { ctx.fillStyle = BLUE; ctx.fillRect(3, 4, 9, 1); ctx.fillRect(3, 14, 9, 1); ctx.fillRect(3, 4, 1, 11); ctx.fillRect(11, 4, 1, 11); }
    if (t === 'z6') { ctx.fillStyle = GREEN; for (const y of [5, 9, 13]) ctx.fillRect(3, y, 9, 1); for (const x of [5, 9]) ctx.fillRect(x, 3, 1, 13); }
    if (t === 'z7') { ctx.fillStyle = RED; ctx.fillRect(3, 6, 9, 1); ctx.fillRect(3, 11, 9, 1); ctx.fillRect(3, 6, 1, 6); ctx.fillRect(11, 6, 1, 6); ctx.fillRect(7, 3, 1, 13); }
  }
  /** A tile as an element: its face, or (`down`) its back. */
  function tileEl(t, { scale = 3, down = false } = {}) {
    const el = art.el(down || !t ? 'tile.back' : 'tile.face', { scale });
    el.classList.add('bg-card');
    if (down || !t) return el;
    const plain = el._draw;
    el._draw = () => { plain(); face(el.getContext('2d'), t); };
    el._draw();
    el.title = nameOf(t);
    el.dataset.tile = t;
    return el;
  }

  // ---------------------------------------------------------------------
  // Rules
  // ---------------------------------------------------------------------
  /** Do these tiles make `sets` sets and a pair? (Or, with nothing shown, seven pairs.) */
  function complete(tiles, sets) {
    const count = new Array(34).fill(0);
    for (const t of tiles) count[index(t)]++;
    if (tiles.length !== sets * 3 + 2) return false;
    if (sets === 4 && count.filter(n => n === 2).length === 7) return true;
    const setsFrom = (i, left) => {
      while (i < 34 && count[i] === 0) i++;
      if (i === 34) return left === 0;
      if (count[i] >= 3) { count[i] -= 3; const ok = setsFrom(i, left - 1); count[i] += 3; if (ok) return true; }
      // A run: within one suit (nine tiles to a suit; the honours make none).
      if (i < 27 && i % 9 <= 6 && count[i + 1] > 0 && count[i + 2] > 0) {
        count[i]--; count[i + 1]--; count[i + 2]--;
        const ok = setsFrom(i, left - 1);
        count[i]++; count[i + 1]++; count[i + 2]++;
        if (ok) return true;
      }
      return false;
    };
    for (let i = 0; i < 34; i++) {
      if (count[i] < 2) continue;
      count[i] -= 2; const ok = setsFrom(0, sets); count[i] += 2;
      if (ok) return true;
    }
    return false;
  }
  const wins = (p, extra) => complete(extra ? [...p.tiles, extra] : p.tiles, 4 - p.melds.length);
  /** The pairs of a player's tiles that make a run with this one. */
  function chows(p, t) {
    if (t[0] === 'z') return [];
    const n = Number(t[1]), has = k => k >= 1 && k <= 9 && p.tiles.includes(t[0] + k);
    return [[n - 2, n - 1], [n - 1, n + 1], [n + 1, n + 2]].filter(([a, b]) => has(a) && has(b)).map(([a, b]) => [t[0] + a, t[0] + b]);
  }
  const nextOf = (s, i) => (i + 1) % s.seats.length;
  const take = (p, tiles) => { for (const t of tiles) p.tiles.splice(p.tiles.indexOf(t), 1); };

  function deal(players, before) {
    const wall = shuffle(KINDS.flatMap(t => [t, t, t, t]));
    const seats = players.map(({ id, name }) => ({ id, name, tiles: sorted(wall.splice(0, 13)), melds: [], discards: [],
      points: before?.seats.find(p => p.id === id)?.points ?? START }));
    const dealer = (before?.round ?? 0) % seats.length;
    const first = wall.pop();
    seats[dealer].tiles.push(first);
    return { round: (before?.round ?? 0) + 1, phase: 'play', stage: 'discard', wall, seats, turn: dealer, drawn: first, last: null, passed: [], result: null,
             said: `${seats[dealer].name} deals, and starts.` };
  }

  function over(s, winner, how, from) {
    const n = s.seats.length;
    s.phase = 'over'; s.stage = null;
    if (winner < 0) { s.result = { draw: true, change: s.seats.map(() => 0) }; s.said = 'The wall is out: nobody wins.'; return s; }
    const change = s.seats.map((_, i) => i === winner ? (how === 'ron' ? 2000 : 1000 * (n - 1)) : how === 'ron' ? (i === from ? -2000 : 0) : -1000);
    s.seats.forEach((p, i) => { p.points += change[i]; });
    s.result = { winner: s.seats[winner].id, how, change };
    s.said = how === 'ron' ? `${s.seats[winner].name} wins on ${s.seats[from].name}'s discard!` : `${s.seats[winner].name} wins on their own draw!`;
    return s;
  }

  /** A move: { discard: tile } | { tsumo } | { draw } | { ron } | { pung } | { chow: [a, b] } | { pass }. `now`: the time (ms), for the wait after a discard. */
  function act(s, id, move, now = Date.now()) {
    const i = s.seats.findIndex(p => p.id === id), p = s.seats[i];
    if (s.phase !== 'play' || !p) return undefined;
    if (s.stage === 'discard') {
      if (i !== s.turn) return undefined;
      if (move.tsumo) return wins(p) ? over(s, i, 'tsumo') : undefined;
      if (!move.discard || !p.tiles.includes(move.discard)) return undefined;
      take(p, [move.discard]); p.tiles = sorted(p.tiles); p.discards.push(move.discard);
      s.stage = 'claim'; s.last = { tile: move.discard, from: i, at: now }; s.passed = []; s.drawn = null;
      s.said = `${p.name} discards ${nameOf(move.discard)}`;
      return s;
    }
    // A discard is out.
    const t = s.last.tile, from = s.last.from;
    if (i === from) return undefined;
    const claimed = (meld) => {
      s.seats[from].discards.pop();
      p.melds.push(meld); s.turn = i; s.stage = 'discard'; s.last = null; s.drawn = null;
      return s;
    };
    if (move.ron) return wins(p, t) ? over(s, i, 'ron', from) : undefined;
    if (move.pung) {
      if (p.tiles.filter(k => k === t).length < 2) return undefined;
      take(p, [t, t]); s.said = `${p.name} calls pung: ${nameOf(t)}`;
      return claimed([t, t, t]);
    }
    if (move.chow) {
      if (i !== nextOf(s, from) || !chows(p, t).some(c => c.join() === sorted(move.chow).join())) return undefined;
      take(p, move.chow); s.said = `${p.name} calls chow`;
      return claimed(sorted([t, ...move.chow]));
    }
    if (move.pass) { if (s.passed.includes(id)) return undefined; s.passed.push(id); return s; }
    if (move.draw) {
      const others = s.seats.filter((q, k) => k !== from && k !== i);
      if (i !== nextOf(s, from) || (now - s.last.at < WAIT && !others.every(q => s.passed.includes(q.id)))) return undefined;
      if (s.wall.length === 0) return over(s, -1);
      const got = s.wall.pop();
      p.tiles.push(got); s.turn = i; s.stage = 'discard'; s.last = null; s.drawn = got;
      s.said = `${p.name} draws`;
      return s;
    }
    return undefined;
  }

  // ---------------------------------------------------------------------
  // Table
  // ---------------------------------------------------------------------
  window.noodleos.registerPlugin({
    name: 'Mahjong Table',
    description: 'Mahjong for two to four, the plain game: draw and discard until your tiles make four sets and a pair. Pung, chow and winning on a discard are called from your hand.',
    desktop: { label: 'Mahjong', icon: 'bx-grid' },
    node: {
      inputs: [{ name: 'players', accepts: ['json'], types: ['mahjong.hand'] }],
      output: { produces: 'json', type: 'game.results' },
      run(inputs, output, ui) {
        const win = ui.window({ title: 'Mahjong Table', width: 600, height: 420 });
        win.body.style.padding = '0';
        const body = h('div', { class: 'bg-table' });
        win.body.append(body);
        const game = table(win, inputs, ui, { game: 'mahjong', hand: 'Mahjong Hand', handWidth: 480, handHeight: 190 });
        let drawn = '', told = 0;

        const draw = () => {
          const s = game.state(), players = game.players(), ready = players.filter(p => p.name && p.name !== '…');
          const key = JSON.stringify([s, players]);
          if (key === drawn) return;
          drawn = key;
          const done = !s || s.phase === 'over';
          const row = (p, i) => {
            const shows = s.phase === 'over' && s.result.winner === p.id;
            return h('div', { class: 'bg-row', style: 'align-items:flex-start' },
              h('div', { class: 'bg-seat' + (s.phase === 'play' && i === s.turn && s.stage === 'discard' ? ' is-turn' : ''), style: 'min-width:120px' },
                s.phase === 'play' && i === s.turn && s.stage === 'discard' ? art.el('turn', { scale: 2 }) : null, p.name, h('span', { class: 'bg-note' }, String(p.points)),
                s.result?.change?.[i] ? h('span', {}, (s.result.change[i] > 0 ? '+' : '') + s.result.change[i]) : null),
              h('div', { class: 'bg-row bg-grow', style: 'gap:2px' },
                ...p.melds.map(m => h('span', { class: 'bg-row', style: 'gap:1px;margin-right:6px', title: 'shown' }, ...m.map(t => tileEl(t, { scale: 1.5 })))),
                ...(shows ? [h('span', { class: 'bg-row', style: 'gap:1px;margin-right:8px' }, ...sorted(p.tiles).map(t => tileEl(t, { scale: 1.5 })))] : []),
                ...p.discards.map((t, n) => { const el = tileEl(t, { scale: 1.5 }); if (s.last && s.last.from === i && n === p.discards.length - 1) { el.style.outline = '2px solid #f2c94c'; fx.pop(el); } else if (!shows) el.classList.add('bg-dim'); return el; })));
          };
          body.replaceChildren(
            h('div', { class: 'bg-row' }, text('MAHJONG', { scale: 3 }), h('span', { class: 'bg-grow' }),
              s ? h('span', { class: 'bg-row', title: 'tiles left in the wall' }, tileEl(null, { scale: 1.5 }), `×${s.wall.length}`) : null),
            h('div', { class: 'bg-banner' }, s?.said || (players.length ? `${ready.length} seated of ${players.length} at the table. Two or more to deal.` : 'Add a player for each of you, sit at your hand, then deal.')),
            ...(s ? s.seats.map(row) : []),
            h('div', { class: 'bg-grow' }),
            h('div', { class: 'bg-row' },
              h('button', { class: 'bg-btn is-plain', disabled: players.length >= 4, onclick: () => game.addPlayer() }, '+ Add a player'),
              h('span', { class: 'bg-grow' }),
              done ? h('button', { class: 'bg-btn', disabled: ready.length < 2, onclick: () => game.change(() => deal(game.players().filter(p => p.name && p.name !== '…'), game.state())) }, s ? 'Next round' : 'Deal') : null));
          if (s?.phase === 'over' && told !== s.round) {
            told = s.round;
            output.emit({ kind: 'json', value: { game: 'mahjong', round: win.id + ':' + s.round, results: s.seats.map((p, i) => ({ name: p.name, score: s.result.change[i] })) } });
          }
        };
        game.onChange(draw);
        draw();
        win.show();
      },
    },
  });

  // ---------------------------------------------------------------------
  // Hand
  // ---------------------------------------------------------------------
  window.noodleos.registerPlugin({
    name: 'Mahjong Hand',
    description: "A mahjong player's tiles: only whoever sits at it sees them. Cable it into a Mahjong Table.",
    node: {
      output: { produces: 'json', type: 'mahjong.hand' },
      run(_inputs, output, ui) {
        const win = ui.window({ title: 'Mahjong Hand', width: 480, height: 190 });
        win.body.style.padding = '0';
        const body = h('div', { class: 'bg-hand' });
        win.body.append(body);
        const mine = hand(win, output, { game: 'mahjong', cover: sitter => h('div', { class: 'bg-cover' },
          h('div', { class: 'bg-row', style: 'gap:1px' }, ...Array.from({ length: 13 }, () => tileEl(null, { scale: 2 }))), sitter ? sitter.name : 'Free seat: sit to play') });
        let drawn = '', timer = 0;

        const draw = () => {
          const s = mine.table()?.state() ?? null, i = s ? s.seats.findIndex(p => p.id === mine.id) : -1, me = s?.seats[i];
          const waiting = s?.stage === 'claim' && Date.now() - s.last.at < WAIT;
          const key = JSON.stringify([s?.round, s?.phase, s?.stage, s?.turn, s?.last, s?.passed, me, !!mine.table(), mine.mine(), waiting]);
          if (key === drawn) return;
          drawn = key;
          clearTimeout(timer);
          if (waiting) timer = setTimeout(draw, WAIT - (Date.now() - s.last.at) + 30);   // the wait ends: Draw comes alive
          if (!mine.mine()) { body.replaceChildren(); return; }
          if (!mine.table()) { body.replaceChildren(h('div', { class: 'bg-note' }, 'Cable this hand into a Mahjong Table.')); return; }
          if (!me) { body.replaceChildren(h('div', { class: 'bg-note' }, s ? 'You are in from the next round.' : 'Waiting for the deal.')); return; }
          const go = move => mine.table().change(st => act(st, mine.id, move));
          const myTurn = s.phase === 'play' && s.stage === 'discard' && s.turn === i;
          const open = s.phase === 'play' && s.stage === 'claim' && s.last.from !== i ? s.last.tile : null;
          const next = open && i === nextOf(s, s.last.from), passed = s.passed.includes(mine.id);
          const others = open ? s.seats.filter((q, k) => k !== s.last.from && k !== i) : [];
          const mayDraw = next && (!waiting || others.every(q => s.passed.includes(q.id)));
          // The tile just drawn stands apart, at the end.
          const rest = [...me.tiles]; if (myTurn && s.drawn) rest.splice(rest.lastIndexOf(s.drawn), 1);
          const tile = (t, fresh) => {
            const el = tileEl(t, { scale: 2 });
            if (fresh) { el.style.marginLeft = '8px'; fx.deal(el); }
            if (myTurn) { el.classList.add('bg-pick'); el.addEventListener('click', () => go({ discard: t })); }
            return el;
          };
          const calls = [];
          if (myTurn && wins(me)) calls.push(h('button', { class: 'bg-btn is-green', onclick: () => go({ tsumo: true }) }, 'Win!'));
          if (open) {
            if (wins(me, open)) calls.push(h('button', { class: 'bg-btn is-green', onclick: () => go({ ron: true }) }, 'Win!'));
            if (me.tiles.filter(k => k === open).length >= 2) calls.push(h('button', { class: 'bg-btn', onclick: () => go({ pung: true }) }, 'Pung'));
            if (next) for (const c of chows(me, open)) calls.push(h('button', { class: 'bg-btn', title: c.map(nameOf).join(', '), onclick: () => go({ chow: c }) }, 'Chow', ...c.map(t => tileEl(t, { scale: 1 }))));
            if (next) calls.push(h('button', { class: 'bg-btn is-plain', disabled: !mayDraw, onclick: () => go({ draw: true }) }, 'Draw'));
            else if (!passed && calls.length) calls.push(h('button', { class: 'bg-btn is-plain', onclick: () => go({ pass: true }) }, 'Pass'));
            // Nothing to call: pass without being asked, so the next player needn't wait.
            if (!next && !passed && calls.length === 0) queueMicrotask(() => go({ pass: true }));
          }
          body.replaceChildren(
            h('div', { class: 'bg-row' },
              myTurn ? h('span', { class: 'bg-row' }, art.el('turn', { scale: 2 }), 'Your turn: discard a tile')
                     : h('span', { class: 'bg-note' }, s.phase === 'over' ? 'Round over' : open ? `${s.seats[s.last.from].name} discarded` : `${s.seats[s.turn].name}'s turn`),
              open ? tileEl(open, { scale: 2 }) : null, h('span', { class: 'bg-grow' }),
              ...me.melds.map(m => h('span', { class: 'bg-row', style: 'gap:1px' }, ...m.map(t => tileEl(t, { scale: 1.5 }))))),
            h('div', { class: 'bg-row', style: 'gap:1px;flex-wrap:nowrap' }, ...rest.map(t => tile(t, false)), myTurn && s.drawn ? tile(s.drawn, true) : null),
            h('div', { class: 'bg-grow' }),
            h('div', { class: 'bg-row' }, ...calls));
        };
        mine.onChange(draw);
        draw();
        win.show();
      },
    },
  });

  window.noodleos.games.mahjong = { complete, chows, deal, act, KINDS, tileEl };
})();
