// Save: what arrives on its cable is written to a file. Choose the folder
// ("Save into the folder shown") and a name; then every text, file, JSON or
// run of bytes that comes in is saved there, in place of what was saved
// before. The end of a chain: a photo through a filter, a list kept as a
// file, a poll's result.
(() => {
  const { T, h, open } = window.noodleos.toolkit;
  const F = window.noodleos.files;
  window.noodleos.registerPlugin({
    name: 'Save',
    icon: 'bx-save',
    description: T('Writes what arrives on its cable to a file in the folder you chose: text, a file, JSON or bytes.'),
    desktop: { group: 'Tools' },
    node: {
      inputs: [{ name: 'in', accepts: ['text', 'file', 'json', 'buffer'] }],
      output: { produces: 'file' },
      run(inputs, output, ui) {
        const { win, body } = open(ui, T('Save'), 340, 240);
        const into = win.state('into', null);        // { targetId, path, name }
        const named = win.state('name', '');         // the file's name; empty: what suits what arrives
        const where = h('div', { class: 'save-where', style: 'font-weight:600' });
        const name = h('input', { type: 'text', class: 'tl-grow', placeholder: T('File name (or leave it to what arrives)'), 'aria-label': T('File name') });
        const says = h('div', { class: 'tl-muted save-says', style: 'min-height:36px;overflow-wrap:anywhere' }, T('Nothing has arrived yet.'));
        const show = () => { const at = into.get(); where.textContent = at ? T('Into: {name}', { name: at.name || T('the top') }) : T('No folder chosen yet.'); if (document.activeElement !== name) name.value = named.get(); };
        name.onchange = () => named.set(name.value.trim());
        const choose = h('button', { class: 'btn btn-sm' }, T('Save into the folder shown'));
        choose.onclick = () => { const here = ui.folder(); if (here) { into.set(here); show(); } else ui.notify(T('Open the folder in the file view first.'), 'error'); };
        inputs.on('in', async data => {
          const at = into.get();
          if (!at) { says.textContent = T('Something arrived, but no folder is chosen.'); return null; }
          try {
            const [content, usual] = data.kind === 'text' ? [data.value, 'saved.txt']
              : data.kind === 'json' ? [JSON.stringify(data.value, null, 2) + '\n', 'saved.json']
              : data.kind === 'buffer' ? [data.value, 'saved.bin']
              : [await (await fetch(data.value.url)).blob(), data.value.name];
            const file = named.get() || usual, path = F.join(at.path, file);
            await F.write(at.targetId, path, content);
            says.textContent = T('Saved "{file}" at {time}.', { file, time: new Date().toLocaleTimeString() });
            ui.refresh();
            return { kind: 'file', value: { path, name: file, mime: '', target: at.targetId, url: F.url(at.targetId, path) } };
          } catch (e) { says.textContent = T("That couldn't be saved: {why}", { why: e.message }); says.style.color = 'var(--danger)'; return null; }
        });
        into.subscribe(show); named.subscribe(show);
        body.append(h('div', { class: 'tl-row' }, where), h('div', { class: 'tl-row' }, choose), name, says);
        show();
        win.show();
      },
    },
  });
})();
