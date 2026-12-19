// Crazy Eights, for two to six: be the first with no cards.
//
//   Eights Hand ──┐
//   Eights Hand ──┼──▶ Eights Table ──▶ Scoreboard (optional)
//   Eights Hand ──┘
//
// On your turn, play a card of the pile's suit or of its top card's rank.
// Nothing to play: draw one (you may play it), then pass. And:
//
//   8      wild: it goes on anything, and you name the suit to follow
//   2      the next player draws two, unless they play a 2 too (then the one after draws four…)
//   Queen  the next player is skipped
//   Ace    the direction turns round (with two players: you go again)
//
// Whoever goes out scores what the others still hold: 50 for an 8, 10 for a
// picture card or a ten, 1 for an ace, the number for the rest.
(() => {
  const { h, art, text, cards, fx, shuffle, table, hand } = window.noodleos.games;
  const SUIT_NAMES = { S: 'spades', H: 'hearts', D: 'diamonds', C: 'clubs' };

  // ---------------------------------------------------------------------
  // Rules
  // ---------------------------------------------------------------------
  const top = s => s.pile[s.pile.length - 1];
  const worth = c => c[0] === '8' ? 50 : 'TJQK'.includes(c[0]) ? 10 : c[0] === 'A' ? 1 : Number(c[0]);
  /** May this card go on the pile now? (Twos are owed: only a two answers them.) */
  const fits = (s, c) => s.owed > 0 ? c[0] === '2' : c[0] === '8' || c[1] === s.suit || c[0] === top(s)[0];
  const next = (s, from = s.turn, steps = 1) => ((from + s.dir * steps) % s.seats.length + s.seats.length) % s.seats.length;

  function deal(players, before) {
    const deck = shuffle(cards.deck());
    const each = players.length === 2 ? 7 : 5;
    const seats = players.map(({ id, name }) => ({ id, name, cards: deck.splice(0, each) }));
    // The pile starts with a card that does nothing by itself.
    const first = deck.findIndex(c => !'82QA'.includes(c[0]));
    const [start] = deck.splice(first, 1);
    return { round: (before?.round ?? 0) + 1, phase: 'play', deck, pile: [start], suit: start[1], seats, turn: (before?.round ?? 0) % seats.length,
             dir: 1, owed: 0, drew: false, result: null, said: 'Dealt. ' + seats[(before?.round ?? 0) % seats.length].name + ' starts.' };
  }

  /** Take `n` from the deck, turning the pile over (all but its top) when the deck runs out. */
  function take(s, n) {
    const got = [];
    for (; n > 0; n--) {
      if (s.deck.length === 0) { if (s.pile.length < 2) break; s.deck = shuffle(s.pile.splice(0, s.pile.length - 1)); }
      got.push(s.deck.pop());
    }
    return got;
  }

  /** What the player whose turn it is does: { play: card, suit? } | { draw: true } | { pass: true }. */
  function act(s, id, move) {
    const p = s.seats[s.turn];
    if (s.phase !== 'play' || !p || p.id !== id) return undefined;
    if (move.play) {
      const c = move.play;
      if (!p.cards.includes(c) || !fits(s, c) || (c[0] === '8' && !SUIT_NAMES[move.suit])) return undefined;
      p.cards.splice(p.cards.indexOf(c), 1);
      s.pile.push(c);
      s.suit = c[0] === '8' ? move.suit : c[1];
      s.drew = false;
      s.said = `${p.name} plays ${c[0] === 'T' ? '10' : c[0]} of ${SUIT_NAMES[c[1]]}` + (c[0] === '8' ? `, and calls ${SUIT_NAMES[move.suit]}` : '');
      if (p.cards.length === 0) {
        const score = s.seats.reduce((n, q) => n + q.cards.reduce((m, k) => m + worth(k), 0), 0);
        s.phase = 'over'; s.result = { winner: p.id, name: p.name, score };
        s.said = `${p.name} is out, and scores ${score}`;
        return s;
      }
      let skip = 1;
      if (c[0] === '2') s.owed += 2;
      if (c[0] === 'Q') { skip = 2; s.said += `: ${s.seats[next(s)].name} is skipped`; }
      if (c[0] === 'A') { if (s.seats.length === 2) skip = 2; else s.dir = -s.dir; s.said += ': the other way round'; }
      s.turn = next(s, s.turn, skip);
      if (p.cards.length === 1) s.said += `. ${p.name} has one card left!`;
      return s;
    }
    if (move.draw) {
      if (s.owed > 0) {                         // the twos are paid, and the turn is over
        const got = take(s, s.owed);
        p.cards.push(...got); s.said = `${p.name} draws ${got.length}`; s.owed = 0; s.turn = next(s);
        return s;
      }
      if (s.drew) return undefined;
      const got = take(s, 1);
      p.cards.push(...got); s.drew = true;
      s.said = got.length ? `${p.name} draws` : `${p.name} has nothing to draw`;
      return s;
    }
    if (move.pass) {
      if (!s.drew || s.owed > 0) return undefined;   // draw before passing
      s.drew = false; s.said = `${p.name} passes`; s.turn = next(s);
      return s;
    }
    return undefined;
  }

  const suitEl = (suit, scale = 3) => art.el('suit.' + suit, { scale, title: SUIT_NAMES[suit] });

  // ---------------------------------------------------------------------
  // Table
  // ---------------------------------------------------------------------
  window.noodleos.registerPlugin({
    name: 'Eights Table',
    description: 'Crazy Eights for two to six: be the first with no cards. Eights are wild, twos make the next player draw, queens skip, aces turn the direction round.',
    desktop: { label: 'Crazy Eights', icon: 'bx-spa' },
    node: {
      inputs: [{ name: 'players', accepts: ['json'], types: ['eights.hand'] }],
      output: { produces: 'json', type: 'game.results' },
      run(inputs, output, ui) {
        const win = ui.window({ title: 'Eights Table', width: 500, height: 320 });
        win.body.style.padding = '0';
        const body = h('div', { class: 'bg-table' });
        win.body.append(body);
        const game = table(win, inputs, ui, { game: 'eights', hand: 'Eights Hand', handWidth: 330 });
        let drawn = '', told = 0;

        const draw = () => {
          const s = game.state(), players = game.players(), ready = players.filter(p => p.name && p.name !== '…');
          const key = JSON.stringify([s, players]);
          if (key === drawn) return;
          const before = drawn ? JSON.parse(drawn)[0] : null;
          drawn = key;
          const over = !s || s.phase === 'over';
          const pile = s ? cards.el(top(s), { scale: 4 }) : null;
          if (s && before && top(before) !== top(s)) fx.deal(pile);
          body.replaceChildren(
            h('div', { class: 'bg-row' }, text('CRAZY EIGHTS', { scale: 3 }), h('span', { class: 'bg-grow' }),
              s ? h('span', { class: 'bg-row', title: 'The way the turn goes round' }, s.dir > 0 ? '↻' : '↺') : null),
            s ? h('div', { class: 'bg-row is-center', style: 'gap:18px' },
                  h('div', { class: 'bg-row', title: 'The deck' }, cards.el(null, { scale: 3 }), `×${s.deck.length}`),
                  pile,
                  h('div', { style: 'display:flex;flex-direction:column;align-items:center;gap:6px' }, h('span', { class: 'bg-note' }, 'suit'), suitEl(s.suit, 4),
                    s.owed ? fx.pop(h('span', { class: 'bg-seat is-turn' }, `+${s.owed} owed`)) : null))
              : h('div', { class: 'bg-row is-center', style: 'min-height:120px' }, h('div', { class: 'bg-note' },
                  players.length ? `${ready.length} seated of ${players.length} at the table. Two or more to deal.` : 'Add a player for each of you, sit at your hand, then deal.')),
            h('div', { class: 'bg-banner' }, s?.said || ' '),
            h('div', { class: 'bg-row is-center' }, ...(s ? s.seats : ready.map(p => ({ ...p, cards: [] }))).map((p, i) =>
              h('div', { class: 'bg-seat' + (s && s.phase === 'play' && i === s.turn ? ' is-turn' : '') },
                s && s.phase === 'play' && i === s.turn ? art.el('turn', { scale: 2 }) : null, p.name,
                s ? h('span', { class: 'bg-row', title: 'cards in hand' }, cards.el(null, { scale: 1 }), `×${p.cards.length}`) : null))),
            h('div', { class: 'bg-grow' }),
            h('div', { class: 'bg-row' },
              h('button', { class: 'bg-btn is-plain', disabled: players.length >= 6, onclick: () => game.addPlayer() }, '+ Add a player'),
              h('span', { class: 'bg-grow' }),
              over ? h('button', { class: 'bg-btn', disabled: ready.length < 2, onclick: () => game.change(() => deal(game.players().filter(p => p.name && p.name !== '…'), game.state())) }, s ? 'Next round' : 'Deal') : null));
          if (s?.phase === 'over' && told !== s.round) {
            told = s.round;
            output.emit({ kind: 'json', value: { game: 'eights', round: win.id + ':' + s.round, results: s.seats.map(p => ({ name: p.name, score: p.id === s.result.winner ? s.result.score : 0 })) } });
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
    name: 'Eights Hand',
    description: "A Crazy Eights player's cards: only whoever sits at it sees them. Cable it into an Eights Table.",
    node: {
      output: { produces: 'json', type: 'eights.hand' },
      run(_inputs, output, ui) {
        const win = ui.window({ title: 'Eights Hand', width: 330, height: 250 });
        win.body.style.padding = '0';
        const body = h('div', { class: 'bg-hand' });
        win.body.append(body);
        const mine = hand(win, output, { game: 'eights', cover: sitter => h('div', { class: 'bg-cover' },
          h('div', { class: 'bg-row' }, cards.el(null), cards.el(null), cards.el(null)), sitter ? sitter.name : 'Free seat: sit to play') });
        let drawn = '', eight = null;      // the eight chosen, while its suit is being named

        const draw = () => {
          const s = mine.table()?.state() ?? null, me = s?.seats.find(p => p.id === mine.id);
          const key = JSON.stringify([s?.round, s?.phase, s?.turn, s?.suit, s?.owed, s?.drew, s && top(s), me, !!mine.table(), mine.mine(), eight]);
          if (key === drawn) return;
          const had = drawn ? (JSON.parse(drawn)[7]?.cards ?? []) : [];
          drawn = key;
          if (!mine.mine()) { body.replaceChildren(); return; }
          if (!mine.table()) { body.replaceChildren(h('div', { class: 'bg-note' }, 'Cable this hand into an Eights Table.')); return; }
          if (!me) { body.replaceChildren(h('div', { class: 'bg-note' }, s ? 'You are in from the next round.' : 'Waiting for the deal.')); return; }
          const turn = s.phase === 'play' && s.seats[s.turn].id === mine.id;
          if (!turn) eight = null;
          const go = move => { eight = null; mine.table().change(st => act(st, mine.id, move)); };
          const order = c => cards.SUITS.indexOf(c[1]) * 20 + cards.rank(c);
          let arriving = 0;
          const fan = [...me.cards].sort((a, b) => order(a) - order(b)).map(c => {
            const el = cards.el(c, { scale: 2.5 });
            if (!had.includes(c)) fx.deal(el, arriving++);
            if (turn && fits(s, c)) {
              el.classList.add('bg-pick'); el.classList.toggle('is-chosen', eight === c);
              el.addEventListener('click', () => { if (c[0] === '8') { eight = eight === c ? null : c; draw(); } else go({ play: c }); });
            } else if (turn) el.classList.add('bg-dim');
            return el;
          });
          body.replaceChildren(
            h('div', { class: 'bg-row' },
              turn ? h('span', { class: 'bg-row' }, art.el('turn', { scale: 2 }), s.owed ? `Play a 2, or draw ${s.owed}` : 'Your turn') : h('span', { class: 'bg-note' }, s.phase === 'over' ? 'Round over' : `${s.seats[s.turn].name}'s turn`)),
            h('div', { class: 'bg-row', style: 'gap:4px' }, ...fan),
            h('div', { class: 'bg-grow' }),
            eight ? h('div', { class: 'bg-row' }, 'Call:', ...cards.SUITS.map(suit => h('button', { class: 'bg-btn is-plain', title: SUIT_NAMES[suit], onclick: () => go({ play: eight, suit }) }, suitEl(suit, 2))))
                  : h('div', { class: 'bg-row' },
                      h('button', { class: 'bg-btn', disabled: !turn || (s.drew && !s.owed), onclick: () => go({ draw: true }) }, s.owed && turn ? `Draw ${s.owed}` : 'Draw'),
                      h('button', { class: 'bg-btn is-plain', disabled: !turn || !s.drew || s.owed > 0, onclick: () => go({ pass: true }) }, 'Pass')));
        };
        mine.onChange(draw);
        draw();
        win.show();
      },
    },
  });

  window.noodleos.games.eights = { deal, act, fits, worth };
})();
