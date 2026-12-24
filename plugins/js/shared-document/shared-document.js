// Shared document: a text several people write at once, with what it looks
// like as Markdown beside it. Nobody's typing is lost: what each writes is
// merged letter by letter. "Edit together" in a text or Markdown file's menu
// takes the file's text in; Save writes it back to that file.
(() => {
  const { T, h, open } = window.noodleos.toolkit;
  const F = window.noodleos.files, V = window.noodleos.viewers;
  let asked = null;
  window.noodleos.registerPlugin({
    name: 'Shared document',
    icon: 'bx-file',
    description: T('A text several people write at the same time, with its Markdown shown beside it, saved to a file.'),
    desktop: { group: 'Together' },
    contextMenu: [{ mime: 'text', ext: ['md', 'markdown', 'txt'], label: T('Edit together'), script: (file, ui) => { asked = { target: file.targetId, path: file.filePath, name: file.fileName }; ui.spawn('Shared document'); } }],
    node: {
      output: { produces: 'text' },
      run(_inputs, output, ui) {
        const { win, body } = open(ui, T('Shared document'), 760, 500);
        const text = win.text('body'), file = win.state('file', null);
        const area = h('textarea', { class: 'tl-grow', placeholder: T('Write here. Everyone with this window writes in the same text.'), 'aria-label': T('The text'), style: 'height:100%; font-size:13px; line-height:1.5' });
        const seen = h('div', { class: 'tl-grow tl-card shared-seen', style: 'overflow:auto; min-width:0; padding:14px 18px' });
        const says = h('span', { class: 'tl-muted tl-grow shared-says' });
        const show = () => { seen.replaceChildren(...V.markdown(area.value, { filePath: file.get()?.path ?? '', targetId: file.get()?.target ?? '' })); says.textContent = file.get() ? file.get().name : T('Not a file yet: Save writes it into the folder shown.'); };
        area.value = text.get();
        area.addEventListener('input', () => { text.set(area.value); show(); output.emit({ kind: 'text', value: area.value }); });
        text.subscribe((value, move) => { const [s, e] = [move(area.selectionStart), move(area.selectionEnd)]; area.value = value; area.setSelectionRange(s, e); show(); });
        file.subscribe(show);
        const save = h('button', { class: 'btn btn-sm btn-accent' }, h('i', { class: 'bx bx-save' }), ' ', T('Save'));
        save.onclick = async () => {
          try {
            let at = file.get();
            if (!at) { const here = ui.folder(); if (!here) { ui.notify(T('Open a folder in the file view to save into.'), 'error'); return; } at = { target: here.targetId, path: F.join(here.path, 'shared document.md'), name: 'shared document.md' }; file.set(at); }
            await F.write(at.target, at.path, area.value);
            ui.notify(T('Saved "{name}".', { name: at.name })); says.dataset.saved = at.name;
            ui.refresh();
          } catch (e) { ui.notify(T("That couldn't be saved: {why}", { why: e.message }), 'error'); }
        };
        body.append(h('div', { class: 'tl-grow', style: 'display:flex; gap:10px; min-height:0' }, area, seen), h('div', { class: 'tl-row' }, says, save));
        show();
        win.show();
        // A file asked for from its menu: its text is taken in (in place of what's written here, if anything is: asked first).
        if (asked) {
          const want = asked; asked = null;
          F.read(want.target, want.path).then(bytes => {
            if (area.value.trim() && !confirm(T('Put "{name}" in place of what is written here?', { name: want.name }))) return;
            area.value = new TextDecoder().decode(bytes); text.set(area.value); file.set(want); show();
          }).catch(e => ui.notify(e.message, 'error'));
        }
      },
    },
  });
})();
