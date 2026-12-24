// Rename many: the selected files (or every file of the folder) given new
// names by one rule: text found and put in place of (plain, or a pattern),
// something before or after, numbers in a row. What each would be called is
// shown first, and nothing is renamed while two would get the same name.
(() => {
  const { T, h, open } = window.noodleos.toolkit;
  const F = window.noodleos.files;
  async function run(folder, ui) {
    if (!folder.targetId) { ui.notify(T('Open a folder first.'), 'error'); return; }
    const { win, body } = open(ui, T('Rename many'), 640, 520);
    const chosen = new Set(ui.selectedFiles());
    const all = (await F.list(folder.targetId, folder.filePath)).filter(f => !f.dir).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    const files = chosen.size ? all.filter(f => chosen.has(f.path)) : all;
    const field = (label, attrs = {}) => { const input = h('input', { type: 'text', 'aria-label': label, placeholder: label, style: 'flex:1;min-width:90px', ...attrs }); input.oninput = show; return input; };
    const find = field(T('Find')), put = field(T('Replace with')), before = field(T('Add before')), after = field(T('Add after'));
    const pattern = h('input', { type: 'checkbox', onchange: () => show() });
    const number = h('input', { type: 'checkbox', onchange: () => show() });
    const start = field(T('Start'), { type: 'number', value: '1', style: 'width:70px;flex:none' });
    const table = h('div', { class: 'tl-grow tl-card', style: 'overflow:auto;padding:0' });
    const says = h('span', { class: 'tl-muted tl-grow' });
    const go = h('button', { class: 'btn btn-accent' }, T('Rename'));
    /** A name by the rule: what's before its last dot is changed, the ending is kept. */
    function renamed(name, n) {
      const dot = name.lastIndexOf('.'), stem = dot > 0 ? name.slice(0, dot) : name, ending = dot > 0 ? name.slice(dot) : '';
      let out = stem;
      if (find.value) out = pattern.checked ? out.replace(new RegExp(find.value, 'g'), put.value) : out.split(find.value).join(put.value);
      const count = number.checked ? String(Number(start.value || 1) + n).padStart(String(files.length + Number(start.value || 1) - 1).length, '0') : '';
      return before.value + out + after.value + (count ? (out || before.value || after.value ? ' ' : '') + count : '') + ending;
    }
    let plan = [];
    function show() {
      let wrong = '';
      try { plan = files.map((f, n) => ({ file: f, to: renamed(f.name, n) })); } catch (e) { plan = []; wrong = T("That pattern isn't one: {why}", { why: e.message }); }
      const changing = plan.filter(p => p.to !== p.file.name);
      const taken = new Map();
      for (const p of plan) taken.set(p.to, (taken.get(p.to) ?? 0) + 1);
      for (const f of all) if (!files.includes(f)) taken.set(f.name, (taken.get(f.name) ?? 0) + 1);
      const clash = p => taken.get(p.to) > 1 || !p.to || /[\/\0]/.test(p.to);
      table.replaceChildren(h('table', { style: 'width:100%;border-collapse:collapse;font-size:12px' }, ...plan.map(p => h('tr', { 'data-clash': String(clash(p)) },
        h('td', { style: 'padding:4px 10px;color:var(--muted);width:50%;overflow-wrap:anywhere' }, p.file.name),
        h('td', { style: `padding:4px 10px;overflow-wrap:anywhere;font-weight:${p.to !== p.file.name ? 600 : 400};color:${clash(p) ? 'var(--danger)' : ''}` }, p.to)))));
      const clashes = changing.filter(clash).length;
      says.textContent = wrong || (clashes ? T('{n} would get a name that is taken or not allowed.', { n: clashes }) : T('{n} of {all} will be renamed.', { n: changing.length, all: files.length }));
      go.disabled = !!wrong || clashes > 0 || changing.length === 0;
    }
    go.onclick = async () => {
      go.disabled = true;
      let done = 0;
      try {
        for (const p of plan) if (p.to !== p.file.name) { await F.rename(folder.targetId, p.file.path, p.to); done++; says.textContent = T('Renamed {n}…', { n: done }); }
        ui.notify(T('Renamed {n} files.', { n: done }));
        win.close();
      } catch (e) { ui.notify(T('Stopped after {n}: {why}', { n: done, why: e.message }), 'error'); }
      ui.refresh();
    };
    const tick = (box, label) => h('label', { class: 'tl-row', style: 'gap:4px;flex:none' }, box, label);
    body.append(
      h('div', { class: 'tl-row' }, find, put, tick(pattern, T('Pattern'))),
      h('div', { class: 'tl-row' }, before, after, tick(number, T('Number them from')), start),
      table, h('div', { class: 'tl-row' }, says, go));
    show();
    win.show();
  }
  window.noodleos.registerPlugin({
    name: 'Rename many',
    icon: 'bx-rename',
    description: T('Rename the selected files, or all in a folder, by one rule: find and replace, a prefix or suffix, numbers in a row. Shows every new name first.'),
    contextMenu: [{ mime: '', label: T('Rename many…'), script: run }],
  });
})();
