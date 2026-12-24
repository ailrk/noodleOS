// Board: cards in columns, for a room. Anyone adds a card, drags it to
// another column, or takes it away, at the same time as anyone else: each
// card's words are its writer's, and where it is now is kept for that card
// alone, so two people moving two cards never undo each other.
(() => {
  const { T, h, open } = window.noodleos.toolkit;
  const mine = () => localStorage.getItem('noodleos-board-person') ?? (() => { const id = Math.random().toString(36).slice(2, 10); localStorage.setItem('noodleos-board-person', id); return id; })();
  window.noodleos.registerPlugin({
    name: 'Board',
    icon: 'bx-columns',
    description: T('Cards in columns (to do, doing, done, or your own), moved by everyone in the room at once.'),
    desktop: { group: 'Together' },
    node: {
      output: { produces: 'json', type: 'board.cards' },
      run(_inputs, output, ui) {
        const { win, body } = open(ui, T('Board'), 720, 460);
        const id = ui.me()?.user ?? mine();
        const columns = win.state('columns', [T('To do'), T('Doing'), T('Done')]);
        const people = win.state('people', []);
        const lists = new Map(), places = new Map();
        const cardsOf = who => { if (!lists.has(who)) { const l = win.state('cards:' + who, []); l.subscribe(show); lists.set(who, l); } return lists.get(who); };
        // Where a card is: { column, at (when it was put there: the later, the lower), gone }. Until it's moved, where it was made.
        const placeOf = card => { if (!places.has(card)) { const p = win.state('place:' + card, null); p.subscribe(show); places.set(card, p); } return places.get(card); };
        const board = h('div', { class: 'tl-grow', style: 'display:flex; gap:10px; min-height:0; overflow-x:auto' });
        let held = null;
        function show() {
          if (cardsOf(id).get().length && !people.get().includes(id)) people.set([...people.get(), id]);
          const cards = people.get().flatMap(who => cardsOf(who).get()).map(c => ({ ...c, ...(placeOf(c.id).get() ?? { column: 0, at: c.when }) })).filter(c => !c.gone);
          board.replaceChildren(...columns.get().map((name, n) => {
            const add = h('input', { type: 'text', placeholder: T('Add a card…'), 'aria-label': T('Add a card to {name}', { name }), style: 'width:100%' });
            add.addEventListener('keydown', e => {
              if (e.key !== 'Enter' || !add.value.trim()) return;
              const card = { id: Math.random().toString(36).slice(2, 10), text: add.value.trim(), when: Date.now() };
              cardsOf(id).set([...cardsOf(id).get(), card]); placeOf(card.id).set({ column: n, at: card.when });
              show();
            });
            const column = h('div', { 'data-column': name, style: 'flex:1; min-width:170px; display:flex; flex-direction:column; gap:6px; padding:8px; border-radius:10px; background:var(--background2)' },
              h('strong', {}, name),
              ...cards.filter(c => c.column === n).sort((a, b) => a.at - b.at).map(c => h('div', { class: 'tl-card', draggable: 'true', 'data-card': c.text, style: 'padding:6px 8px; cursor:grab; display:flex; gap:6px; background:var(--background1)',
                ondragstart: () => { held = c.id; } },
                h('span', { class: 'tl-grow', style: 'overflow-wrap:anywhere' }, c.text),
                h('button', { class: 'btn btn-icon btn-sm', title: T('Take away'), 'aria-label': T('Take away'), onclick: () => { placeOf(c.id).set({ column: n, at: c.at, gone: true }); show(); } }, h('i', { class: 'bx bx-x' })))),
              h('div', { class: 'tl-grow' }), add);
            column.addEventListener('dragover', e => e.preventDefault());
            column.addEventListener('drop', e => { e.preventDefault(); if (held) { placeOf(held).set({ column: n, at: Date.now() }); held = null; show(); } });
            return column;
          }));
          output.emit({ kind: 'json', value: columns.get().map((name, n) => ({ column: name, cards: cards.filter(c => c.column === n).map(c => c.text) })) });
        }
        people.subscribe(show); columns.subscribe(show);
        body.append(board);
        show();
        win.show();
      },
    },
  });
})();
