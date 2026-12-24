// Folder sizes: what takes the room in a folder. Each thing in it with the
// size of all that's under it, largest first; a click on a folder goes into
// it. It asks the storage for every folder below, so a deep one takes a while.
(() => {
  const { T, h, open } = window.noodleos.toolkit;
  const F = window.noodleos.files;
  async function run(folder, ui) {
    if (!folder.targetId) { ui.notify(T('Open a folder first.'), 'error'); return; }
    const { win, body } = open(ui, T('Folder sizes'), 560, 520);
    const crumbs = h('div', { class: 'tl-row', style: 'gap:2px' }), list = h('div', { class: 'tl-grow', style: 'overflow:auto;display:flex;flex-direction:column;gap:3px' }), says = h('div', { class: 'tl-muted' });
    body.append(crumbs, list, says);
    win.show();
    const sizes = new Map();          // a folder's path → { size, files } of all under it
    let looking = 0, seen = 0;
    /** Everything under a folder, added up; its folders are asked for a few at a time. */
    async function sizeOf(path) {
      if (sizes.has(path)) return sizes.get(path);
      const sum = { size: 0, files: 0 };
      const inside = await F.list(folder.targetId, path).catch(() => []);
      for (const f of inside.filter(f => !f.dir)) { sum.size += f.size ?? 0; sum.files++; }
      seen += sum.files;
      for (const f of inside.filter(f => f.dir)) { const under = await sizeOf(f.path); sum.size += under.size; sum.files += under.files; }
      sizes.set(path, sum);
      return sum;
    }
    async function show(path) {
      const mine = ++looking;
      const trail = [['', folder.fileName && !folder.filePath ? folder.fileName : T('Top')], ...F.plain(path).split('/').filter(Boolean).map((name, n, parts) => [F.path(parts.slice(0, n + 1).join('/')), name])];
      const from = trail.findIndex(([p]) => p === folder.filePath);
      crumbs.replaceChildren(...trail.slice(Math.max(0, from)).flatMap(([p, name], n) => [n ? h('span', { class: 'tl-muted' }, '›') : null,
        h('button', { class: 'btn btn-sm', onclick: () => show(p) }, name)]));
      list.replaceChildren(h('div', { class: 'tl-muted' }, T('Adding up…')));
      const tick = setInterval(() => { if (mine === looking) says.textContent = T('{n} files seen', { n: seen }); }, 300);
      try {
        const inside = await F.list(folder.targetId, path);
        const rows = [];
        for (const f of inside) rows.push({ file: f, ...(f.dir ? await sizeOf(f.path) : { size: f.size ?? 0, files: 1 }) });
        if (mine !== looking) return;
        rows.sort((a, b) => b.size - a.size);
        const most = Math.max(1, ...rows.map(r => r.size)), total = rows.reduce((n, r) => n + r.size, 0);
        list.replaceChildren(...rows.map(r => h('div', { 'data-name': r.file.name, title: r.file.dir ? T('{n} files', { n: r.files }) : '',
          style: `position:relative;display:flex;gap:10px;padding:6px 10px;border-radius:8px;overflow:hidden;background:var(--background2);cursor:${r.file.dir ? 'pointer' : 'default'}`,
          onclick: () => { if (r.file.dir) show(r.file.path); } },
          h('span', { style: `position:absolute;inset:0 auto 0 0;width:${r.size / most * 100}%;background:color-mix(in srgb, var(--primary) 28%, transparent)` }),
          h('i', { class: 'bx ' + (r.file.dir ? 'bxs-folder' : 'bx-file'), style: 'position:relative;flex:none;align-self:center' }),
          h('span', { style: 'position:relative;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap' }, r.file.name),
          h('span', { class: 'tl-mono', style: 'position:relative;flex:none' }, F.size(r.size)))));
        if (!rows.length) list.replaceChildren(h('div', { class: 'tl-muted' }, T('Nothing here.')));
        says.textContent = T('{size} in {n} files', { size: F.size(total), n: rows.reduce((n, r) => n + r.files, 0) });
      } catch (e) { list.replaceChildren(h('div', { style: 'color:var(--danger)' }, e.message)); }
      finally { clearInterval(tick); }
    }
    show(folder.filePath);
  }
  window.noodleos.registerPlugin({
    name: 'Folder sizes',
    icon: 'bx-pie-chart-alt-2',
    description: T('What takes the room in a folder: everything in it with the size of all that is under it, largest first.'),
    contextMenu: [{ mime: '', label: T('Folder sizes'), script: run }, { mime: 'inode/directory', label: T('Folder sizes'), script: run }],
  });
})();
