// Compare and mirror: two folders side by side, on one storage or on two:
// what's only in the first, only in the second, and in both but not the
// same. Then, if you say so, what the second lacks or has differently is
// copied to it from the first. Nothing is ever removed.
//
// Files are told apart by their size; with "Read them too", by what's in
// them as well (slower: both are read).
(() => {
  const { T, h, open } = window.noodleos.toolkit;
  const F = window.noodleos.files;
  /** What differs: `first` and `second` are each folder's files by their path from it ({ size, … }). */
  function differences(first, second, same = (a, b) => a.size === b.size) {
    const out = { onlyFirst: [], onlySecond: [], differ: [], alike: 0 };
    for (const [path, a] of first) { const b = second.get(path); if (!b) out.onlyFirst.push(path); else if (same(a, b)) out.alike++; else out.differ.push(path); }
    for (const path of second.keys()) if (!first.has(path)) out.onlySecond.push(path);
    for (const list of [out.onlyFirst, out.onlySecond, out.differ]) list.sort();
    return out;
  }
  window.noodleosCompareFolders = { differences };
  /** A folder's files, all under it, by their path from it. */
  async function filesOf(side) {
    const found = new Map(), from = F.plain(side.path);
    await F.walk(side.targetId, side.path, f => found.set(F.plain(f.path).slice(from ? from.length + 1 : 0), f));
    return found;
  }
  window.noodleos.registerPlugin({
    name: 'Compare and mirror',
    icon: 'bx-git-compare',
    description: T('Two folders side by side, on one storage or two: what each has that the other lacks, and what differs. Then copy what\'s missing or changed from the first to the second. Nothing is removed.'),
    desktop: { group: 'Organise' },
    node: {
      run(_inputs, _output, ui) {
        const { win, body } = open(ui, T('Compare and mirror'), 620, 520);
        const sides = win.state('sides', [null, null]), deep = win.state('deep', false);
        const list = h('div', { class: 'tl-grow tl-card compare-list', style: 'overflow:auto; padding:6px 0; font-size:12px' }), says = h('span', { class: 'tl-muted tl-grow compare-says' });
        const mirror = h('button', { class: 'btn btn-accent', disabled: true }, T('Copy to the second →'));
        let found = null, first = null;
        const choose = n => h('button', { class: 'btn btn-sm', 'data-side': n, onclick: () => { const here = ui.folder(); if (!here) { ui.notify(T('Open the folder in the file view first.'), 'error'); return; } const now = [...sides.get()]; now[n] = here; sides.set(now); show(); } }, T('Use the folder shown'));
        const names = [h('strong', { class: 'tl-grow' }), h('strong', { class: 'tl-grow' })];
        function show() { sides.get().forEach((s, n) => { names[n].textContent = s ? s.name || T('the top') : n ? T('The second folder') : T('The first folder'); }); compare.disabled = !sides.get().every(Boolean); }
        const compare = h('button', { class: 'btn', onclick: async () => {
          const [a, b] = sides.get();
          says.textContent = T('Reading both…'); mirror.disabled = true;
          try {
            first = await filesOf(a);
            const second = await filesOf(b);
            const sum = async (side, f) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await F.read(side.targetId, f.path)))].join(',');
            found = differences(first, second);
            if (deep.get()) {
              // (Of those of one size: read, and told apart by what's in them.)
              const maybe = [...first.keys()].filter(p => second.has(p) && first.get(p).size === second.get(p).size);
              for (const p of maybe) if (await sum(a, first.get(p)) !== await sum(b, second.get(p))) { found.differ.push(p); found.alike--; }
              found.differ.sort();
            }
            const row = (mark, path, colour) => h('div', { 'data-diff': mark + ' ' + path, style: `padding:1px 12px; font-family:ui-monospace,monospace; ${colour}` }, `${mark} ${path}`);
            list.replaceChildren(...found.onlyFirst.map(p => row('+', p, 'color:#22a06b')), ...found.differ.map(p => row('≠', p, 'color:#e8871e')), ...found.onlySecond.map(p => row('−', p, 'color:var(--muted)')));
            says.textContent = T('{a} only in the first, {d} differ, {b} only in the second, {s} the same.', { a: found.onlyFirst.length, d: found.differ.length, b: found.onlySecond.length, s: found.alike });
            says.dataset.done = 'true';
            mirror.disabled = found.onlyFirst.length + found.differ.length === 0;
          } catch (e) { says.textContent = e.message; }
        } }, T('Compare'));
        mirror.onclick = async () => {
          const [a, b] = sides.get(), copy = [...found.onlyFirst, ...found.differ];
          if (!confirm(T('Copy {n} files into "{name}"? Those that differ there are written over.', { n: copy.length, name: b.name || T('the top') }))) return;
          mirror.disabled = true;
          let done = 0;
          try {
            for (const path of copy) {
              says.textContent = T('{n} of {all}: {path}', { n: done + 1, all: copy.length, path });
              const parts = path.split('/'); parts.pop();
              if (parts.length) await F.folder(b.targetId, F.join(b.path, ...parts));
              await F.write(b.targetId, F.join(b.path, ...path.split('/')), await F.read(a.targetId, first.get(path).path));
              done++;
            }
            says.textContent = T('Copied {n} files.', { n: done }); says.dataset.copied = String(done);
            ui.refresh();
          } catch (e) { says.textContent = T('Stopped after {n}: {why}', { n: done, why: e.message }); }
        };
        const read = h('input', { type: 'checkbox', onchange: () => deep.set(read.checked) });
        deep.subscribe(() => { read.checked = deep.get(); }); sides.subscribe(show);
        body.append(h('div', { class: 'tl-row' }, names[0], choose(0)), h('div', { class: 'tl-row' }, names[1], choose(1)),
          h('div', { class: 'tl-row' }, compare, h('label', { class: 'tl-row', style: 'gap:4px' }, read, T('Read them too')), h('span', { class: 'tl-grow' }), mirror), list, says);
        show();
        win.show();
      },
    },
  });
})();
