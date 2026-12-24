// JSON tools: one window for the three things done to JSON all day.
//
//   Query     a path into it ("users[*].name", "items[0].price", "*.id")
//   Compare   against a second one: what was added, removed and changed
//   Table     a list of objects as CSV, and a CSV file as a list of objects
//
// Cable a JSON or CSV file, JSON or text into "a" (and a second into "b" to
// compare), or paste. What it makes goes out of its output as JSON, and
// Save writes it to a file.
(() => {
  const { T, h, open } = window.noodleos.toolkit;
  const F = window.noodleos.files, V = window.noodleos.viewers;
  /**
   * What's at a path: names and numbers joined by dots or in brackets, "*" for every item of a list or value of an
   * object. One value where the path has no "*", else the list of them.
   */
  function query(value, path) {
    const steps = path.trim().replace(/^\$\.?/, '').split(/\.|\[|\]/).map(p => p.trim().replace(/^["']|["']$/g, '')).filter(p => p !== '');
    let found = [value];
    for (const step of steps) found = found.flatMap(v => v === null || typeof v !== 'object' ? [] : step === '*' ? Object.values(v) : step in v ? [v[step]] : []);
    return steps.includes('*') ? found : found[0];
  }
  /** How `b` differs from `a`: [{ path, was, now }] (`was` missing: added; `now` missing: removed). */
  function differences(a, b, path = '') {
    const both = v => v !== null && typeof v === 'object';
    if (!both(a) || !both(b) || Array.isArray(a) !== Array.isArray(b)) return JSON.stringify(a) === JSON.stringify(b) ? [] : [{ path: path || '(all of it)', was: a, now: b }];
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap(key => {
      const at = Array.isArray(a) ? `${path}[${key}]` : path ? `${path}.${key}` : key;
      return !(key in a) ? [{ path: at, now: b[key] }] : !(key in b) ? [{ path: at, was: a[key] }] : differences(a[key], b[key], at);
    });
  }
  /** A list of objects as rows, the first their keys; a value that is itself a list or object is written as JSON. */
  function toRows(list) {
    const items = Array.isArray(list) ? list : [list], keys = [...new Set(items.flatMap(o => o && typeof o === 'object' ? Object.keys(o) : ['value']))];
    return [keys, ...items.map(o => keys.map(k => { const v = o && typeof o === 'object' ? o[k] : k === 'value' ? o : undefined; return v !== null && typeof v === 'object' ? JSON.stringify(v) : v ?? ''; }))];
  }
  /** Rows (the first: the names) as a list of objects; what reads as a number, true, false or null is one. */
  const fromRows = ([head, ...rows]) => rows.map(r => Object.fromEntries(head.map((k, i) => { const v = String(r[i] ?? '').trim(); return [k, v !== '' && isFinite(v) ? Number(v) : v === 'true' ? true : v === 'false' ? false : v === 'null' ? null : v]; })));
  window.noodleosJson = { query, differences, toRows, fromRows };

  window.noodleos.registerPlugin({
    name: 'JSON tools',
    icon: 'bx-code-curly',
    description: T('Query JSON by a path, compare two, and turn a list of objects into CSV or a CSV into JSON.'),
    desktop: { group: 'Data' },
    node: {
      inputs: [{ name: 'a', accepts: ['file', 'json', 'text'] }, { name: 'b', accepts: ['file', 'json', 'text'] }],
      output: { produces: 'json' },
      run(inputs, output, ui) {
        const { win, body } = open(ui, T('JSON tools'), 700, 520);
        const mode = win.state('mode', 'query'), path = win.state('path', '');
        const sides = { a: h('textarea', { 'aria-label': 'a', placeholder: T('JSON (or CSV) here, pasted or cabled into "a"'), spellcheck: 'false', class: 'tl-mono tl-grow', style: 'height:100%' }),
          b: h('textarea', { 'aria-label': 'b', placeholder: T('A second, to compare with'), spellcheck: 'false', class: 'tl-mono tl-grow', style: 'height:100%' }) };
        const where = h('input', { type: 'text', class: 'tl-grow tl-mono', placeholder: 'users[*].name', 'aria-label': T('Path') });
        const out = h('pre', { class: 'tl-card tl-mono tl-grow json-out', style: 'overflow:auto; margin:0; padding:8px 10px; white-space:pre-wrap; min-height:0' });
        const pick = h('select', { 'aria-label': T('What to do') }, h('option', { value: 'query' }, T('Query')), h('option', { value: 'compare' }, T('Compare')), h('option', { value: 'csv' }, T('As CSV')), h('option', { value: 'json' }, T('CSV as JSON')));
        let made = null;          // { text, name } of what would be saved
        const read = text => { const t = text.trim(); return t === '' ? undefined : /^[[{"\d-]|^(true|false|null)$/.test(t) ? JSON.parse(t) : fromRows(V.parseCsv(t)); };
        function work() {
          pick.value = mode.get(); where.style.display = mode.get() === 'query' ? '' : 'none'; sides.b.style.display = mode.get() === 'compare' ? '' : 'none';
          if (document.activeElement !== where) where.value = path.get();
          try {
            const a = mode.get() === 'json' ? (sides.a.value.trim() ? fromRows(V.parseCsv(sides.a.value)) : undefined) : read(sides.a.value);
            if (a === undefined) { out.textContent = ''; made = null; return; }
            if (mode.get() === 'compare') {
              const b = read(sides.b.value), found = b === undefined ? [] : differences(a, b), show = v => JSON.stringify(v);
              out.textContent = b === undefined ? T('Cable or paste the second one.') : found.length ? found.map(d => !('was' in d) ? `+ ${d.path}: ${show(d.now)}` : !('now' in d) ? `− ${d.path}: ${show(d.was)}` : `≠ ${d.path}: ${show(d.was)} → ${show(d.now)}`).join('\n') : T('They are the same.');
              made = { text: out.textContent, name: 'differences.txt' };
              output.emit({ kind: 'json', value: found });
            } else if (mode.get() === 'csv') {
              out.textContent = V.writeCsv(toRows(a)); made = { text: out.textContent, name: 'table.csv' };
              output.emit({ kind: 'text', value: out.textContent });
            } else {
              const found = mode.get() === 'query' && where.value.trim() ? query(a, where.value) : a;
              out.textContent = found === undefined ? T('Nothing is at that path.') : JSON.stringify(found, null, 2);
              made = found === undefined ? null : { text: JSON.stringify(found, null, 2), name: 'result.json' };
              if (found !== undefined) output.emit({ kind: 'json', value: found });
            }
            out.dataset.done = mode.get();
          } catch (e) { out.textContent = e.message; made = null; }
        }
        async function take(side, data) {
          try {
            sides[side].value = data.kind === 'json' ? JSON.stringify(data.value, null, 2) : data.kind === 'text' ? String(data.value)
              : new TextDecoder().decode(data.value.target ? await F.read(data.value.target, data.value.path) : new Uint8Array(await (await fetch(data.value.url)).arrayBuffer()));
            work();
          } catch (e) { ui.notify(e.message, 'error'); }
        }
        inputs.on('a', async data => { await take('a', data); return null; });
        inputs.on('b', async data => { await take('b', data); return null; });
        for (const side of Object.values(sides)) side.addEventListener('input', work);
        where.addEventListener('input', () => { path.set(where.value); work(); });
        pick.onchange = () => { mode.set(pick.value); work(); };
        mode.subscribe(work); path.subscribe(work);
        const save = h('button', { class: 'btn btn-sm' }, h('i', { class: 'bx bx-save' }), ' ', T('Save'));
        save.onclick = async () => {
          const here = ui.folder();
          if (!made || !here) { ui.notify(made ? T('Open a folder in the file view to save into.') : T('There is nothing to save yet.'), 'error'); return; }
          try { await F.write(here.targetId, F.join(here.path, made.name), made.text); ui.notify(T('Saved "{name}".', { name: made.name })); out.dataset.saved = made.name; ui.refresh(); }
          catch (e) { ui.notify(e.message, 'error'); }
        };
        body.append(h('div', { class: 'tl-row' }, pick, where, save), h('div', { style: 'display:flex; gap:8px; height:36%; min-height:90px' }, sides.a, sides.b), out);
        work();
        win.show();
      },
    },
  });
})();
