// Inspector: shows what's on a cable. Cable anything into it and it says what
// kind of thing arrived, what it's of (a JSON's type, a stream's format), and
// shows it: text as text, JSON set out, a file by its name and (a picture)
// itself, bytes in hex, a stream by how much has come. For finding out what a
// window sends before building on it.
(() => {
  const { T, h, open } = window.noodleos.toolkit;
  const F = window.noodleos.files;
  window.noodleos.registerPlugin({
    name: 'Inspector',
    icon: 'bx-search-alt',
    description: T('Shows what arrives on a cable: its kind, what it is of, and the thing itself.'),
    desktop: { group: 'Tools' },
    node: {
      inputs: [{ name: 'in', accepts: ['text', 'file', 'json', 'buffer', 'stream', 'signal'] }],
      run(inputs, _output, ui) {
        const { win, body } = open(ui, T('Inspector'), 420, 380);
        const head = h('div', { class: 'tl-row inspector-kind', style: 'font-weight:600' }, T('Nothing has arrived yet.'));
        const shown = h('pre', { class: 'tl-mono tl-grow tl-card inspector-shown', style: 'margin:0;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px;user-select:text' });
        let count = 0;
        inputs.on('in', async data => {
          count++;
          const of = data.kind === 'json' && data.type ? ` · ${data.type}` : data.kind === 'stream' && data.format ? ` · ${JSON.stringify(data.format)}` : '';
          head.replaceChildren(h('span', { class: 'tl-grow' }, data.kind + of), h('span', { class: 'tl-muted' }, '#' + count));
          if (data.kind === 'text') shown.textContent = data.value;
          else if (data.kind === 'json') shown.textContent = JSON.stringify(data.value, null, 2);
          else if (data.kind === 'signal') shown.textContent = data.value === undefined ? T('(a signal, with nothing in it)') : JSON.stringify(data.value, null, 2);
          else if (data.kind === 'buffer') {
            const bytes = new Uint8Array(data.value);
            shown.textContent = T('{size}', { size: F.size(bytes.length) }) + '\n\n' + [...bytes.subarray(0, 256)].map(b => b.toString(16).padStart(2, '0')).join(' ') + (bytes.length > 256 ? ' …' : '');
          } else if (data.kind === 'file') {
            const f = data.value;
            shown.replaceChildren(JSON.stringify({ name: f.name, path: f.path && F.plain(f.path), mime: f.mime, target: f.target }, null, 2),
              ...(f.mime?.startsWith('image') && f.url ? ['\n\n', h('img', { src: f.url, alt: '', style: 'max-width:100%;max-height:160px;border-radius:6px' })] : []));
          } else if (data.kind === 'stream') {
            // (Its own copy of the stream: reading it here takes nothing from the others.)
            const mine = count, reader = data.value.getReader();
            for (let size = 0, pieces = 0; ;) {
              const { done, value } = await reader.read();
              if (mine !== count) { reader.cancel(); break; }
              if (done) { shown.textContent = T('{size} in {pieces} pieces: over.', { size: F.size(size), pieces }); break; }
              size += value.length; pieces++;
              shown.textContent = T('{size} in {pieces} pieces so far…', { size: F.size(size), pieces });
            }
          }
          return null;
        });
        body.append(head, shown);
        win.show();
      },
    },
  });
})();
