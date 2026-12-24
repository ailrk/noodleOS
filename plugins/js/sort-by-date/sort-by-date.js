// Sort photos by date: a folder's pictures put into folders by year and
// month ("2026/12"), by when each was taken (a JPEG says so itself; else by
// when the file was last changed). What would go where is shown first.
(() => {
  const { T, h, open } = window.noodleos.toolkit;
  const F = window.noodleos.files;
  /** When a JPEG says it was taken ("2026:12:24 10:33:07" → [2026, 12]); null where it doesn't say. */
  function takenAt(bytes) {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (bytes.length < 4 || v.getUint16(0) !== 0xFFD8) return null;
    for (let at = 2; at + 4 < bytes.length && v.getUint8(at) === 0xFF;) {
      const marker = v.getUint8(at + 1), size = v.getUint16(at + 2);
      if (marker === 0xE1 && v.getUint32(at + 4) === 0x45786966) {
        // (The date is in there as text: found as text, wherever the camera put it.)
        const said = /(\d{4}):(\d\d):(\d\d) \d\d:\d\d:\d\d/.exec(new TextDecoder('latin1').decode(bytes.subarray(at + 10, at + 2 + size)));
        return said && Number(said[1]) > 1970 ? [Number(said[1]), Number(said[2])] : null;
      }
      if (marker === 0xDA) break;
      at += 2 + size;
    }
    return null;
  }
  window.noodleosSortByDate = { takenAt };
  async function run(folder, ui) {
    if (!folder.targetId) { ui.notify(T('Open a folder first.'), 'error'); return; }
    const { win, body } = open(ui, T('Sort photos by date'), 480, 460);
    const list = h('div', { class: 'tl-grow tl-card', style: 'overflow:auto; padding:6px 0; font-size:12px' }), says = h('span', { class: 'tl-muted tl-grow sort-says' }, T('Reading when each was taken…'));
    const go = h('button', { class: 'btn btn-accent', disabled: true }, T('Move them'));
    body.append(list, h('div', { class: 'tl-row' }, says, go));
    win.show();
    try {
      const chosen = new Set(ui.selectedFiles()), all = (await F.list(folder.targetId, folder.filePath)).filter(f => !f.dir && f.mime.startsWith('image'));
      const files = chosen.size ? all.filter(f => chosen.has(f.path)) : all, plan = new Map();
      for (const f of files) {
        // (Its beginning is enough: a camera writes the date before the picture.)
        const said = /jpe?g$/i.test(f.name) ? takenAt((await F.read(folder.targetId, f.path)).subarray(0, 256 * 1024)) : null;
        const when = said ?? (f.mtime ? [new Date(f.mtime).getFullYear(), new Date(f.mtime).getMonth() + 1] : null);
        if (!when) continue;
        const into = `${when[0]}/${String(when[1]).padStart(2, '0')}`;
        plan.set(into, [...(plan.get(into) ?? []), f]);
      }
      list.replaceChildren(...[...plan].sort().flatMap(([into, moved]) => [h('div', { 'data-into': into, style: 'padding:4px 12px; font-weight:600' }, `${into}  (${moved.length})`), ...moved.map(f => h('div', { class: 'tl-muted', style: 'padding:0 24px' }, f.name))]));
      const count = [...plan.values()].reduce((n, l) => n + l.length, 0);
      says.textContent = count ? T('{n} pictures into {folders} folders.', { n: count, folders: plan.size }) : T('No pictures here to sort.');
      go.disabled = !count;
      go.onclick = async () => {
        go.disabled = true;
        try {
          for (const [into, moved] of plan) { const dir = F.join(folder.filePath, ...into.split('/')); await F.folder(folder.targetId, dir); await F.move(folder.targetId, moved.map(f => f.path), dir); }
          ui.notify(T('Moved {n} pictures.', { n: count }));
          ui.refresh(); win.close();
        } catch (e) { says.textContent = e.message; ui.refresh(); }
      };
    } catch (e) { says.textContent = e.message; }
  }
  window.noodleos.registerPlugin({
    name: 'Sort photos by date',
    icon: 'bx-calendar-star',
    description: T('Puts a folder\'s pictures into folders by year and month, by when each was taken. Shows what would go where first.'),
    contextMenu: [{ mime: '', label: T('Sort photos by date'), script: run }],
  });
})();
