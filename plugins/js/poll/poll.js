// Poll: a question and its answers, put to the room. Everyone has one vote,
// which they can change, and sees the count as it comes in. Each person's
// vote is kept under their own name, so two voting at the same moment both
// count.
(() => {
  const { T, h, open } = window.noodleos.toolkit;
  const mine = () => localStorage.getItem('noodleos-poll-voter') ?? (() => { const id = Math.random().toString(36).slice(2, 10); localStorage.setItem('noodleos-poll-voter', id); return id; })();
  window.noodleos.registerPlugin({
    name: 'Poll',
    icon: 'bx-bar-chart-alt-2',
    description: T('Put a question to the room: one vote each, changed at will, counted as it comes in.'),
    desktop: { group: 'Tools' },
    node: {
      output: { produces: 'json', type: 'poll.result' },
      run(_inputs, output, ui) {
        const { win, body } = open(ui, T('Poll'), 340, 400);
        const me = ui.me(), id = me?.user ?? mine(), name = me?.name ?? T('Someone');
        const poll = win.state('poll', null);          // { id, question, options }
        const voters = win.state('voters', []);        // who has a vote, by their id
        const votes = new Map();                       // their id → their vote's state: { poll, option, name }
        const voteOf = who => { if (!votes.has(who)) { const v = win.state('vote:' + who, null); v.subscribe(show); votes.set(who, v); } return votes.get(who); };
        function show() {
          const p = poll.get();
          // (Mine is listed as long as I have a vote: if two were first to vote at once, one's name was written over.)
          if (voteOf(id).get() && !voters.get().includes(id)) voters.set([...voters.get(), id]);
          // (The form is left alone while it's there: someone may be typing in it.)
          if (!p) { if (!body.querySelector('.poll-ask')) body.replaceChildren(asking()); return; }
          const cast = voters.get().map(who => voteOf(who).get()).filter(v => v && v.poll === p.id);
          const counts = p.options.map((_, n) => cast.filter(v => v.option === n)), most = Math.max(1, ...counts.map(c => c.length)), my = voteOf(id).get();
          body.replaceChildren(
            h('div', { class: 'poll-question', style: 'font-weight:600;font-size:15px' }, p.question),
            h('div', { class: 'tl-grow', style: 'display:flex;flex-direction:column;gap:6px;overflow:auto' }, ...p.options.map((option, n) =>
              h('button', { 'data-option': option, 'data-votes': counts[n].length, 'aria-pressed': String(my?.poll === p.id && my.option === n), title: counts[n].map(v => v.name).join(', '),
                style: `position:relative;display:flex;gap:10px;padding:8px 10px;border-radius:8px;overflow:hidden;text-align:left;cursor:pointer;font:inherit;color:inherit;background:var(--background2);border:1px solid ${my?.poll === p.id && my.option === n ? 'var(--primary)' : 'var(--border)'}`,
                onclick: () => { voteOf(id).set({ poll: p.id, option: n, name }); show(); } },
                h('span', { style: `position:absolute;inset:0 auto 0 0;width:${counts[n].length / most * 100}%;background:color-mix(in srgb, var(--primary) 25%, transparent)` }),
                h('span', { style: 'position:relative;flex:1;overflow-wrap:anywhere' }, option), h('b', { style: 'position:relative' }, String(counts[n].length))))),
            h('div', { class: 'tl-row' }, h('span', { class: 'tl-muted tl-grow' }, T('{n} voted', { n: cast.length })), h('button', { class: 'btn btn-sm', onclick: () => { poll.set(null); show(); } }, T('New poll'))));
          output.emit({ kind: 'json', value: { question: p.question, results: p.options.map((option, n) => ({ option, votes: counts[n].length })) } });
        }
        function asking() {
          const question = h('input', { type: 'text', placeholder: T('The question'), 'aria-label': T('The question') });
          const options = h('textarea', { class: 'tl-grow', placeholder: T('The answers, one a line'), 'aria-label': T('The answers') });
          return h('div', { class: 'poll-ask', style: 'display:flex;flex-direction:column;gap:10px;height:100%' }, question, options,
            h('button', { class: 'btn btn-accent', onclick: () => {
              const list = options.value.split('\n').map(s => s.trim()).filter(Boolean);
              if (!question.value.trim() || list.length < 2) { ui.notify(T('A question and two answers at least.'), 'error'); return; }
              poll.set({ id: Math.random().toString(36).slice(2, 10), question: question.value.trim(), options: list });
              show();
            } }, T('Ask the room')));
        }
        poll.subscribe(show); voters.subscribe(show);
        show();
        win.show();
      },
    },
  });
})();
