// Find in files: the text inside a folder's files, searched. Every file
// under the folder that looks like text (by its kind and size) is read, and
// each line that has what you typed is listed with where it is. A click
// opens the file in the editor.
(() => {
  const { T, h, open } = window.noodleos.toolkit;
  const F = window.noodleos.files;
  const TEXT = /\.(txt|md|markdown|csv|tsv|json|xml|html?|css|js|mjs|ts|tsx|jsx|py|hs|c|h|cpp|rs|go|java|rb|php|lua|sh|toml|ya?ml|ini|conf|log|nix|sql|tex|org|cabal)$/i;
  async function run(folder, ui) {
    if (!folder.targetId) { ui.notify(T('Open a folder first.'), 'error'); return; }
    const { win, body } = open(ui, T('Find in files') + ': ' + (folder.fileName || T('the top')), 620, 480);
    const what = h('input', { type: 'text', class: 'tl-grow', placeholder: T('What to find, then Enter'), 'aria-label': T('What to find') });
    const exact = h('input', { type: 'checkbox' });
    const list = h('div', { class: 'tl-grow tl-card', style: 'overflow:auto; padding:4px 0; font-size:12px' }), says = h('div', { class: 'tl-muted find-says' });
    let looking = 0;
    async function find() {
      const mine = ++looking, wanted = exact.checked ? what.value : what.value.toLowerCase();
      if (!wanted) return;
      list.replaceChildren(); delete says.dataset.done;
      let files = 0, lines = 0;
      try {
        await F.walk(folder.targetId, folder.filePath, async f => {
          if (mine !== looking || lines >= 500 || !(f.mime.startsWith('text') || TEXT.test(f.name)) || (f.size ?? 0) > 1_000_000) return;
          const text = new TextDecoder().decode(await F.read(folder.targetId, f.path));
          files++;
          says.textContent = T('{n} files read…', { n: files });
          text.split('\n').forEach((line, n) => {
            if (lines >= 500 || !(exact.checked ? line : line.toLowerCase()).includes(wanted)) return;
            lines++;
            list.append(h('div', { 'data-found': `${F.plain(f.path)}:${n + 1}`, style: 'padding:2px 12px; cursor:pointer; white-space:nowrap; overflow:hidden; text-overflow:ellipsis', title: T('Open'),
              onclick: () => ui.open('edit-file', { targetId: folder.targetId, path: f.path, name: f.name }) },
              h('b', {}, `${F.plain(f.path)}:${n + 1}`), '  ', line.trim().slice(0, 200)));
          });
        });
        if (mine === looking) { says.textContent = lines >= 500 ? T('The first 500 lines found, in {n} files read.', { n: files }) : T('{lines} lines found, in {n} files read.', { lines, n: files }); says.dataset.done = String(lines); }
      } catch (e) { says.textContent = e.message; }
    }
    what.addEventListener('keydown', e => { if (e.key === 'Enter') find(); });
    body.append(h('div', { class: 'tl-row', style: 'flex-wrap:nowrap' }, what, h('label', { class: 'tl-row', style: 'gap:4px; flex:none' }, exact, T('Aa'))), list, says);
    win.show();
    what.focus();
  }
  window.noodleos.registerPlugin({
    name: 'Find in files',
    icon: 'bx-search-alt-2',
    description: T('Searches the text inside a folder\'s files, and lists every line that has what you typed.'),
    contextMenu: [{ mime: '', label: T('Find in files…'), script: run }, { mime: 'inode/directory', label: T('Find in files…'), script: run }],
  });
})();
