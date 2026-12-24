// File picker: a folder's files, to start a chain with. "Use the folder
// shown" lists it; a click on a file sends it down the cable to whatever
// takes a file (a filter, the music, pins, Save). Which file is picked is
// kept with the window, and sent again to a cable connected later.
(() => {
  const { T, h, open } = window.noodleos.toolkit;
  const F = window.noodleos.files;
  window.noodleos.registerPlugin({
    name: 'File picker',
    icon: 'bx-folder-open',
    description: T('Lists a folder and sends the file you click down its cable: the start of a chain.'),
    desktop: { group: 'Tools' },
    node: {
      output: { produces: 'file' },
      run(_inputs, output, ui) {
        const { win, body } = open(ui, T('File picker'), 320, 400);
        const at = win.state('at', null);            // { targetId, path, name }
        const picked = win.state('picked', null);    // { path, name, mime }
        const where = h('div', { class: 'picker-where', style: 'font-weight:600' });
        const rows = h('div', { class: 'tl-grow tl-card', style: 'overflow:auto;padding:4px' });
        const send = () => { const a = at.get(), p = picked.get(); if (a && p) output.emit({ kind: 'file', value: { ...p, target: a.targetId, url: F.url(a.targetId, p.path) } }); };
        async function show() {
          const a = at.get();
          where.textContent = a ? a.name || T('the top') : T('No folder chosen yet.');
          if (!a) { rows.replaceChildren(h('div', { class: 'tl-muted', style: 'padding:12px;text-align:center' }, T('Open a folder in the file view, then "Use the folder shown".'))); return; }
          try {
            const files = (await F.list(a.targetId, a.path)).filter(f => !f.dir).sort((x, y) => x.name.localeCompare(y.name, undefined, { numeric: true }));
            rows.replaceChildren(...(files.length ? files.map(f => h('div', { 'data-file': f.name, 'aria-current': String(picked.get()?.path === f.path),
              style: `padding:5px 8px;border-radius:6px;cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;${picked.get()?.path === f.path ? 'background:color-mix(in srgb, var(--primary) 25%, transparent);font-weight:600' : ''}`,
              onclick: () => { picked.set({ path: f.path, name: f.name, mime: f.mime }); send(); show(); } }, f.name)) : [h('div', { class: 'tl-muted', style: 'padding:12px' }, T('No files here.'))]));
          } catch (e) { rows.replaceChildren(h('div', { style: 'color:var(--danger);padding:8px' }, e.message)); }
        }
        const choose = h('button', { class: 'btn btn-sm' }, T('Use the folder shown'));
        choose.onclick = () => { const here = ui.folder(); if (here) { at.set(here); picked.set(null); show(); } else ui.notify(T('Open the folder in the file view first.'), 'error'); };
        at.subscribe(show); picked.subscribe(() => { send(); show(); });
        body.append(h('div', { class: 'tl-row' }, where, h('span', { class: 'tl-grow' }), choose), rows);
        show().then(send);
        win.show();
      },
    },
  });
})();
