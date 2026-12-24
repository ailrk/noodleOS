// Photo Filter: a look for a picture. Cable a picture's window to it (drag
// from the dot by the picture's title to this window), pick a look, set it
// lighter, harder or more coloured, and save what you see as a new picture
// beside the first. It follows the picture's window as that moves to the next
// one, and what's chosen is the window's: the same on every device.
(() => {
  const { T, h, open } = window.noodleos.toolkit;
  const F = window.noodleos.files;
  // Each as a CSS filter: what the window shows and what's drawn to save are the same.
  const LOOKS = {
    'Original': '',
    'Black & white': 'grayscale(1) contrast(1.1)',
    'Sepia': 'sepia(.85) contrast(1.05)',
    'Warm': 'sepia(.35) saturate(1.5) hue-rotate(-12deg)',
    'Cool': 'saturate(1.15) hue-rotate(18deg) brightness(1.03)',
    'Vivid': 'saturate(1.9) contrast(1.15)',
    'Faded': 'contrast(.8) brightness(1.12) saturate(.7)',
    'Dream': 'blur(2px) saturate(1.4) brightness(1.08)',
  };
  const DIALS = [['brightness', T('Light')], ['contrast', T('Contrast')], ['saturate', T('Colour')]];
  window.noodleos.registerPlugin({
    name: 'Photo Filter',
    icon: 'bx-image-alt',
    desktop: { group: 'Tools' },
    description: T('Give a picture a look, set its light, contrast and colour, and save the result beside it. Cable a picture to it.'),
    node: {
      inputs: [{ name: 'picture', accepts: ['file'] }],
      output: { produces: 'file' },
      run(inputs, output, ui) {
        const { win, body } = open(ui, T('Photo Filter'), 480, 520);
        const look = win.state('filter', 'Original');
        const dials = win.state('dials', { brightness: 100, contrast: 100, saturate: 100 });
        const file = win.state('file', null);          // { path, name, target, url }: the picture, for every device to load
        const picture = h('img', { alt: '', crossorigin: 'anonymous', style: 'max-width:100%;max-height:100%;object-fit:contain;border-radius:8px' });
        const hint = h('div', { class: 'tl-muted', style: 'text-align:center;padding:0 24px' }, T("Cable a picture here: drag from the dot on a picture's window to this one."));
        const stage = h('div', { class: 'tl-grow tl-card', style: 'display:grid;place-items:center;overflow:hidden;padding:8px;min-height:0' }, hint);
        const buttons = Object.keys(LOOKS).map(name => h('button', { class: 'btn btn-sm', onclick: () => { look.set(name); show(); } }, T(name)));
        const sliders = DIALS.map(([key, label]) => {
          const range = h('input', { type: 'range', min: 40, max: 180, 'data-dial': key, 'aria-label': label, style: 'flex:1;min-width:0' });
          range.oninput = () => { dials.set({ ...dials.get(), [key]: Number(range.value) }); show(); };
          return [range, h('label', { class: 'tl-row', style: 'flex-wrap:nowrap;gap:8px' }, h('span', { class: 'tl-muted', style: 'width:64px' }, label), range)];
        });
        /** The look and the dials, as one CSS filter. */
        const filter = () => [LOOKS[look.get()] ?? '', ...DIALS.map(([key]) => dials.get()[key] === 100 ? '' : `${key}(${dials.get()[key] / 100})`)].filter(Boolean).join(' ') || 'none';
        const save = h('button', { class: 'btn btn-sm btn-accent', disabled: true }, h('i', { class: 'bx bx-save' }), ' ', T('Save a copy'));
        save.onclick = async () => {
          const f = file.get();
          const canvas = h('canvas', { width: picture.naturalWidth, height: picture.naturalHeight }), pen = canvas.getContext('2d');
          pen.filter = filter();
          pen.drawImage(picture, 0, 0);
          const dot = f.name.lastIndexOf('.'), stem = dot > 0 ? f.name.slice(0, dot) : f.name, name = `${stem} (${look.get().toLowerCase()}).png`;
          const made = await new Promise(done => canvas.toBlob(done, 'image/png'));
          // Beside the picture, where it's in a storage; else to the downloads.
          if (!f.target || !f.path) { h('a', { href: URL.createObjectURL(made), download: name }).click(); return; }
          save.disabled = true;
          try {
            const path = F.join(F.parent(f.path), name);
            await F.write(f.target, path, made);
            ui.notify(T('Saved "{name}" beside it.', { name }));
            ui.refresh();
            output.emit({ kind: 'file', value: { path, name, mime: 'image/png', target: f.target, url: F.url(f.target, path) } });
          } catch (e) { ui.notify(T("That couldn't be saved: {why}", { why: e.message }), 'error'); }
          save.disabled = false;
        };
        function show() {
          const f = file.get();
          if (f && picture.dataset.path !== f.path) { picture.dataset.path = f.path; picture.src = f.url; stage.replaceChildren(picture); save.disabled = false; }
          picture.style.filter = filter();
          buttons.forEach(b => { const on = b.textContent === T(look.get()); b.setAttribute('aria-pressed', String(on)); b.classList.toggle('btn-accent', on); });
          sliders.forEach(([range]) => { if (document.activeElement !== range) range.value = dials.get()[range.dataset.dial]; });
        }
        inputs.on('picture', async data => {
          if (!data.value.mime?.startsWith('image')) { ui.notify(T('Photo Filter takes pictures only.'), 'error'); return null; }
          file.set({ path: data.value.path, name: data.value.name, target: data.value.target, url: data.value.url });
          show();
          return null;
        });
        look.subscribe(show); dials.subscribe(show); file.subscribe(show);
        body.append(stage, h('div', { class: 'tl-row' }, ...buttons), ...sliders.map(([, row]) => row),
          h('div', { class: 'tl-row' }, h('button', { class: 'btn btn-sm', onclick: () => { look.set('Original'); dials.set({ brightness: 100, contrast: 100, saturate: 100 }); show(); } }, T('Reset')), h('span', { class: 'tl-grow' }), save));
        show();
        win.show();
      },
    },
  });
})();
