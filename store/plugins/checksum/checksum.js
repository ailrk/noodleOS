// Checksum: a file's SHA-256, SHA-1 and SHA-512, from its menu, and whether
// one you paste is one of them (a download checked against what its site says).
// The file is read into the browser and hashed there.
(() => {
  const { T, h, open, copyButton } = window.noodleos.toolkit;
  const F = window.noodleos.files;
  const KINDS = ['SHA-256', 'SHA-1', 'SHA-512'];
  const hex = buffer => [...new Uint8Array(buffer)].map(b => b.toString(16).padStart(2, '0')).join('');
  async function run(file, ui) {
    const { win, body } = open(ui, T('Checksum') + ': ' + file.fileName, 560, 300);
    const rows = h('div', { style: 'display:flex;flex-direction:column;gap:8px' }, h('div', { class: 'tl-muted' }, T('Reading…')));
    const expected = h('input', { type: 'text', class: 'tl-mono', placeholder: T('Paste a checksum to compare'), spellcheck: 'false', 'aria-label': T('Checksum to compare') });
    const verdict = h('div', { style: 'min-height:20px;font-weight:600' });
    body.append(rows, expected, verdict);
    win.show();
    let sums = {};
    const compare = () => {
      const given = expected.value.trim().toLowerCase().replace(/\s+/g, '');
      const kind = Object.keys(sums).find(k => sums[k] === given);
      verdict.textContent = !given ? '' : kind ? T('It matches the {kind}.', { kind }) : T('It matches none of them.');
      verdict.style.color = !given ? '' : kind ? 'var(--primary)' : 'var(--danger)';
    };
    expected.oninput = compare;
    try {
      const bytes = await F.read(file.targetId, file.filePath);
      for (const kind of KINDS) sums[kind] = hex(await crypto.subtle.digest(kind, bytes));
      rows.replaceChildren(...KINDS.map(kind => h('div', { class: 'tl-row', style: 'flex-wrap:nowrap' },
        h('b', { style: 'flex:none;width:64px' }, kind),
        h('code', { class: 'tl-mono tl-grow', 'data-sum': kind, style: 'font-size:11px;overflow-wrap:anywhere;user-select:all' }, sums[kind]),
        copyButton(() => sums[kind]))),
        h('div', { class: 'tl-muted' }, F.size(bytes.length)));
      compare();
    } catch (e) { rows.replaceChildren(h('div', { style: 'color:var(--danger)' }, T("This file couldn't be read: {why}", { why: e.message }))); }
  }
  window.noodleos.registerPlugin({
    name: 'Checksum',
    icon: 'bx-fingerprint',
    description: T("A file's SHA-256, SHA-1 and SHA-512, and whether a checksum you paste matches."),
    contextMenu: ['application', 'text', 'image', 'video', 'audio', 'font', 'model'].map(mime => ({ mime, label: T('Checksum'), script: run })),
  });
})();
