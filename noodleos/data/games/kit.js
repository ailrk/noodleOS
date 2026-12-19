// The games' kit: what the board games that come with noodleOS share. It's
// here for anyone's games too, as `window.noodleos.games`.
//
// A game is two kinds of window. The table, in the middle, is the game:
// everyone sees it. A hand is one player's: it has one seat (js/hdesktop/
// seats.ts), and those not in it see its back. A hand is cabled into its
// table (the table's "Add a player" opens one, plugged in), and a table's
// output can be cabled on, into the Scoreboard at the bottom of this file.
//
//   art     pixel art by name: `art.define(name, sprite)` swaps any of it
//           (a card's back, a suit, a tile, a gem), and what's on screen is
//           drawn again. A sprite is rows of characters and the colour each
//           stands for; several frames make it move.
//   text    words in the kit's own pixel letters
//   cards   a deck of 52, and a card as an element (art: card.*, suit.*)
//   fx      small movements: a card dealt, something popping, a shake
//   table / hand   the two sides of a game: who's playing, the game's state
//           (one synced value, see `table`), and what a hand may do
//
// Everything a game keeps is the table window's state, so it's the same on
// every device. Whoever acts changes it on their own device; the others get
// it like any other change. That's fast enough for turns, and it means cards
// "hidden" in a hand are hidden by what's shown, not by where they're kept.
(() => {
  // What the games' windows say besides the game itself, in the person's language where there's a translation.
  // (What happened in a game, "Ann raises to 40", is written once for everyone at the table, as it was played.)
  const T = window.noodleos.t ?? (s => s);
  const h = (tag, attrs = {}, ...children) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'style') el.style.cssText = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
    }
    el.append(...children.flat().filter(c => c != null && c !== false));
    return el;
  };

  // ---------------------------------------------------------------------
  // Art
  // ---------------------------------------------------------------------
  // A sprite: { rows: ['.##.', …], colors: { '#': '#222' }, frames?: [rows, rows, …], fps? }.
  // '.' and ' ' are see-through. Or { w, h, draw(ctx, frame) } for one that's drawn.
  const sprites = new Map(), changed = new Set();
  const framesOf = s => s.frames ?? [s.rows];
  const sizeOf = s => s.draw ? [s.w, s.h] : [framesOf(s)[0][0].length, framesOf(s)[0].length];
  const paint = (ctx, s, frame = 0, x = 0, y = 0, recolor = {}) => {
    if (s.draw) { ctx.save(); ctx.translate(x, y); s.draw(ctx, frame); ctx.restore(); return; }
    const rows = framesOf(s)[frame % framesOf(s).length];
    rows.forEach((row, j) => [...row].forEach((c, i) => {
      const color = recolor[c] ?? s.colors[c];
      if (color) { ctx.fillStyle = color; ctx.fillRect(x + i, y + j, 1, 1); }
    }));
  };
  /**
   * A canvas of art, `scale` screen pixels to each of its own. `look()` says
   * what it is now ({ w, h, frames, fps, paint(ctx, frame) }), and is asked
   * again whenever art is swapped: that's what makes a swap show everywhere.
   */
  const canvasOf = (look, { scale = 3, title } = {}) => {
    const canvas = h('canvas', { class: 'bg-art', title });
    let frame = 0, timer = 0;
    const once = () => {
      const l = look();
      if (!l) return null;
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, l.w, l.h);
      l.paint(ctx, frame);
      return l;
    };
    canvas._draw = () => {
      const l = look();
      if (!l) return;
      canvas.width = l.w; canvas.height = l.h;
      canvas.style.width = l.w * scale + 'px'; canvas.style.height = l.h * scale + 'px';
      once();
      clearInterval(timer);
      // Several frames: it moves for as long as it's on the page.
      if ((l.frames ?? 1) > 1) timer = setInterval(() => { if (!canvas.isConnected) clearInterval(timer); else { frame++; once(); } }, 1000 / (l.fps ?? 4));
    };
    canvas._draw();
    return canvas;
  };
  const art = {
    /** Give a name its art (again): what's on the page with that art is drawn again. */
    define(name, sprite) {
      sprites.set(name, sprite);
      for (const el of document.querySelectorAll?.('canvas.bg-art') ?? []) el._draw?.();
      for (const cb of changed) cb(name);
    },
    get: name => sprites.get(name),
    onChange(cb) { changed.add(cb); return () => changed.delete(cb); },
    /** Paint a named sprite into a canvas being drawn. */
    paint: (ctx, name, x = 0, y = 0, frame = 0, recolor) => { const s = sprites.get(name); if (s) paint(ctx, s, frame, x, y, recolor); },
    /** A sprite as an element. `recolor`: other colours for some of its characters. */
    el: (name, { scale, recolor, title } = {}) => canvasOf(() => {
      const s = sprites.get(name);
      if (!s) return null;
      const [w, hgt] = sizeOf(s);
      return { w, h: hgt, frames: framesOf(s).length, fps: s.fps, paint: (ctx, frame) => paint(ctx, s, frame, 0, 0, recolor) };
    }, { scale, title }),
    /** An element drawn by a function, out of named art (`art.paint`) and whatever else: a card's face, a tile's. */
    drawn: (w, hgt, draw, opts) => canvasOf(() => ({ w, h: hgt, paint: draw }), opts),
  };

  // Letters, three pixels by five, a row at a time.
  const GLYPHS = {
    0: '111101101101111', 1: '010110010010111', 2: '111001111100111', 3: '111001111001111', 4: '101101111001001',
    5: '111100111001111', 6: '111100111101111', 7: '111001001001001', 8: '111101111101111', 9: '111101111001111',
    A: '010101111101101', B: '110101110101110', C: '111100100100111', D: '110101101101110', E: '111100110100111',
    F: '111100110100100', G: '111100101101111', H: '101101111101101', I: '111010010010111', J: '001001001101111',
    K: '101101110101101', L: '100100100100111', M: '101111111101101', N: '111101101101101', O: '111101101101111',
    P: '111101111100100', Q: '111101101111001', R: '110101110101101', S: '011100010001110', T: '111010010010010',
    U: '101101101101111', V: '101101101101010', W: '101101111111101', X: '101101010101101', Y: '101101010010010',
    Z: '111001010100111', '+': '000010111010000', '-': '000000111000000', ':': '000010000010000', '.': '000000000000010',
    '!': '010010010000010', '?': '111001011000010', '/': '001001010100100', "'": '010010000000000', ',': '000000000010100',
  };
  /** Draw words in pixel letters at x, y (their top left). Returns how wide they came out. */
  const drawText = (ctx, words, x, y, color = '#222') => {
    ctx.fillStyle = color;
    [...String(words).toUpperCase()].forEach((c, n) => {
      const g = GLYPHS[c];
      if (g) [...g].forEach((bit, i) => { if (bit === '1') ctx.fillRect(x + n * 4 + i % 3, y + Math.floor(i / 3), 1, 1); });
    });
    return String(words).length * 4 - 1;
  };
  /** Words in pixel letters, as an element. */
  const text = (words, { scale = 2, color = 'currentColor' } = {}) => {
    const canvas = h('canvas', { class: 'bg-art bg-text', role: 'img', 'aria-label': words });
    const w = Math.max(1, String(words).length * 4 - 1);
    canvas.width = w; canvas.height = 5;
    canvas.style.width = w * scale + 'px'; canvas.style.height = 5 * scale + 'px';
    // (currentColor: the colour of where it's put, read once it's there.)
    const draw = () => { canvas.getContext('2d').clearRect(0, 0, w, 5); drawText(canvas.getContext('2d'), words, 0, 0, color === 'currentColor' ? getComputedStyle(canvas).color : color); };
    if (color === 'currentColor') requestAnimationFrame(draw); else draw();
    return canvas;
  };

  // ---------------------------------------------------------------------
  // Cards
  // ---------------------------------------------------------------------
  const INK = '#23212b', RED = '#d1344b', PAPER = '#fbf6e9';
  art.define('suit.S', { colors: { '#': INK }, rows: ['...#...', '..###..', '.#####.', '#######', '##.#.##', '...#...', '..###..'] });
  art.define('suit.C', { colors: { '#': INK }, rows: ['..###..', '..###..', '##.#.##', '#######', '##.#.##', '...#...', '..###..'] });
  art.define('suit.H', { colors: { '#': RED }, rows: ['.##.##.', '#######', '#######', '#######', '.#####.', '..###..', '...#...'] });
  art.define('suit.D', { colors: { '#': RED }, rows: ['...#...', '..###..', '.#####.', '#######', '.#####.', '..###..', '...#...'] });
  const sheet = (w, hgt, fill, edge) => ({ w, h: hgt, draw(ctx) {
    ctx.fillStyle = edge; ctx.fillRect(1, 0, w - 2, hgt); ctx.fillRect(0, 1, w, hgt - 2);
    ctx.fillStyle = fill; ctx.fillRect(1, 1, w - 2, hgt - 2);
  } });
  art.define('card.face', sheet(23, 31, PAPER, INK));
  art.define('card.back', { w: 23, h: 31, fps: 2, draw(ctx) {
    sheet(23, 31, '#3b4fa8', INK).draw(ctx);
    ctx.fillStyle = '#7f95f0';
    for (let y = 3; y < 28; y += 2) for (let x = 3; x < 20; x += 2) if ((x + y) % 4 === 2) ctx.fillRect(x, y, 1, 1);
    ctx.fillStyle = '#f2c94c'; ctx.fillRect(10, 14, 3, 3);
  } });
  const SUITS = ['S', 'H', 'D', 'C'], RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K', 'A'];
  const cards = {
    SUITS, RANKS,
    /** The 52, as codes: rank then suit, 'AS', 'TD', '8H'. */
    deck: () => SUITS.flatMap(s => RANKS.map(r => r + s)),
    rank: c => RANKS.indexOf(c[0]),
    isRed: c => c[1] === 'H' || c[1] === 'D',
    /** A card as an element: its face, or (`down`) its back. */
    el(code, { scale = 3, down = false } = {}) {
      if (down || !code) { const back = art.el('card.back', { scale }); back.classList.add('bg-card'); return back; }
      const rank = code[0] === 'T' ? '10' : code[0];
      const el = art.drawn(23, 31, ctx => {
        art.paint(ctx, 'card.face');
        drawText(ctx, rank, 2, 2, cards.isRed(code) ? RED : INK);
        art.paint(ctx, 'suit.' + code[1], 8, 13);
      }, { scale, title: rank + { S: '♠', H: '♥', D: '♦', C: '♣' }[code[1]] });
      el.classList.add('bg-card');
      el.dataset.card = code;
      return el;
    },
  };

  // A chip, a coin that turns, a mark for whose turn it is.
  art.define('chip', { colors: { o: INK, '#': '#d1344b', w: PAPER }, rows: ['..ooo..', '.o#w#o.', 'o#####o', 'ow###wo', 'o#####o', '.o#w#o.', '..ooo..'] });
  art.define('coin', { fps: 6, colors: { o: '#8a5a00', '#': '#f2c94c', w: '#fff3b0' }, frames: [
    ['.ooo.', 'o#w#o', 'o#w#o', 'o###o', '.ooo.'], ['..o..', '.o#o.', '.owo.', '.o#o.', '..o..'], ['..o..', '..o..', '..o..', '..o..', '..o..'], ['..o..', '.o#o.', '.o#o.', '.o#o.', '..o..'] ] });
  art.define('turn', { fps: 3, colors: { '#': '#f2c94c', o: '#8a5a00' }, frames: [
    ['.....', '..#..', '.###.', '..#..', '.....'], ['..#..', '.#o#.', '#o.o#', '.#o#.', '..#..'] ] });

  // ---------------------------------------------------------------------
  // Movement
  // ---------------------------------------------------------------------
  const play = (el, name, ms) => { el.style.animation = 'none'; void el.offsetWidth; el.style.animation = `${name} ${ms}ms cubic-bezier(.34, 1.5, .64, 1)`; return el; };
  const fx = {
    /** Something arriving: dealt, drawn, built. `n`: its place among those arriving together. */
    deal: (el, n = 0) => { play(el, 'bg-deal', 320); el.style.animationDelay = n * 60 + 'ms'; el.style.animationFillMode = 'backwards'; return el; },
    pop: el => play(el, 'bg-pop', 300),
    shake: el => play(el, 'bg-shake', 300),
  };

  // ---------------------------------------------------------------------
  // The look of a table
  // ---------------------------------------------------------------------
  const STYLE = `
    .bg-art { image-rendering: pixelated; flex: none; display: inline-block; vertical-align: middle; }
    .bg-table, .bg-hand { --bg-ink: #23212b; height: 100%; box-sizing: border-box; display: flex; flex-direction: column; gap: 8px; padding: 10px;
      font: 600 12px/1.3 ui-monospace, 'Cascadia Mono', Menlo, Consolas, monospace; color: #f3efe2; overflow: auto; user-select: none; }
    .bg-table { background: #1f6f4a; background-image: radial-gradient(rgba(255,255,255,.07) 1px, transparent 1px), radial-gradient(rgba(0,0,0,.14) 1px, transparent 1px);
      background-size: 6px 6px, 6px 6px; background-position: 0 0, 3px 3px; box-shadow: inset 0 0 0 3px #134a31, inset 0 0 0 6px #2a8a5d; }
    .bg-hand { background: #2c2a3a; box-shadow: inset 0 0 0 3px #1b1a26; }
    .bg-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .bg-row.is-center { justify-content: center; }
    .bg-grow { flex: 1; min-height: 0; }
    .bg-note { opacity: .8; font-weight: 500; }
    .bg-big { font-size: 15px; }
    .bg-card { border-radius: 3px; filter: drop-shadow(1px 2px 0 rgba(0,0,0,.35)); transition: transform .12s ease, filter .12s ease; }
    .bg-pick { cursor: pointer; }
    .bg-pick:hover { transform: translateY(-6px); filter: drop-shadow(1px 6px 0 rgba(0,0,0,.35)); }
    .bg-pick.is-chosen { transform: translateY(-10px); outline: 2px solid #f2c94c; outline-offset: 1px; }
    .bg-dim { opacity: .4; filter: saturate(.4); }
    .bg-btn { font: inherit; color: var(--bg-ink); background: #f2c94c; border: 0; padding: 5px 10px; cursor: pointer;
      box-shadow: 0 0 0 2px var(--bg-ink), 2px 4px 0 rgba(0,0,0,.35); transition: transform .06s ease; }
    .bg-btn:hover:not(:disabled) { transform: translateY(-1px); }
    .bg-btn:active:not(:disabled) { transform: translateY(2px); box-shadow: 0 0 0 2px var(--bg-ink); }
    .bg-btn:disabled { opacity: .45; cursor: default; }
    .bg-btn.is-plain { background: #f3efe2; } .bg-btn.is-red { background: #e86a6a; } .bg-btn.is-green { background: #7ed492; }
    .bg-seat { display: inline-flex; align-items: center; gap: 5px; padding: 3px 7px; background: rgba(0,0,0,.28); box-shadow: 0 0 0 2px rgba(0,0,0,.35); }
    .bg-seat.is-turn { background: #f2c94c; color: var(--bg-ink); }
    .bg-seat.is-out { opacity: .5; }
    .bg-banner { padding: 6px 10px; text-align: center; background: rgba(0,0,0,.35); }
    .bg-input { font: inherit; width: 70px; padding: 4px 6px; color: var(--bg-ink); background: #f3efe2; border: 0; box-shadow: 0 0 0 2px var(--bg-ink); }
    .bg-cover { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; height: 100%;
      font: 600 12px ui-monospace, Menlo, Consolas, monospace; color: #f3efe2; }
    .noodleos-window-cover:has(.bg-cover) { padding: 0; background: #2c2a3a; box-shadow: inset 0 0 0 3px #1b1a26; }
    @keyframes bg-deal { from { opacity: 0; transform: translateY(-26px) rotate(-8deg) scale(.8); } }
    @keyframes bg-pop { from { transform: scale(.5); } }
    @keyframes bg-shake { 25% { transform: translateX(-4px); } 75% { transform: translateX(4px); } }
    @media (prefers-reduced-motion: reduce) { .bg-card, .bg-btn { transition: none; } .bg-table *, .bg-hand * { animation: none !important; } }
  `;
  document.head.append(h('style', { 'data-games-kit': '' }, STYLE));

  // ---------------------------------------------------------------------
  // Chance
  // ---------------------------------------------------------------------
  const shuffle = (list) => {
    const out = [...list], dice = new Uint32Array(out.length);
    crypto.getRandomValues(dice);
    for (let i = out.length - 1; i > 0; i--) { const j = dice[i] % (i + 1); [out[i], out[j]] = [out[j], out[i]]; }
    return out;
  };

  // ---------------------------------------------------------------------
  // Table and hands
  // ---------------------------------------------------------------------
  // A hand says hello down its cable, on every device, every second: that's
  // how its table knows it's plugged in (cables say nothing by themselves).
  // The table answers through `links`: what a hand asks its table.
  const links = new Map();         // hand window id → its table's side: { state, change, seats }
  const linked = new Set();        // called when a hand finds (or loses) its table
  const HELLO = 1000, GONE = 3500;

  /**
   * The table's side. `game`: its name, as hands say it; `hand`: the plugin
   * that's a hand of it; `most`: how many can play. Gives:
   *   state()            the game's state (null before the first deal)
   *   change(f)          make it f(state): what a move does. Whoever's device the move was made on calls it.
   *   players()          the hands plugged in now: [{ id, name }] (name: who's seated at it, '' if nobody), in the order they came
   *   seated()           those of them someone sits at: who a game is dealt to
   *   onChange(f)        the state, or who's plugged in, changed
   *   lobby()            what to say before the first deal
   *   footer(over, …)    the row under a table: "Add a player", and (the game over, or not begun) the button that deals
   *   announce(n, rs)    a round ended: say so down the table's cable, once (n: the round; rs: [{ name, score }])
   */
  function table({ win, inputs, output, ui, game, hand, most, least = 2, handWidth = 260, handHeight = 250, port = 'players' }) {
    const kept = win.state('game', null), order = win.state('order', []);
    const seen = new Map(), watchers = new Set();
    let added = order.get().length, told = null;
    const tell = () => { for (const f of watchers) f(); for (const f of linked) f(); };
    const side = { state: () => kept.get(), change: f => { const next = f(structuredClone(kept.get())); if (next !== undefined) { kept.set(next); tell(); } } };
    inputs.on(port, async (data) => {
      const m = data?.value;
      if (data?.kind !== 'json' || m?.type !== game + '.hand' || typeof m.id !== 'string') return null;
      const fresh = !seen.has(m.id) || seen.get(m.id).name !== m.name;
      seen.set(m.id, { name: typeof m.name === 'string' ? m.name : '', at: Date.now() });
      links.set(m.id, side);
      if (!order.get().includes(m.id)) order.set([...order.get(), m.id]);
      if (fresh) tell();
      return null;
    });
    const sweep = setInterval(() => {
      if (!win.root.isConnected) { clearInterval(sweep); for (const [id, s] of links) if (s === side) links.delete(id); return; }
      let gone = false;
      for (const [id, s] of seen) if (Date.now() - s.at > GONE) { seen.delete(id); links.delete(id); gone = true; }
      if (gone) tell();
    }, HELLO);
    kept.subscribe(tell); order.subscribe(tell);
    const players = () => order.get().filter(id => seen.has(id)).map(id => ({ id, name: seen.get(id).name }));
    const seated = () => players().filter(p => p.name);
    const addPlayer = () => {
      const n = added++, r = win.root.getBoundingClientRect();
      // Around the table: below it, then above, left to right; and on the screen, whatever the table's place.
      const room = (win.root.offsetParent ?? document.body).getBoundingClientRect();
      const x = win.root.offsetLeft + (n % 3) * (handWidth + 12) - 60;
      const y = n % 6 < 3 ? win.root.offsetTop + r.height + 18 : win.root.offsetTop - handHeight - 50;
      ui.spawn(hand, { into: { window: win.id, port, under: true }, at: { x: Math.max(8, Math.min(room.width - handWidth - 8, x)), y: Math.max(8, Math.min(room.height - handHeight - 48, y)) } });
    };
    return {
      ...side, players, seated,
      onChange(f) { watchers.add(f); },
      lobby: () => players().length
        ? T('{seated} seated of {all} at the table. {least} or more are needed.', { seated: seated().length, all: players().length, least })
        : T('Add a player for each of you, and sit at your hand.'),
      footer: (over, { first = 'Deal', again = 'Next round', deal }) => h('div', { class: 'bg-row' },
        h('button', { class: 'bg-btn is-plain', disabled: players().length >= most, onclick: addPlayer }, T('+ Add a player')),
        h('span', { class: 'bg-grow' }),
        over ? h('button', { class: 'bg-btn', disabled: seated().length < least, onclick: () => side.change(before => deal(seated().slice(0, most), before)) }, T(kept.get() ? again : first)) : null),
      announce(round, results) {
        if (told === round) return;
        told = round;
        output.emit({ kind: 'json', value: { game, round: win.id + ':' + round, results } });
      },
    };
  }

  /**
   * A hand's side: one seat, and its back to everyone else. `cover(sitter)`
   * gives that back. Gives:
   *   id                 this hand, as the game's state names it
   *   table()            its table's { state, change }, or null while it isn't plugged into one
   *   mine()             is it mine to play? (I'm seated at it.) What's in a hand is only drawn where it is.
   *   idle(me, where)    what to show when there's nothing of a hand to show: nothing at all where it isn't mine;
   *                      a word where it isn't plugged in (`where`: "a Poker Table") or isn't in the game (`me`
   *                      missing). Null: there's a hand to draw.
   *   onChange(f)        the table's state changed, or the hand found its table, or someone sat down
   */
  function hand({ win, output, game, cover }) {
    const watchers = new Set();
    const tell = () => { for (const f of watchers) f(); };
    const seats = win.seats({ count: 1, conceal: (el, sitters) => { el.append(h('div', { class: 'bg-cover' }, cover(), sitters[0] ? sitters[0].name : T('Free seat: sit to play'))); } });
    const hello = () => output.emit({ kind: 'json', value: { type: game + '.hand', id: win.id, name: seats.list()[0]?.name ?? '' } });
    const beat = setInterval(() => { if (!win.root.isConnected) { clearInterval(beat); linked.delete(tell); return; } hello(); }, HELLO);
    seats.subscribe(() => { hello(); tell(); });
    linked.add(tell);
    setTimeout(hello, 0);
    const table = () => links.get(win.id) ?? null, mine = () => seats.holds();
    return {
      id: win.id, seats, table, mine,
      idle(me, where) {
        if (!mine()) return [];
        if (!table()) return [h('div', { class: 'bg-note' }, T('Cable this hand into {where}.', { where }))];
        if (!me) return [h('div', { class: 'bg-note' }, table().state() ? T('You are in from the next deal.') : T('Waiting for the deal.'))];
        return null;
      },
      onChange(f) { watchers.add(f); },
    };
  }

  const suitEl = (suit, scale = 3) => art.el('suit.' + suit, { scale, title: { S: 'spades', H: 'hearts', D: 'diamonds', C: 'clubs' }[suit] });
  window.noodleos.games = { T, h, art, text, drawText, cards, suitEl, fx, shuffle, table, hand };

  // ---------------------------------------------------------------------
  // Scoreboard: cable a table's output into it. A table says, when a round
  // ends, { game, results: [{ name, score }] }; this adds them up.
  // ---------------------------------------------------------------------
  window.noodleos.registerPlugin({
    name: 'Scoreboard',
    icon: 'bx-trophy',
    desktop: { group: 'Games' },
    description: 'Adds up the rounds of a game: cable a game table into it.',
    node: {
      inputs: [{ name: 'results', accepts: ['json'] }],
      run(inputs, _output, ui) {
        const win = ui.window({ title: 'Scoreboard', width: 240, height: 260 });
        const body = h('div', { class: 'bg-hand' });
        win.body.style.padding = '0'; win.body.append(body);
        const total = win.state('total', {});      // name → { score, rounds }
        const last = win.state('last', '');        // the round counted last: every device hears of each round
        const draw = () => {
          const rows = Object.entries(total.get()).sort((a, b) => b[1].score - a[1].score);
          body.replaceChildren(h('div', { class: 'bg-row' }, art.el('coin', { scale: 3 }), text('SCORES', { scale: 2 })),
            ...(rows.length ? rows.map(([name, t], i) => h('div', { class: 'bg-row' + (i === 0 ? ' bg-big' : '') }, h('span', { class: 'bg-grow' }, name), String(t.score), h('span', { class: 'bg-note' }, `(${t.rounds})`)))
                            : [h('div', { class: 'bg-note' }, T('Cable a game into this: it adds up the rounds.'))]),
            h('div', { class: 'bg-grow' }),
            h('div', { class: 'bg-row' }, h('button', { class: 'bg-btn is-plain', onclick: () => { total.set({}); draw(); } }, T('Start over'))));
        };
        inputs.on('results', async (data) => {
          const m = data?.value;
          if (data?.kind !== 'json' || !Array.isArray(m?.results) || !m.round || last.get() === m.game + '/' + m.round) return null;
          last.set(m.game + '/' + m.round);
          const next = structuredClone(total.get());
          for (const r of m.results) { const t = next[r.name] ?? { score: 0, rounds: 0 }; next[r.name] = { score: t.score + (Number(r.score) || 0), rounds: t.rounds + 1 }; }
          total.set(next); draw();
          return null;
        });
        total.subscribe(draw);
        draw();
        win.show();
      },
    },
  });
})();
