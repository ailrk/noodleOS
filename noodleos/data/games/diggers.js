// Gem Diggers, for two to five: dig up gems, build things with them, and
// let what you've built dig for you.
//
//   Diggers Hand ──┐
//   Diggers Hand ──┼──▶ Diggers Table ──▶ Scoreboard (optional)
//   Diggers Hand ──┘
//
// There are five kinds of gem. On your turn, first every tool you own digs
// up one gem of its kind for you. Then do one thing:
//
//   Dig    turn up three gems at random and keep two of them
//   Build  pay a plan's price in gems and take it from the market: it's
//          worth points, and most plans are a tool too
//
// At any point in your turn, three gems of one kind can be swapped for one
// of any other. You hold twelve gems at most (tools rest when you're full).
// When someone reaches twelve points the round is played to its end, so
// everyone has had as many turns; the most points wins, and with the same
// points, whoever built less.
//
// Your gems are yours to see: the others see how many you hold, not which.
(() => {
  const { h, art, text, fx, shuffle, table, hand } = window.noodleos.games;
  const KINDS = ['R', 'S', 'E', 'T', 'A'];
  const GEM = { R: ['ruby', '#e5484d', '#ffb3b5'], S: ['sapphire', '#3b82f6', '#b5d1ff'], E: ['emerald', '#22a06b', '#a6ecc9'], T: ['topaz', '#e8a11e', '#ffe3a3'], A: ['amethyst', '#a855f7', '#e3c8ff'] };
  const GOAL = 12, MOST = 12;

  art.define('gem', { colors: { o: '#23212b', '#': '#e5484d', w: '#ffb3b5' }, rows: ['..ooo..', '.o#w#o.', 'o#w###o', 'o#####o', '.o###o.', '..o#o..', '...o...'] });
  art.define('pick', { colors: { o: '#23212b', '#': '#b0b6c2', w: '#8a5a2b' }, rows: ['.oooo..', 'o####o.', '.oo.#wo', '...ow#o', '..owo.o', '.owo...', 'owo....'] });
  const gemEl = (kind, scale = 2) => art.el('gem', { scale, recolor: { '#': GEM[kind][1], w: GEM[kind][2] }, title: GEM[kind][0] });

  // ---------------------------------------------------------------------
  // Rules
  // ---------------------------------------------------------------------
  const dice = n => { const d = new Uint32Array(1); crypto.getRandomValues(d); return d[0] % n; };
  const held = p => KINDS.reduce((n, k) => n + p.gems[k], 0);
  const affords = (p, card) => KINDS.every(k => p.gems[k] >= (card.cost[k] ?? 0));

  /** The plans of a game: thirty, cheap tools to costly treasures. */
  function plans() {
    const out = [];
    const price = (kinds, amounts) => Object.fromEntries(amounts.map((n, i) => [kinds[i], n]));
    const others = k => shuffle(KINDS.filter(x => x !== k));
    for (const k of KINDS) {
      // Three tools of each kind: they cost other kinds than the one they dig.
      for (const [amounts, points] of [[[2, 1], 0], [[2, 2], 1], [[3, 1], 1]]) out.push({ cost: price(others(k), amounts), points, makes: k });
      // Two bigger works: one a tool still, one only points.
      out.push({ cost: price(others(k), [3, 2]), points: 2, makes: k });
      out.push({ cost: price([k, ...others(k)], [3, 2, 1]), points: 3, makes: null });
      // And a treasure.
      out.push({ cost: price([k, ...others(k)], [4, 2, 2]), points: 5, makes: null });
    }
    return shuffle(out).map((card, i) => ({ id: i + 1, ...card }));
  }

  function deal(players, before) {
    const deck = plans();
    const seats = players.map(({ id, name }) => ({ id, name, gems: Object.fromEntries(KINDS.map(k => [k, 0])), tools: [], points: 0, built: 0 }));
    const first = (before?.game ?? 0) % seats.length;
    // Everyone starts with two gems; those who go later get one more, for waiting.
    seats.forEach((p, i) => { for (let n = 2 + Math.min(1, (i - first + seats.length) % seats.length); n > 0; n--) p.gems[KINDS[dice(5)]]++; });
    return { game: (before?.game ?? 0) + 1, phase: 'play', deck, market: deck.splice(0, 5), seats, turn: first, first, dug: null, final: false, result: null,
             said: `${seats[first].name} starts.` };
  }

  /** The turn passes on: the next player's tools dig, or the game ends. */
  function pass(s) {
    s.dug = null;
    s.turn = (s.turn + 1) % s.seats.length;
    if (s.final && s.turn === s.first) {
      const best = [...s.seats].sort((a, b) => b.points - a.points || a.built - b.built)[0];
      s.phase = 'over'; s.result = { winner: best.id };
      s.said = `${best.name} wins with ${best.points} points!`;
      return s;
    }
    const p = s.seats[s.turn];
    for (const k of p.tools) if (held(p) < MOST) p.gems[k]++;
    return s;
  }

  /** A move of the player whose turn it is: { dig } | { keep: [i, j] } | { build: id } | { swap: { give, get } }. */
  function act(s, id, move) {
    const p = s.seats[s.turn];
    if (s.phase !== 'play' || !p || p.id !== id) return undefined;
    if (move.keep) {
      const [a, b] = move.keep;
      if (!s.dug || a === b || s.dug[a] === undefined || s.dug[b] === undefined) return undefined;
      for (const k of [s.dug[a], s.dug[b]]) if (held(p) < MOST) p.gems[k]++;
      s.said = `${p.name} digs up ${GEM[s.dug[a]][0]} and ${GEM[s.dug[b]][0]}`;
      return pass(s);
    }
    if (s.dug) return undefined;                          // three gems are turned up: two must be kept first
    if (move.dig) { s.dug = [0, 1, 2].map(() => KINDS[dice(5)]); s.said = `${p.name} digs…`; return s; }
    if (move.swap) {
      const { give, get } = move.swap;
      if (!GEM[give] || !GEM[get] || give === get || p.gems[give] < 3) return undefined;
      p.gems[give] -= 3; p.gems[get]++;
      s.said = `${p.name} swaps three ${GEM[give][0]} for one ${GEM[get][0]}`;
      return s;
    }
    if (move.build) {
      const at = s.market.findIndex(c => c?.id === move.build), card = s.market[at];
      if (!card || !affords(p, card)) return undefined;
      for (const k of KINDS) p.gems[k] -= card.cost[k] ?? 0;
      p.points += card.points; p.built++;
      if (card.makes) p.tools.push(card.makes);
      s.market[at] = s.deck.shift() ?? null;
      s.said = `${p.name} builds ` + (card.makes ? `a ${GEM[card.makes][0]} tool` : 'a treasure') + (card.points ? ` for ${card.points}` : '');
      if (p.points >= GOAL && !s.final) { s.final = true; s.said += `. ${GOAL} points: the round is played out.`; }
      return pass(s);
    }
    return undefined;
  }

  /** A plan, as it lies in the market. */
  const planEl = (card, { can = false, onpick } = {}) => {
    if (!card) return h('div', { class: 'gd-plan is-empty' });
    const el = h('div', { class: 'gd-plan' + (onpick ? (can ? ' bg-pick' : ' bg-dim') : ''), title: (card.makes ? `A tool that digs ${GEM[card.makes][0]}` : 'A treasure') + `, worth ${card.points}` },
      h('div', { class: 'bg-row', style: 'justify-content:space-between' }, h('span', { class: 'bg-big' }, String(card.points)),
        card.makes ? h('span', { class: 'bg-row', style: 'gap:1px' }, art.el('pick', { scale: 1 }), gemEl(card.makes, 2)) : art.el('coin', { scale: 2 })),
      h('div', { class: 'bg-grow' }),
      h('div', { class: 'gd-cost' }, ...KINDS.filter(k => card.cost[k]).map(k => h('span', { class: 'bg-row', style: 'gap:1px' }, gemEl(k, 1), String(card.cost[k])))));
    if (onpick && can) el.addEventListener('click', () => onpick(card));
    return el;
  };
  document.head.append(h('style', {}, `
    .gd-plan { width: 62px; height: 78px; box-sizing: border-box; padding: 4px; display: flex; flex-direction: column; color: #23212b; background: #fbf6e9;
      box-shadow: 0 0 0 2px #23212b, 2px 4px 0 rgba(0,0,0,.35); transition: transform .12s ease; }
    .gd-plan.is-empty { background: rgba(0,0,0,.2); box-shadow: inset 0 0 0 2px rgba(0,0,0,.3); }
    .gd-cost { display: flex; flex-wrap: wrap; gap: 2px 5px; font-size: 11px; }
  `));

  // ---------------------------------------------------------------------
  // Table
  // ---------------------------------------------------------------------
  window.noodleos.registerPlugin({
    name: 'Diggers Table',
    description: 'Gem Diggers for two to five: dig up gems, build plans from the market with them, and let the tools you build dig for you. Twelve points ends it.',
    desktop: { label: 'Gem Diggers', icon: 'bx-diamond' },
    node: {
      inputs: [{ name: 'players', accepts: ['json'], types: ['diggers.hand'] }],
      output: { produces: 'json', type: 'game.results' },
      run(inputs, output, ui) {
        const win = ui.window({ title: 'Diggers Table', width: 520, height: 340 });
        win.body.style.padding = '0';
        const body = h('div', { class: 'bg-table' });
        win.body.append(body);
        const game = table(win, inputs, ui, { game: 'diggers', hand: 'Diggers Hand', handWidth: 400, handHeight: 290 });
        let drawn = '', told = 0;

        const draw = () => {
          const s = game.state(), players = game.players(), ready = players.filter(p => p.name && p.name !== '…');
          const key = JSON.stringify([s, players]);
          if (key === drawn) return;
          const before = drawn ? JSON.parse(drawn)[0] : null;
          drawn = key;
          const done = !s || s.phase === 'over';
          body.replaceChildren(
            h('div', { class: 'bg-row' }, text('GEM DIGGERS', { scale: 3 }), h('span', { class: 'bg-grow' }),
              s ? h('span', { class: 'bg-note', title: 'plans not yet in the market' }, `${s.deck.length} plans to come`) : null),
            s ? h('div', { class: 'bg-row is-center', style: 'gap:10px' }, ...s.market.map((card, i) => { const el = planEl(card); if (before && before.market?.[i]?.id !== card?.id) fx.deal(el); return el; }))
              : h('div', { class: 'bg-row is-center', style: 'min-height:90px' }, h('div', { class: 'bg-note' },
                  players.length ? `${ready.length} seated of ${players.length} at the table. Two or more to start.` : 'Add a player for each of you, sit at your hand, then start.')),
            h('div', { class: 'bg-banner' }, s?.said || ' '),
            ...(s?.dug ? [h('div', { class: 'bg-row is-center' }, 'Turned up:', ...s.dug.map((k, i) => fx.deal(gemEl(k, 3), i)))] : []),
            h('div', { class: 'bg-row is-center' }, ...(s ? s.seats : ready.map(p => ({ ...p, points: 0, tools: [], gems: null }))).map((p, i) =>
              h('div', { class: 'bg-seat' + (s && s.phase === 'play' && i === s.turn ? ' is-turn' : '') },
                s && s.phase === 'play' && i === s.turn ? art.el('turn', { scale: 2 }) : null, p.name,
                h('span', { class: 'bg-row', title: 'points' }, art.el('coin', { scale: 2 }), String(p.points)),
                p.gems ? h('span', { class: 'bg-note', title: 'gems held' }, `${held(p)} gems`) : null,
                p.tools.length ? h('span', { class: 'bg-row', style: 'gap:1px', title: 'tools' }, art.el('pick', { scale: 1 }), ...p.tools.map(k => gemEl(k, 1))) : null))),
            h('div', { class: 'bg-grow' }),
            h('div', { class: 'bg-row' },
              h('button', { class: 'bg-btn is-plain', disabled: players.length >= 5, onclick: () => game.addPlayer() }, '+ Add a player'),
              h('span', { class: 'bg-grow' }),
              done ? h('button', { class: 'bg-btn', disabled: ready.length < 2, onclick: () => game.change(() => deal(game.players().filter(p => p.name && p.name !== '…'), game.state())) }, s ? 'New game' : 'Start') : null));
          if (s?.phase === 'over' && told !== s.game) {
            told = s.game;
            output.emit({ kind: 'json', value: { game: 'diggers', round: win.id + ':' + s.game, results: s.seats.map(p => ({ name: p.name, score: p.points })) } });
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
    name: 'Diggers Hand',
    description: "A Gem Diggers player's gems and tools: only whoever sits at it sees which gems. Cable it into a Diggers Table.",
    node: {
      output: { produces: 'json', type: 'diggers.hand' },
      run(_inputs, output, ui) {
        const win = ui.window({ title: 'Diggers Hand', width: 400, height: 290 });
        win.body.style.padding = '0';
        const body = h('div', { class: 'bg-hand' });
        win.body.append(body);
        const mine = hand(win, output, { game: 'diggers', cover: sitter => h('div', { class: 'bg-cover' },
          h('div', { class: 'bg-row' }, ...KINDS.map(k => art.el('gem', { scale: 3, recolor: { '#': '#565266', w: '#77738a' } }))), sitter ? sitter.name : 'Free seat: sit to play') });
        let drawn = '', kept = [], give = 'R', get = 'S';

        const draw = () => {
          const s = mine.table()?.state() ?? null, me = s?.seats.find(p => p.id === mine.id);
          const key = JSON.stringify([s?.game, s?.phase, s?.turn, s?.dug, s?.market, me, !!mine.table(), mine.mine(), kept, give, get]);
          if (key === drawn) return;
          const had = drawn ? JSON.parse(drawn)[5]?.gems : null;
          drawn = key;
          if (!mine.mine()) { body.replaceChildren(); return; }
          if (!mine.table()) { body.replaceChildren(h('div', { class: 'bg-note' }, 'Cable this hand into a Diggers Table.')); return; }
          if (!me) { body.replaceChildren(h('div', { class: 'bg-note' }, s ? 'You are in from the next game.' : 'Waiting for the start.')); return; }
          const turn = s.phase === 'play' && s.seats[s.turn].id === mine.id;
          if (!turn || !s.dug) kept = [];
          const go = move => { kept = []; mine.table().change(st => act(st, mine.id, move)); };
          const choose = i => { kept = kept.includes(i) ? kept.filter(k => k !== i) : [...kept, i]; if (kept.length === 2) go({ keep: kept }); else draw(); };
          const pickKind = (value, set) => h('select', { class: 'bg-input', style: 'width:auto', onchange: e => { set(e.target.value); draw(); } },
            ...KINDS.map(k => h('option', { value: k, selected: k === value }, GEM[k][0])));
          body.replaceChildren(
            h('div', { class: 'bg-row' },
              turn ? h('span', { class: 'bg-row' }, art.el('turn', { scale: 2 }), s.dug ? 'Keep two of the three' : 'Your turn: dig, or build') : h('span', { class: 'bg-note' }, s.phase === 'over' ? 'Game over' : `${s.seats[s.turn].name}'s turn`),
              h('span', { class: 'bg-grow' }), h('span', { class: 'bg-row', title: 'your points' }, art.el('coin', { scale: 2 }), String(me.points))),
            h('div', { class: 'bg-row', style: 'gap:10px' }, ...KINDS.map(k => { const el = h('span', { class: 'bg-row bg-big' + (me.gems[k] ? '' : ' bg-dim'), style: 'gap:3px' }, gemEl(k, 3), String(me.gems[k])); if (had && me.gems[k] > had[k]) fx.pop(el); return el; }),
              me.tools.length ? h('span', { class: 'bg-row', style: 'gap:1px;margin-left:auto', title: 'your tools: each digs one gem at the start of your turn' }, art.el('pick', { scale: 2 }), ...me.tools.map(k => gemEl(k, 2))) : null),
            s.dug && turn ? h('div', { class: 'bg-row is-center', style: 'gap:14px;min-height:60px' }, ...s.dug.map((k, i) => { const el = gemEl(k, 5); el.classList.add('bg-pick'); el.classList.toggle('is-chosen', kept.includes(i)); el.addEventListener('click', () => choose(i)); return fx.deal(el, i); }))
                          : h('div', { class: 'bg-row', style: 'gap:8px' }, ...s.market.map(card => planEl(card, { can: turn && !!card && affords(me, card), onpick: c => go({ build: c.id }) }))),
            h('div', { class: 'bg-grow' }),
            h('div', { class: 'bg-row' },
              h('button', { class: 'bg-btn', disabled: !turn || !!s.dug, onclick: () => go({ dig: true }) }, 'Dig'),
              h('span', { class: 'bg-grow' }),
              h('span', { class: 'bg-note' }, '3'), pickKind(give, v => { give = v; }), h('span', { class: 'bg-note' }, '→ 1'), pickKind(get, v => { get = v; }),
              h('button', { class: 'bg-btn is-plain', disabled: !turn || !!s.dug || give === get || me.gems[give] < 3, onclick: () => go({ swap: { give, get } }) }, 'Swap')));
        };
        mine.onChange(draw);
        draw();
        win.show();
      },
    },
  });

  window.noodleos.games.diggers = { plans, deal, act, KINDS };
})();
