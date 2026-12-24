// Checklist: a list of things to do that a room shares. Anyone adds, ticks
// and removes, at the same time: the list is kept as text several people edit
// at once (a line each, "[ ] milk" or "[x] milk"), so nobody's change is lost.
// Its output is that text, for a window that takes text (Save, a note).
(() => {
  const { T, h, open } = window.noodleos.toolkit;
  window.noodleos.registerPlugin({
    name: 'Checklist',
    icon: 'bx-list-check',
    description: T('A to-do list a room shares: add, tick and remove at the same time, on every device.'),
    desktop: { group: 'Tools' },
    node: {
      output: { produces: 'text' },
      run(_inputs, output, ui) {
        const { win, body } = open(ui, T('Checklist'), 320, 400);
        const text = win.text('list');
        const rows = h('div', { class: 'tl-grow', style: 'overflow:auto;display:flex;flex-direction:column;gap:2px' });
        const add = h('input', { type: 'text', class: 'tl-grow', placeholder: T('Add something…'), 'aria-label': T('Add something') });
        const says = h('span', { class: 'tl-muted' });
        const lines = () => text.get().split('\n').filter(l => /^\[[ x]\] /.test(l));
        const write = list => { text.set(list.join('\n')); show(); output.emit({ kind: 'text', value: text.get() }); };
        function show() {
          const list = lines();
          rows.replaceChildren(...list.map((line, n) => {
            const done = line[1] === 'x';
            return h('label', { class: 'tl-row', 'data-item': line.slice(4), 'data-done': String(done), style: 'flex-wrap:nowrap;gap:8px;padding:5px 6px;border-radius:6px;background:var(--background2)' },
              h('input', { type: 'checkbox', checked: done || null, onchange: () => { const now = lines(); now[n] = (done ? '[ ] ' : '[x] ') + line.slice(4); write(now); } }),
              h('span', { class: 'tl-grow', style: `overflow-wrap:anywhere;${done ? 'text-decoration:line-through;opacity:.55' : ''}` }, line.slice(4)),
              h('button', { class: 'btn btn-icon btn-sm', title: T('Remove'), 'aria-label': T('Remove'), onclick: e => { e.preventDefault(); const now = lines(); now.splice(n, 1); write(now); } }, h('i', { class: 'bx bx-x' })));
          }));
          says.textContent = list.length ? T('{done} of {all} done', { done: list.filter(l => l[1] === 'x').length, all: list.length }) : T('Nothing to do yet.');
        }
        const put = () => { const what = add.value.replace(/\n/g, ' ').trim(); if (what) { write([...lines(), '[ ] ' + what]); add.value = ''; } };
        add.addEventListener('keydown', e => { if (e.key === 'Enter') put(); });
        text.subscribe(show);
        body.append(rows, h('div', { class: 'tl-row', style: 'flex-wrap:nowrap' }, add, h('button', { class: 'btn btn-sm btn-accent', onclick: put }, T('Add'))), says);
        show();
        win.show();
      },
    },
  });
})();
