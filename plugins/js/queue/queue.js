// Queue: who's next. Raise a hand to be put at the end of the line; "Next"
// takes the first off it. And a pick at random among whoever is here, for
// when someone has to go first. One line for the room.
(() => {
  const { T, h, open } = window.noodleos.toolkit;
  const mine = () => localStorage.getItem('noodleos-queue-person') ?? (() => { const id = Math.random().toString(36).slice(2, 10); localStorage.setItem('noodleos-queue-person', id); return id; })();
  window.noodleos.registerPlugin({
    name: 'Queue',
    icon: 'bx-hand',
    description: T('A line for the room: raise a hand to join it, "Next" for whose turn it is, and a pick at random among those here.'),
    desktop: { group: 'Together' },
    node: {
      output: { produces: 'text' },
      run(_inputs, output, ui) {
        const { win, body } = open(ui, T('Queue'), 300, 380);
        const me = ui.me(), id = me?.user ?? mine(), name = me?.name ?? T('Someone');
        const people = win.state('people', []), picked = win.state('picked', null);
        const hands = new Map();          // their id → { name, when } while their hand is up
        const handOf = who => { if (!hands.has(who)) { const s = win.state('hand:' + who, null); s.subscribe(show); hands.set(who, s); } return hands.get(who); };
        const line = h('div', { class: 'tl-grow', style: 'display:flex; flex-direction:column; gap:4px; overflow:auto' });
        const mineUp = h('button', { class: 'btn btn-accent tl-grow' }), chosen = h('div', { class: 'queue-picked', style: 'min-height:22px; font-weight:600; text-align:center' });
        const waiting = () => people.get().map(who => ({ who, ...(handOf(who).get() ?? {}) })).filter(p => p.when).sort((a, b) => a.when - b.when);
        function show() {
          if (handOf(id).get() && !people.get().includes(id)) people.set([...people.get(), id]);
          const now = waiting();
          line.replaceChildren(...(now.length ? now.map((p, n) => h('div', { class: 'tl-card', 'data-waiting': p.name, style: `padding:6px 10px; ${n === 0 ? 'border-color:var(--primary); font-weight:600' : ''}` }, `${n + 1}. ${p.name}`)) : [h('div', { class: 'tl-muted' }, T('Nobody is waiting.'))]));
          mineUp.textContent = handOf(id).get() ? T('Lower my hand') : T('Raise my hand');
          chosen.textContent = picked.get() ? T('Picked: {name}', { name: picked.get().name }) : '';
          output.emit({ kind: 'text', value: now.map(p => p.name).join('\n') });
        }
        mineUp.onclick = () => { handOf(id).set(handOf(id).get() ? null : { name, when: Date.now() }); show(); };
        const next = h('button', { class: 'btn', onclick: () => { const first = waiting()[0]; if (first) { handOf(first.who).set(null); show(); } } }, T('Next'));
        const pick = h('button', { class: 'btn btn-sm', onclick: () => { const here = [name, ...ui.people().map(p => p.name)].filter((n, i, all) => all.indexOf(n) === i); picked.set({ name: here[Math.floor(Math.random() * here.length)], when: Date.now() }); show(); } }, T('Pick someone at random'));
        people.subscribe(show); picked.subscribe(show);
        body.append(line, chosen, h('div', { class: 'tl-row' }, mineUp, next), h('div', { class: 'tl-row' }, pick));
        show();
        win.show();
      },
    },
  });
})();
