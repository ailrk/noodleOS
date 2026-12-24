// Inbox: a place to drop things into a folder. Choose the folder once ("Save
// into the folder shown"), then paste text or a picture into the window, drop
// files on it, or type a note: each is saved there as a file, named by the
// time. The folder is remembered with the window.
(() => {
  const { T, h, open } = window.noodleos.toolkit;
  const F = window.noodleos.files;
  const stamp = () => { const d = new Date(), two = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}.${two(d.getMinutes())}.${two(d.getSeconds())}`; };
  const ENDING = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'text/plain': 'txt', 'text/html': 'html' };
  window.noodleos.registerPlugin({
    name: 'Inbox',
    icon: 'bx-archive-in',
    description: T('Paste text or a picture, drop files, or type a note: each is saved as a file in the folder you chose.'),
    desktop: { group: 'Tools' },
    node: {
      inputs: [{ name: 'in', accepts: ['text', 'file', 'buffer'] }],
      run(inputs, _output, ui) {
        const { win, body } = open(ui, T('Inbox'), 380, 400);
        const into = win.state('into', null);      // { targetId, path, name }: where things are saved
        const kept = win.state('kept', []);        // the names of the last things saved
        const where = h('div', { class: 'inbox-where', style: 'font-weight:600' });
        const note = h('textarea', { class: 'tl-grow', placeholder: T('Type a note, or paste here (text or a picture). Files can be dropped on the window.'), 'aria-label': T('Note') });
        const list = h('div', { class: 'tl-muted', style: 'max-height:90px;overflow:auto;font-size:12px' });
        const show = () => {
          const at = into.get();
          where.textContent = at ? T('Into: {name}', { name: at.name || T('the top') }) : T('No folder chosen yet.');
          list.replaceChildren(...kept.get().slice(-6).reverse().map(name => h('div', { 'data-kept': name }, '✓ ' + name)));
        };
        /** Save some bytes (or text) under a name, beside nothing of that name. */
        async function save(name, content) {
          const at = into.get();
          if (!at) { ui.notify(T('Choose a folder first.'), 'error'); return; }
          try {
            const taken = new Set((await F.list(at.targetId, at.path)).map(f => f.name));
            const dot = name.lastIndexOf('.'), stem = dot > 0 ? name.slice(0, dot) : name, ending = dot > 0 ? name.slice(dot) : '';
            let free = name;
            for (let n = 1; taken.has(free); n++) free = `${stem} (${n})${ending}`;
            await F.write(at.targetId, F.join(at.path, free), content);
            kept.set([...kept.get().slice(-20), free]);
            show();
            ui.refresh();
          } catch (e) { ui.notify(T("That couldn't be saved: {why}", { why: e.message }), 'error'); }
        }
        const choose = h('button', { class: 'btn btn-sm' }, T('Save into the folder shown'));
        choose.onclick = () => { const here = ui.folder(); if (here) { into.set(here); show(); } else ui.notify(T('Open the folder in the file view first.'), 'error'); };
        const keep = h('button', { class: 'btn btn-sm btn-accent' }, T('Save the note'));
        keep.onclick = async () => { if (note.value.trim()) { await save(`note ${stamp()}.txt`, note.value); note.value = ''; } };
        win.body.addEventListener('paste', async e => {
          const files = [...(e.clipboardData?.files ?? [])];
          if (!files.length) return;                 // text goes into the note, as it would anywhere
          e.preventDefault();
          for (const f of files) await save(f.name && f.name !== 'image.png' ? f.name : `pasted ${stamp()}.${ENDING[f.type] ?? 'bin'}`, f);
        });
        win.body.addEventListener('dragover', e => e.preventDefault());
        win.body.addEventListener('drop', async e => { e.preventDefault(); e.stopPropagation(); for (const f of e.dataTransfer?.files ?? []) await save(f.name, f); });
        inputs.on('in', async data => {
          if (data.kind === 'text') await save(`note ${stamp()}.txt`, data.value);
          else if (data.kind === 'buffer') await save(`data ${stamp()}.bin`, data.value);
          else await save(data.value.name, await (await fetch(data.value.url)).blob());
          return null;
        });
        into.subscribe(show); kept.subscribe(show);
        body.append(h('div', { class: 'tl-row' }, where, h('span', { class: 'tl-grow' }), choose), note, h('div', { class: 'tl-row' }, h('span', { class: 'tl-grow' }), keep), list);
        show();
        win.show();
      },
    },
  });
})();
