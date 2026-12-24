// Large and old files: what could be cleared out. Everything under a folder,
// the largest first or the longest untouched first; tick what should go and
// delete it. Nothing goes without being ticked and confirmed.
(() => {
  const { T, h, open } = window.noodleos.toolkit;
  const F = window.noodleos.files;
  const MOST = 200;
  async function run(folder, ui) {
    if (!folder.targetId) { ui.notify(T('Open a folder first.'), 'error'); return; }
    const { win, body } = open(ui, T('Large and old files') + ': ' + (folder.fileName || T('the top')), 600, 500);
    const list = h('div', { class: 'tl-grow tl-card', style: 'overflow:auto; padding:4px 0; font-size:12px' }), says = h('span', { class: 'tl-muted tl-grow big-says' }, T('Reading…'));
    const order = h('select', { 'aria-label': T('Order') }, h('option', { value: 'size' }, T('Largest first')), h('option', { value: 'age' }, T('Longest untouched first')));
    const remove = h('button', { class: 'btn', disabled: true }, h('i', { class: 'bx bx-trash' }), ' ', T('Delete the ticked'));
    const ticked = new Set();
    let files = [];
    const days = f => f.mtime ? Math.floor((Date.now() - new Date(f.mtime)) / 86400000) : 0;
    function show() {
      const sorted = [...files].sort(order.value === 'size' ? (a, b) => (b.size ?? 0) - (a.size ?? 0) : (a, b) => days(b) - days(a)).slice(0, MOST);
      list.replaceChildren(...sorted.map(f => {
        const tick = h('input', { type: 'checkbox', 'aria-label': f.name, onchange: () => { tick.checked ? ticked.add(f.path) : ticked.delete(f.path); tell(); } });
        tick.checked = ticked.has(f.path);
        return h('label', { 'data-file': F.plain(f.path), style: 'display:flex; gap:8px; padding:2px 12px; align-items:center' }, tick,
          h('span', { class: 'tl-grow', style: 'overflow:hidden; text-overflow:ellipsis; white-space:nowrap' }, F.plain(f.path)),
          h('span', { class: 'tl-muted', style: 'flex:none' }, T('{n} days', { n: days(f) })), h('b', { style: 'flex:none; width:70px; text-align:right' }, F.size(f.size ?? 0)));
      }));
      tell();
    }
    function tell() {
      const going = files.filter(f => ticked.has(f.path));
      says.textContent = going.length ? T('{n} ticked: {size}', { n: going.length, size: F.size(going.reduce((n, f) => n + (f.size ?? 0), 0)) }) : T('{n} files, {size} in all.', { n: files.length, size: F.size(files.reduce((n, f) => n + (f.size ?? 0), 0)) });
      says.dataset.files = String(files.length);
      remove.disabled = !going.length;
    }
    order.onchange = show;
    remove.onclick = async () => {
      if (!confirm(T('Delete {n} files? This cannot be undone.', { n: ticked.size }))) return;
      try { await F.remove(folder.targetId, [...ticked]); files = files.filter(f => !ticked.has(f.path)); ticked.clear(); ui.refresh(); show(); }
      catch (e) { says.textContent = e.message; }
    };
    body.append(h('div', { class: 'tl-row' }, order, h('span', { class: 'tl-grow' }), remove), list, says);
    win.show();
    try { await F.walk(folder.targetId, folder.filePath, f => { files.push(f); if (files.length % 200 === 0) says.textContent = T('{n} files read…', { n: files.length }); }); show(); }
    catch (e) { says.textContent = e.message; }
  }
  window.noodleos.registerPlugin({
    name: 'Large and old files',
    icon: 'bx-trash-alt',
    description: T('Everything under a folder, largest or longest untouched first, to tick and delete what should go.'),
    contextMenu: [{ mime: '', label: T('Large and old files…'), script: run }, { mime: 'inode/directory', label: T('Large and old files…'), script: run }],
  });
})();
