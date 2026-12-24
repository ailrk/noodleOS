// Find duplicates: files under a folder that are the same, byte for byte.
// Files of one size are read and hashed (SHA-256); those with one hash are a
// group. Pick the copies you don't want and delete them: one of each group
// is always left.
(() => {
  const { T, h, open } = window.noodleos.toolkit;
  const F = window.noodleos.files;
  const hex = buffer => [...new Uint8Array(buffer)].map(b => b.toString(16).padStart(2, '0')).join('');
  async function run(folder, ui) {
    if (!folder.targetId) { ui.notify(T('Open a folder first.'), 'error'); return; }
    const { win, body } = open(ui, T('Find duplicates'), 620, 520);
    const list = h('div', { class: 'tl-grow', style: 'overflow:auto;display:flex;flex-direction:column;gap:10px' }), says = h('span', { class: 'tl-muted tl-grow' });
    const remove = h('button', { class: 'btn btn-urgent', disabled: true }, T('Delete the ticked'));
    body.append(list, h('div', { class: 'tl-row' }, says, remove));
    win.show();
    try {
      const bySize = new Map();
      let seen = 0;
      await F.walk(folder.targetId, folder.filePath, f => { if (f.size) { bySize.set(f.size, [...(bySize.get(f.size) ?? []), f]); } says.textContent = T('{n} files seen', { n: ++seen }); });
      const maybe = [...bySize.values()].filter(g => g.length > 1).flat();
      const byHash = new Map();
      let read = 0;
      for (const f of maybe) {
        says.textContent = T('Comparing {n} of {all}…', { n: ++read, all: maybe.length });
        const sum = hex(await crypto.subtle.digest('SHA-256', await F.read(folder.targetId, f.path)));
        byHash.set(sum, [...(byHash.get(sum) ?? []), f]);
      }
      const groups = [...byHash.values()].filter(g => g.length > 1).sort((a, b) => b[0].size * (b.length - 1) - a[0].size * (a.length - 1));
      const boxes = [];
      const count = () => { remove.disabled = !boxes.some(b => b.checked); };
      list.replaceChildren(...groups.map((group, g) => h('div', { class: 'tl-card', 'data-group': g },
        h('div', { class: 'tl-muted', style: 'margin-bottom:4px' }, T('{n} copies, {size} each', { n: group.length, size: F.size(group[0].size) })),
        ...group.map((f, n) => {
          // (All but the first start ticked: the one that's kept.)
          const box = h('input', { type: 'checkbox', checked: n > 0 || null, 'data-path': f.path, 'data-group': g, onchange: () => {
            const same = boxes.filter(b => b.dataset.group === String(g));
            if (same.every(b => b.checked)) { box.checked = false; ui.notify(T('One copy of each is kept.')); }
            count();
          } });
          boxes.push(box);
          return h('label', { class: 'tl-row', style: 'flex-wrap:nowrap;gap:6px;padding:2px 0' }, box, h('span', { style: 'overflow-wrap:anywhere' }, F.plain(f.path)));
        }))));
      const spare = groups.reduce((n, g) => n + g[0].size * (g.length - 1), 0);
      says.textContent = groups.length ? T('{n} groups. Deleting the extra copies frees {size}.', { n: groups.length, size: F.size(spare) }) : T('No duplicates among {n} files.', { n: seen });
      count();
      remove.onclick = async () => {
        const gone = boxes.filter(b => b.checked).map(b => b.dataset.path);
        if (!confirm(T('Delete {n} files?', { n: gone.length }))) return;
        remove.disabled = true;
        try { await F.remove(folder.targetId, gone); ui.notify(T('Deleted {n} files.', { n: gone.length })); win.close(); }
        catch (e) { ui.notify(e.message, 'error'); }
        ui.refresh();
      };
    } catch (e) { list.replaceChildren(h('div', { style: 'color:var(--danger)' }, e.message)); }
  }
  window.noodleos.registerPlugin({
    name: 'Find duplicates',
    icon: 'bx-copy-alt',
    description: T('Files under a folder that are the same, byte for byte. Tick the copies you don\'t want and delete them; one of each is always kept.'),
    contextMenu: [{ mime: '', label: T('Find duplicates'), script: run }, { mime: 'inode/directory', label: T('Find duplicates'), script: run }],
  });
})();
