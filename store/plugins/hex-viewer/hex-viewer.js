// Hex viewer: any file as the bytes it is, sixteen to a line: where the line
// starts, the bytes in hex, and what they'd be as text. For a file nothing
// else opens, or one that isn't what its name says. Shown a piece at a time.
(() => {
  const { T, h, open } = window.noodleos.toolkit;
  const F = window.noodleos.files;
  const PIECE = 16 * 256;
  const hex = (n, width) => n.toString(16).padStart(width, '0');
  async function run(file, ui) {
    const { win, body } = open(ui, T('Hex') + ': ' + file.fileName, 700, 520);
    const dump = h('pre', { class: 'tl-mono tl-grow', style: 'margin:0;overflow:auto;font-size:12px;line-height:1.5;user-select:text' }, T('Reading…'));
    const says = h('span', { class: 'tl-muted tl-grow' }), more = h('button', { class: 'btn btn-sm' }, T('Show more'));
    body.append(dump, h('div', { class: 'tl-row' }, says, more));
    win.show();
    try {
      const bytes = await F.read(file.targetId, file.filePath);
      let shown = 0;
      const show = () => {
        const lines = [];
        for (let at = shown; at < Math.min(bytes.length, shown + PIECE); at += 16) {
          const row = bytes.subarray(at, at + 16);
          lines.push(hex(at, 8) + '  ' + [...row].map(b => hex(b, 2)).join(' ').padEnd(47) + '  ' + [...row].map(b => b >= 32 && b < 127 ? String.fromCharCode(b) : '.').join(''));
        }
        dump.textContent = (shown ? dump.textContent + '\n' : '') + lines.join('\n');
        shown = Math.min(bytes.length, shown + PIECE);
        says.textContent = T('{shown} of {all} bytes', { shown, all: bytes.length });
        more.hidden = shown >= bytes.length;
      };
      more.onclick = show;
      show();
    } catch (e) { dump.textContent = e.message; }
  }
  window.noodleos.registerPlugin({
    name: 'Hex viewer',
    icon: 'bx-hash',
    description: T('Any file as its bytes: in hex, and as the text they would be.'),
    contextMenu: ['application', 'text', 'image', 'video', 'audio', 'font', 'model'].map(mime => ({ mime, label: T('View as hex'), script: run })),
  });
})();
