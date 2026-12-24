// Notebook: cells of JavaScript and of Markdown, each code cell with what it
// made shown under it. For working something out on your files a step at a
// time. Saved as a file (.jsnb); the room has the same cells, and each
// person runs them for themselves.
//
// In a cell: `print(…)` writes a line; what the cell's last expression is
// (or what it returns) is shown: a list of objects as a table, an element as
// itself, anything else as JSON. `scope` is an object the cells share
// (`scope.rows = …` in one, used in the next); a name declared with `var`
// or `function` isn't seen by the next cell. `files` reads and writes the
// storage (see "Working with files" in the plugins page), `folder` is the
// folder the file view shows, and `await` works.
//
// A cell's code runs in the page, as you: as a plugin's does. Read a
// notebook someone gave you before running it.
(() => {
  const { T, h, open } = window.noodleos.toolkit;
  const F = window.noodleos.files, V = window.noodleos.viewers;
  const AsyncFunction = (async () => {}).constructor;
  /** A cell's code, run: { printed: [lines], value } (or `error`). */
  async function ran(source, given) {
    const printed = [], names = ['scope', 'print', 'files', 'folder'];
    const args = [given.scope, (...what) => printed.push(what.map(w => typeof w === 'string' ? w : JSON.stringify(w)).join(' ')), given.files, given.folder];
    try {
      // (As one expression if it is one, so that what it comes to is shown; else as statements, which may `return`.)
      let run;
      try { run = new AsyncFunction(...names, `return (${source.trim().replace(/;+\s*$/, '')}\n)`); } catch { run = new AsyncFunction(...names, source); }
      return { printed, value: await run(...args) };
    } catch (error) { return { printed, error }; }
  }
  /** A notebook file's cells; and cells as the file. */
  const cellsOf = text => { const said = JSON.parse(text); if (!Array.isArray(said.cells)) throw new Error(T("This isn't a notebook.")); return said.cells.map(c => ({ kind: c.kind === 'text' ? 'text' : 'code', source: String(c.source ?? '') })); };
  const fileOf = cells => JSON.stringify({ noodleos: 'notebook', cells: cells.map(({ kind, source }) => ({ kind, source })) }, null, 2) + '\n';
  window.noodleosNotebook = { ran, cellsOf, fileOf };

  /** What a cell made, to look at. */
  function shown(value) {
    if (value === undefined) return null;
    if (value instanceof Node) return value;
    if (Array.isArray(value) && value.length && value.every(v => v && typeof v === 'object' && !Array.isArray(v))) {
      const keys = [...new Set(value.flatMap(Object.keys))], cell = v => v !== null && typeof v === 'object' ? JSON.stringify(v) : String(v ?? '');
      return h('div', { style: 'overflow:auto; max-height:260px' }, h('table', { class: 'tl-mono', style: 'border-collapse:collapse; font-size:12px' },
        h('tr', {}, ...keys.map(k => h('th', { style: 'text-align:left; padding:2px 10px 2px 0; border-bottom:1px solid var(--border)' }, k))),
        ...value.slice(0, 200).map(row => h('tr', {}, ...keys.map(k => h('td', { style: 'padding:2px 10px 2px 0' }, cell(row[k])))))),
        value.length > 200 ? h('div', { class: 'tl-muted' }, T('The first 200 of {n}.', { n: value.length })) : '');
    }
    let text; try { text = typeof value === 'string' ? value : JSON.stringify(value, null, 2) ?? String(value); } catch { text = String(value); }
    return h('pre', { class: 'tl-mono', style: 'margin:0; white-space:pre-wrap; max-height:260px; overflow:auto' }, text.length > 20000 ? text.slice(0, 20000) + '\n…' : text);
  }

  let asked = null;
  window.noodleos.registerPlugin({
    name: 'Notebook',
    icon: 'bx-notepad',
    description: T('Cells of JavaScript with what each made shown under it, and Markdown between: for working on your files a step at a time. Saved as a file.'),
    desktop: { group: 'Data' },
    viewer: [{ mime: 'application/x-noodleos-notebook', ext: ['jsnb'], script: (file, ui) => { asked = { target: file.targetId, path: file.filePath, name: file.fileName }; ui.spawn('Notebook'); } }],
    node: {
      output: { produces: 'json' },
      run(_inputs, output, ui) {
        const { win, body } = open(ui, T('Notebook'), 720, 560);
        // Each cell is its own value (two people writing two cells both keep theirs), in the order of `order`.
        const order = win.state('order', []), file = win.state('file', null);
        const cells = new Map(), views = new Map(), scope = {};
        const cellOf = id => { if (!cells.has(id)) { const c = win.state('cell:' + id, null); c.subscribe(draw); cells.set(id, c); } return cells.get(id); };
        const list = h('div', { class: 'tl-grow', style: 'display:flex; flex-direction:column; gap:10px; overflow:auto; min-height:0; padding-right:4px' }), says = h('span', { class: 'tl-muted tl-grow notebook-says' });
        const add = (kind, after, source = '') => { const id = Math.random().toString(36).slice(2, 10), now = [...order.get()]; cellOf(id).set({ kind, source }); now.splice(after === undefined ? now.length : now.indexOf(after) + 1, 0, id); order.set(now); draw(); return id; };
        async function run(id) {
          const view = views.get(id), cell = cellOf(id).get();
          if (!view || cell?.kind !== 'code') return;
          view.out.replaceChildren(h('span', { class: 'tl-muted' }, T('Running…')));
          const here = ui.folder(), made = await ran(cell.source, { scope, files: F, folder: here ? { target: here.targetId, path: here.path } : null });
          view.out.replaceChildren(...made.printed.map(line => h('div', { class: 'tl-mono', style: 'white-space:pre-wrap' }, line)),
            made.error ? h('div', { class: 'tl-mono', style: 'color:#d93025; white-space:pre-wrap' }, String(made.error)) : shown(made.value) ?? '');
          view.out.dataset.ran = made.error ? 'error' : 'ok';
          if (!made.error && made.value !== undefined && !(made.value instanceof Node)) try { output.emit({ kind: 'json', value: JSON.parse(JSON.stringify(made.value)) }); } catch { /* not something to pass on */ }
        }
        function draw() {
          const ids = order.get().filter(id => cellOf(id).get());
          for (const [id, view] of views) if (!ids.includes(id)) { view.root.remove(); views.delete(id); }
          ids.forEach((id, n) => {
            const cell = cellOf(id).get();
            let view = views.get(id);
            if (!view) {
              const area = h('textarea', { class: 'tl-mono', spellcheck: 'false', 'aria-label': cell.kind === 'code' ? T('Code') : T('Markdown'), style: 'width:100%; resize:vertical; font-size:12.5px; line-height:1.45' });
              const out = h('div', { class: 'notebook-out', style: 'padding:6px 2px 0; font-size:12.5px' }), read = h('div', { class: 'notebook-read', style: 'padding:2px' });
              const fit = () => { area.style.height = 'auto'; area.style.height = Math.min(360, Math.max(38, area.scrollHeight + 2)) + 'px'; };
              area.addEventListener('input', () => { cellOf(id).set({ ...cellOf(id).get(), source: area.value }); fit(); if (cellOf(id).get().kind === 'text') read.replaceChildren(...V.markdown(area.value, { filePath: '', targetId: '' })); });
              area.addEventListener('keydown', e => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey || e.shiftKey)) { e.preventDefault(); cell.kind === 'code' ? run(id) : area.blur(); }
                if (e.key === 'Tab' && !e.shiftKey) { e.preventDefault(); area.setRangeText('  ', area.selectionStart, area.selectionEnd, 'end'); area.dispatchEvent(new Event('input')); }
              });
              const button = (icon, title, go) => h('button', { class: 'btn btn-icon btn-sm', title, 'aria-label': title, onclick: go }, h('i', { class: 'bx ' + icon }));
              const tools = h('div', { style: 'display:flex; flex-direction:column; gap:2px; flex:none' },
                cell.kind === 'code' ? button('bx-play', T('Run (Ctrl+Enter)'), () => run(id)) : '',
                button('bx-up-arrow-alt', T('Move up'), () => { const now = [...order.get()], at = now.indexOf(id); if (at > 0) { now.splice(at, 1); now.splice(at - 1, 0, id); order.set(now); draw(); } }),
                button('bx-x', T('Take away'), () => { cellOf(id).set(null); order.set(order.get().filter(x => x !== id)); draw(); }));
              // (Markdown reads as its page until it's clicked to write.)
              if (cell.kind === 'text') { area.addEventListener('blur', () => { if (area.value.trim()) { area.style.display = 'none'; read.style.display = ''; } }); read.addEventListener('click', () => { read.style.display = 'none'; area.style.display = ''; fit(); area.focus(); }); }
              view = { root: h('div', { class: 'notebook-cell', 'data-kind': cell.kind, style: 'display:flex; gap:6px' }, h('div', { style: 'flex:1; min-width:0' }, area, cell.kind === 'text' ? read : out), tools), area, out, read, fit };
              views.set(id, view);
              area.value = cell.source;
              if (cell.kind === 'text') { read.replaceChildren(...V.markdown(cell.source, { filePath: '', targetId: '' })); if (cell.source.trim()) area.style.display = 'none'; else read.style.display = 'none'; }
            } else if (document.activeElement !== view.area && view.area.value !== cell.source) { view.area.value = cell.source; if (cell.kind === 'text') view.read.replaceChildren(...V.markdown(cell.source, { filePath: '', targetId: '' })); }
            if (list.children[n] !== view.root) list.insertBefore(view.root, list.children[n] ?? null);
            view.fit();
          });
          says.textContent = file.get()?.name ?? T('Not a file yet.');
        }
        const runAll = async () => { for (const id of order.get()) await run(id); says.dataset.ran = 'all'; };
        const save = async () => {
          try {
            let at = file.get();
            if (!at) { const here = ui.folder(); if (!here) { ui.notify(T('Open a folder in the file view to save into.'), 'error'); return; } at = { target: here.targetId, path: F.join(here.path, 'notebook.jsnb'), name: 'notebook.jsnb' }; file.set(at); }
            await F.write(at.target, at.path, fileOf(order.get().map(id => cellOf(id).get()).filter(Boolean)));
            ui.notify(T('Saved "{name}".', { name: at.name })); says.dataset.saved = at.name; ui.refresh(); draw();
          } catch (e) { ui.notify(T("That couldn't be saved: {why}", { why: e.message }), 'error'); }
        };
        order.subscribe(draw); file.subscribe(draw);
        body.append(list, h('div', { class: 'tl-row' }, says,
          h('button', { class: 'btn btn-sm', onclick: () => add('code') }, '+ ', T('Code')), h('button', { class: 'btn btn-sm', onclick: () => add('text') }, '+ ', T('Text')),
          h('button', { class: 'btn btn-sm', onclick: runAll }, h('i', { class: 'bx bx-fast-forward' }), ' ', T('Run all')), h('button', { class: 'btn btn-sm btn-accent', onclick: save }, h('i', { class: 'bx bx-save' }), ' ', T('Save'))));
        win.show();
        if (asked) {
          const want = asked; asked = null;
          F.read(want.target, want.path).then(bytes => { for (const id of order.get()) cellOf(id).set(null); order.set([]); for (const c of cellsOf(new TextDecoder().decode(bytes))) add(c.kind, undefined, c.source); file.set(want); draw(); })
            .catch(e => ui.notify(T("That notebook couldn't be read: {why}", { why: e.message }), 'error'));
        } else if (!order.get().length) add('code'); else draw();
      },
    },
  });
})();
