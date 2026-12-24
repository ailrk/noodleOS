// Stars and tags: files marked, to find again. "Star" in a file's menu puts
// it on the list, in whichever storage it is; in the Stars window each gets
// tags ("tax 2026"), the list narrows to what you type or the tag you click,
// and a click on a file opens it. The list is the room's: everyone in it
// has the same while the window is open. It's kept in this browser too, so
// a closed window comes back with its stars. The files aren't touched.
(() => {
  const { T, h, open } = window.noodleos.toolkit;
  const F = window.noodleos.files;
  const KEPT = 'noodleos-stars';
  let asked = [], add = null;       // (`add`: the open window's, while there is one)
  const star = (file, ui) => { const f = { target: file.targetId, path: file.filePath, name: file.fileName, mime: file.mimeType ?? '' }; if (add) add(f); else { asked.push(f); ui.spawn('Stars'); } };
  window.noodleos.registerPlugin({
    name: 'Stars',
    icon: 'bx-star',
    description: T('Files marked to find again, with tags of your own, across every storage. "Star" in a file\'s menu adds one.'),
    desktop: { group: 'Organise' },
    contextMenu: ['application', 'text', 'image', 'video', 'audio', 'font', 'model', 'inode/directory'].map(mime => ({ mime, label: T('Star'), script: star })),
    node: {
      output: { produces: 'file' },
      run(_inputs, output, ui) {
        // One list for the workspace: a second window would only be the same one again.
        const { win, body } = open(ui, T('Stars'), 440, 460);
        // Each star is its own value (two people starring at once both keep theirs), found by an index of their keys.
        const keys = win.state('keys', []);
        const stars = new Map();
        const starOf = key => { if (!stars.has(key)) { const s = win.state('star:' + key, null); s.subscribe(show); stars.set(key, s); } return stars.get(key); };
        const keyOf = f => f.target + ':' + f.path;
        const narrow = h('input', { type: 'search', placeholder: T('Narrow by name or tag'), 'aria-label': T('Narrow') });
        const list = h('div', { class: 'tl-grow', style: 'display:flex; flex-direction:column; gap:4px; overflow:auto' }), tagsBar = h('div', { class: 'tl-row', style: 'gap:4px; flex-wrap:wrap' });
        add = f => {
          const key = keyOf(f);
          if (!starOf(key).get()) starOf(key).set({ ...f, tags: [] });
          if (!keys.get().includes(key)) keys.set([...keys.get(), key]);
          show();
        };
        const before = win.onClose; win.onClose = () => { add = null; before?.(); };
        function show() {
          const all = keys.get().map(key => ({ key, ...(starOf(key).get() ?? {}) })).filter(s => s.name), wanted = narrow.value.trim().toLowerCase();
          try { localStorage.setItem(KEPT, JSON.stringify(all.map(({ key, ...s }) => s))); } catch { /* full, or not allowed */ }
          const tags = [...new Set(all.flatMap(s => s.tags))].sort();
          tagsBar.replaceChildren(...tags.map(tag => h('button', { class: 'btn btn-sm' + (wanted === tag.toLowerCase() ? ' btn-accent' : ''), onclick: () => { narrow.value = wanted === tag.toLowerCase() ? '' : tag; show(); } }, '#' + tag)));
          const seen = all.filter(s => !wanted || s.name.toLowerCase().includes(wanted) || s.tags.some(t => t.toLowerCase().includes(wanted)));
          list.replaceChildren(...(seen.length ? seen.map(s => {
            const tag = h('input', { type: 'text', placeholder: T('+ tag'), 'aria-label': T('Add a tag to {name}', { name: s.name }), style: 'width:70px; flex:none' });
            tag.addEventListener('keydown', e => { if (e.key === 'Enter' && tag.value.trim()) { starOf(s.key).set({ ...starOf(s.key).get(), tags: [...new Set([...s.tags, tag.value.trim()])] }); show(); } });
            return h('div', { class: 'tl-card', 'data-star': s.name, style: 'padding:6px 8px; display:flex; gap:6px; align-items:center' },
              h('a', { href: '#', class: 'tl-grow', title: F.plain(s.path), style: 'overflow:hidden; text-overflow:ellipsis; white-space:nowrap',
                onclick: e => { e.preventDefault(); output.emit({ kind: 'file', value: { name: s.name, mime: s.mime, target: s.target, path: s.path, url: F.url(s.target, s.path) } }); ui.open('file', { targetId: s.target, path: s.path, name: s.name, mime: s.mime }); } }, s.name),
              ...s.tags.map(t => h('span', { class: 'tl-muted', 'data-tag': t, title: T('Take the tag off'), style: 'cursor:pointer; flex:none', onclick: () => { starOf(s.key).set({ ...starOf(s.key).get(), tags: s.tags.filter(x => x !== t) }); show(); } }, '#' + t)),
              tag, h('button', { class: 'btn btn-icon btn-sm', title: T('Take the star off'), 'aria-label': T('Take the star off'), onclick: () => { starOf(s.key).set(null); show(); } }, h('i', { class: 'bx bx-x' })));
          }) : [h('div', { class: 'tl-muted' }, all.length ? T('None of them has that.') : T('Nothing is starred yet: "Star" in a file\'s menu.'))]));
        }
        narrow.addEventListener('input', show); keys.subscribe(show);
        body.append(narrow, tagsBar, list);
        // (A new window starts from what this browser last had.)
        if (!keys.get().length) try { for (const s of JSON.parse(localStorage.getItem(KEPT) ?? '[]')) { starOf(keyOf(s)).set(s); keys.set([...keys.get(), keyOf(s)]); } } catch { /* nothing kept */ }
        for (const f of asked) add(f);
        asked = [];
        show();
        win.show();
      },
    },
  });
})();
