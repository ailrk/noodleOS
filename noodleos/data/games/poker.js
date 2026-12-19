// Poker (Texas Hold'em), for two to eight.
//
//   Poker Hand ──┐
//   Poker Hand ──┼──▶ Poker Table ──▶ Scoreboard (optional)
//   Poker Hand ──┘
//
// Open the table, "Add a player" for each of you, and sit at your hand: it
// shows your two cards to you and their backs to everyone else. Everyone
// starts with 1000; blinds are 10 and 20. Bets are made from the hand, and
// the table shows the board, the pot and whose turn it is. Out of chips: you
// get another 1000 at the next deal.
//
// The game's state is the table's (see games/kit.js): the deck in order, and
// each seat's cards and chips. A move is worked out on the device it's made
// on, all the way to the next thing someone must decide.
(() => {
  const { h, art, text, cards, fx, shuffle, table, hand } = window.noodleos.games;
  const STAKE = 1000, SMALL = 10, BIG = 20;

  // ---------------------------------------------------------------------
  // Rules
  // ---------------------------------------------------------------------
  const NAMES = ['High card', 'A pair', 'Two pair', 'Three of a kind', 'A straight', 'A flush', 'A full house', 'Four of a kind', 'A straight flush'];
  /** How good five cards are: a list that compares in order, what they are first. */
  function rank5(five) {
    const ranks = five.map(cards.rank).sort((a, b) => b - a);
    const flush = five.every(c => c[1] === five[0][1]);
    const wheel = ranks.join() === '12,3,2,1,0';                       // A-2-3-4-5: the ace is low
    const straight = wheel || ranks.every((r, i) => i === 0 || ranks[i - 1] - r === 1);
    const groups = Object.entries(ranks.reduce((n, r) => ({ ...n, [r]: (n[r] ?? 0) + 1 }), {}))
      .map(([r, n]) => [n, Number(r)]).sort((a, b) => b[0] - a[0] || b[1] - a[1]);
    const shape = groups.map(g => g[0]).join(''), by = groups.map(g => g[1]);
    const top = wheel ? [3] : [ranks[0]];
    if (straight && flush) return [8, ...top];
    if (shape === '41') return [7, ...by];
    if (shape === '32') return [6, ...by];
    if (flush) return [5, ...ranks];
    if (straight) return [4, ...top];
    if (shape === '311') return [3, ...by];
    if (shape === '221') return [2, ...by];
    if (shape === '2111') return [1, ...by];
    return [0, ...ranks];
  }
  const better = (a, b) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i]; return 0; };
  /** The best five of seven (or fewer). */
  function best(seven) {
    let top = null;
    const pick = (from, taken) => {
      if (taken.length === 5) { const r = rank5(taken); if (!top || better(r, top) > 0) top = r; return; }
      for (let i = from; i <= seven.length - (5 - taken.length); i++) pick(i + 1, [...taken, seven[i]]);
    };
    pick(0, []);
    return top;
  }

  const alive = s => s.seats.filter(p => !p.folded);
  const after = (s, i, ok) => { for (let n = 1; n <= s.seats.length; n++) { const j = (i + n) % s.seats.length; if (ok(s.seats[j])) return j; } return -1; };
  const pay = (p, amount) => { const paid = Math.min(p.chips, amount); p.chips -= paid; p.bet += paid; p.total += paid; if (p.chips === 0) p.allIn = true; return paid; };

  /** A new hand: `players` [{ id, name }], and the state before it (for chips and the button). */
  function deal(players, before) {
    const deck = shuffle(cards.deck());
    const seats = players.map(({ id, name }) => {
      const had = before?.seats.find(p => p.id === id)?.chips;
      const chips = had > 0 ? had : STAKE;
      return { id, name, chips, start: chips, cards: [deck.pop(), deck.pop()], bet: 0, total: 0, folded: false, allIn: false, acted: false };
    });
    const n = seats.length, dealer = ((before?.dealer ?? -1) + 1) % n;
    const s = { hand: (before?.hand ?? 0) + 1, phase: 'bet', street: 0, deck, board: [], seats, dealer, toCall: BIG, raise: BIG, result: null, said: '' };
    const small = n === 2 ? dealer : (dealer + 1) % n, big = (small + 1) % n;
    pay(seats[small], SMALL); pay(seats[big], BIG);
    s.turn = after(s, big, p => !p.allIn);
    return settle(s);
  }

  /** What a player does on their turn: 'fold', 'call' (or check), or 'raise' to `amount` in all this street. */
  function act(s, id, what, amount) {
    const p = s.seats[s.turn];
    if (s.phase !== 'bet' || !p || p.id !== id) return undefined;
    if (what === 'fold') { p.folded = true; s.said = `${p.name} folds`; }
    else if (what === 'call') { const paid = pay(p, s.toCall - p.bet); s.said = paid ? `${p.name} calls ${paid}` : `${p.name} checks`; }
    else if (what === 'raise') {
      const to = Math.min(Math.floor(amount), p.bet + p.chips);
      if (!(to > s.toCall) || (to < s.toCall + s.raise && to < p.bet + p.chips)) return undefined;   // too small, unless it's all they have
      pay(p, to - p.bet);
      s.raise = Math.max(s.raise, to - s.toCall); s.toCall = to;
      for (const q of s.seats) if (q !== p) q.acted = false;
      s.said = p.allIn ? `${p.name} is all in: ${to}` : `${p.name} raises to ${to}`;
    } else return undefined;
    p.acted = true;
    return settle(s);
  }

  /** Go on from where the betting stands, to the next thing someone must decide (or the end of the hand). */
  function settle(s) {
    for (;;) {
      if (alive(s).length === 1) return finish(s);
      const can = alive(s).filter(p => !p.allIn);
      // Done: everyone who can still bet has, and is level. (One left who can, the rest all in: level is enough.)
      const done = can.every(p => p.acted && p.bet === s.toCall) || (can.length <= 1 && can.every(p => p.bet >= s.toCall));
      if (!done) {
        if (s.seats[s.turn]?.folded || s.seats[s.turn]?.allIn || s.seats[s.turn]?.acted && s.seats[s.turn].bet === s.toCall) s.turn = after(s, s.turn, p => !p.folded && !p.allIn);
        return s;
      }
      // The street is over: the bets go in the pot, and the next cards come.
      for (const p of s.seats) { p.bet = 0; p.acted = false; }
      s.toCall = 0; s.raise = BIG;
      if (s.street === 3) return finish(s);
      s.street++;
      for (let n = s.street === 1 ? 3 : 1; n > 0; n--) s.board.push(s.deck.pop());
      s.turn = after(s, s.dealer, p => !p.folded && !p.allIn);
      // Nobody left to bet (all in): the rest of the board just comes.
      if (alive(s).filter(p => !p.allIn).length < 2) { for (const p of s.seats) p.acted = true; continue; }
      return s;
    }
  }

  /** Who gets what. Each layer of the pot goes to the best hand among those who paid into it. */
  function finish(s) {
    const live = alive(s), won = new Map(live.map(p => [p.id, 0]));
    const hands = new Map(live.map(p => [p.id, live.length > 1 ? best([...p.cards, ...s.board]) : null]));
    let below = 0;
    for (const level of [...new Set(s.seats.map(p => p.total))].sort((a, b) => a - b)) {
      const pot = s.seats.reduce((sum, p) => sum + Math.min(p.total, level) - Math.min(p.total, below), 0);
      const among = live.filter(p => p.total >= level);
      below = level;
      if (pot === 0 || among.length === 0) continue;
      const top = among.reduce((a, p) => !a || (hands.get(p.id) && better(hands.get(p.id), hands.get(a.id)) > 0) ? p : a, null);
      const winners = among.filter(p => !hands.get(p.id) || better(hands.get(p.id), hands.get(top.id)) === 0);
      winners.forEach((p, i) => won.set(p.id, won.get(p.id) + Math.floor(pot / winners.length) + (i < pot % winners.length ? 1 : 0)));
    }
    for (const p of s.seats) { p.chips += won.get(p.id) ?? 0; p.bet = 0; }
    s.phase = 'showdown'; s.turn = -1;
    s.result = { shown: live.length > 1, winners: live.filter(p => won.get(p.id) > 0).map(p => ({ id: p.id, name: p.name, won: won.get(p.id), with: hands.get(p.id) ? NAMES[hands.get(p.id)[0]] : '' })) };
    s.said = s.result.winners.map(w => `${w.name} wins ${w.won}${w.with ? ' with ' + w.with.toLowerCase() : ''}`).join(', ');
    return s;
  }

  const potOf = s => s.seats.reduce((n, p) => n + p.total, 0);
  const chipsEl = (n, title) => h('span', { class: 'bg-row', title }, art.el('chip', { scale: 2 }), String(n));

  // ---------------------------------------------------------------------
  // Table
  // ---------------------------------------------------------------------
  window.noodleos.registerPlugin({
    name: 'Poker Table',
    description: "Texas Hold'em for two to eight: the board, the pot and whose turn it is. Each player's cards are in their own hand window.",
    desktop: { label: 'Poker', icon: 'bx-diamond' },
    node: {
      inputs: [{ name: 'players', accepts: ['json'], types: ['poker.hand'] }],
      output: { produces: 'json', type: 'game.results' },
      run(inputs, output, ui) {
        const win = ui.window({ title: 'Poker Table', width: 560, height: 330 });
        win.body.style.padding = '0';
        const body = h('div', { class: 'bg-table' });
        win.body.append(body);
        const game = table(win, inputs, ui, { game: 'poker', hand: 'Poker Hand' });
        let drawn = '', told = 0;

        const draw = () => {
          const s = game.state(), players = game.players(), ready = players.filter(p => p.name !== '…' && p.name);
          const key = JSON.stringify([s, players]);
          if (key === drawn) return;
          const fresh = s && JSON.stringify(s.board) !== JSON.stringify(JSON.parse(drawn || '[null]')[0]?.board);
          drawn = key;
          const over = !s || s.phase === 'showdown';
          const seats = (s ? s.seats : ready.map(p => ({ ...p, chips: STAKE, bet: 0 }))).map((p, i) => {
            const show = s?.result?.shown && !p.folded;
            return h('div', { class: 'bg-seat' + (s && i === s.turn ? ' is-turn' : '') + (p.folded ? ' is-out' : '') },
              s && i === s.turn ? art.el('turn', { scale: 2 }) : null,
              h('span', {}, p.name), chipsEl(p.chips, 'chips'),
              s && i === s.dealer ? h('span', { title: 'Dealer' }, 'D') : null,
              p.bet ? h('span', { class: 'bg-note' }, `bets ${p.bet}`) : null,
              p.folded ? h('span', { class: 'bg-note' }, 'folded') : p.allIn && !over ? h('span', { class: 'bg-note' }, 'all in') : null,
              show ? p.cards.map(c => cards.el(c, { scale: 1.5 })) : null);
          });
          body.replaceChildren(
            h('div', { class: 'bg-row' }, text('POKER', { scale: 3 }), h('span', { class: 'bg-grow' }),
              s ? h('span', { class: 'bg-row bg-big' }, 'Pot', chipsEl(potOf(s), 'the pot')) : null),
            h('div', { class: 'bg-row is-center', style: 'min-height:100px' },
              ...(s ? [0, 1, 2, 3, 4].map(i => { const c = cards.el(s.board[i], { down: !s.board[i] }); if (!s.board[i]) c.classList.add('bg-dim'); else if (fresh) fx.deal(c, i); return c; })
                    : [h('div', { class: 'bg-note' }, players.length ? `${ready.length} seated of ${players.length} at the table. Two or more to deal.` : 'Add a player for each of you, sit at your hand, then deal.')])),
            h('div', { class: 'bg-banner' }, s?.said || ' '),
            h('div', { class: 'bg-row is-center' }, ...seats),
            h('div', { class: 'bg-grow' }),
            h('div', { class: 'bg-row' },
              h('button', { class: 'bg-btn is-plain', disabled: players.length >= 8, onclick: () => game.addPlayer() }, '+ Add a player'),
              h('span', { class: 'bg-grow' }),
              over ? h('button', { class: 'bg-btn', disabled: ready.length < 2, onclick: () => game.change(() => deal(game.players().filter(p => p.name && p.name !== '…'), game.state())) }, s ? 'Next hand' : 'Deal') : null));
          // A hand ended: tell whatever the table is cabled into, once.
          if (s?.phase === 'showdown' && told !== s.hand) {
            told = s.hand;
            output.emit({ kind: 'json', value: { game: 'poker', round: win.id + ':' + s.hand, results: s.seats.map(p => ({ name: p.name, score: p.chips - p.start })) } });
          } else if (s?.phase !== 'showdown') told = told === s?.hand ? told : 0;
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
    name: 'Poker Hand',
    description: 'A poker player\'s two cards and chips: only whoever sits at it sees them. Cable it into a Poker Table.',
    node: {
      output: { produces: 'json', type: 'poker.hand' },
      run(_inputs, output, ui) {
        const win = ui.window({ title: 'Poker Hand', width: 260, height: 250 });
        win.body.style.padding = '0';
        const body = h('div', { class: 'bg-hand' });
        win.body.append(body);
        const mine = hand(win, output, { game: 'poker', cover: sitter => h('div', { class: 'bg-cover' },
          h('div', { class: 'bg-row' }, cards.el(null), cards.el(null)), sitter ? sitter.name : 'Free seat: sit to play') });
        let raiseTo = 0, drawn = '';

        const draw = () => {
          const s = mine.table()?.state() ?? null, me = s?.seats.find(p => p.id === mine.id), i = s ? s.seats.indexOf(me) : -1;
          const key = JSON.stringify([s?.hand, s?.phase, s?.turn, s?.toCall, me, !!mine.table(), mine.mine()]);
          if (key === drawn) return;
          const dealt = drawn && JSON.parse(drawn)[0] !== s?.hand;
          drawn = key;
          // Not mine: it's covered, and nothing of it is drawn under the cover.
          if (!mine.mine()) { body.replaceChildren(); return; }
          if (!mine.table()) { body.replaceChildren(h('div', { class: 'bg-note' }, 'Cable this hand into a Poker Table.')); return; }
          if (!me) { body.replaceChildren(h('div', { class: 'bg-note' }, s ? 'You are in from the next hand.' : 'Waiting for the deal.')); return; }
          const turn = s.phase === 'bet' && i === s.turn, owe = s.toCall - me.bet, most = me.bet + me.chips;
          const least = Math.min(most, s.toCall + s.raise);
          raiseTo = Math.max(least, Math.min(most, raiseTo));
          const amount = h('input', { class: 'bg-input', type: 'number', min: least, max: most, step: BIG, value: raiseTo, disabled: !turn, 'aria-label': 'Raise to', oninput: e => { raiseTo = Number(e.target.value) || least; } });
          const go = (what, n) => mine.table().change(st => act(st, mine.id, what, n));
          body.replaceChildren(
            h('div', { class: 'bg-row' }, ...me.cards.map((c, n) => dealt ? fx.deal(cards.el(c), n) : cards.el(c)),
              h('div', { style: 'display:flex;flex-direction:column;gap:4px;margin-left:6px' },
                h('span', { class: 'bg-row bg-big' }, art.el('chip', { scale: 2 }), String(me.chips)),
                me.folded ? h('span', { class: 'bg-note' }, 'Folded') : turn ? h('span', { class: 'bg-row' }, art.el('turn', { scale: 2 }), 'Your turn') : h('span', { class: 'bg-note' }, s.phase === 'bet' ? 'Waiting' : 'Hand over'),
                turn && owe > 0 ? h('span', { class: 'bg-note' }, `${owe} to call`) : null)),
            h('div', { class: 'bg-grow' }),
            h('div', { class: 'bg-row' },
              h('button', { class: 'bg-btn is-red', disabled: !turn, onclick: () => go('fold') }, 'Fold'),
              h('button', { class: 'bg-btn is-green', disabled: !turn, onclick: () => go('call') }, owe > 0 ? `Call ${Math.min(owe, me.chips)}` : 'Check')),
            h('div', { class: 'bg-row' },
              h('button', { class: 'bg-btn', disabled: !turn || most <= s.toCall, onclick: () => go('raise', raiseTo) }, most <= least ? 'All in' : 'Raise to'),
              most > least ? amount : null,
              most > least ? h('button', { class: 'bg-btn is-plain', disabled: !turn, onclick: () => go('raise', most) }, 'All in') : null));
        };
        mine.onChange(draw);
        draw();
        win.show();
      },
    },
  });

  window.noodleos.games.poker = { rank5, best, better, deal, act };
})();
