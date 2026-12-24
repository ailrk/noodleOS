// Photo Filter: a look for a picture. Cable a picture's window to it (drag
// from the picture's title to this window), pick a filter, and save what you
// see as a new picture. It follows the picture's window as that moves to the
// next one.
(() => {
  const { T, h, open } = window.noodleos.toolkit;
  // Each as a CSS filter: what the window shows and what's drawn to save are the same.
  const FILTERS = {
    'Original': 'none',
    'Black & white': 'grayscale(1) contrast(1.1)',
    'Sepia': 'sepia(.85) contrast(1.05)',
    'Warm': 'sepia(.35) saturate(1.5) hue-rotate(-12deg)',
    'Cool': 'saturate(1.15) hue-rotate(18deg) brightness(1.03)',
    'Vivid': 'saturate(1.9) contrast(1.15)',
    'Faded': 'contrast(.8) brightness(1.12) saturate(.7)',
    'Dream': 'blur(2px) saturate(1.4) brightness(1.08)',
  };
  window.noodleos.registerPlugin({
    name: 'Photo Filter',
    icon: 'bx-image-alt',
    desktop: { group: 'Tools' },
    description: T('Give a picture a look: black and white, sepia, warm, cool and more. Cable a picture to it, pick one, save the result.'),
    node: {
      inputs: [{ name: 'picture', accepts: ['file'] }],
      run(inputs, _output, ui) {
        const { win, body } = open(ui, T('Photo Filter'), 460, 420);
        const chosen = win.state('filter', 'Original');
        let file = null;
        const picture = h('img', { alt: '', style: 'max-width:100%;max-height:100%;object-fit:contain;border-radius:8px' });
        const hint = h('div', { class: 'tl-muted', style: 'text-align:center;padding:0 24px' }, T("Cable a picture here: drag from the dot on a picture's window to this one."));
        const stage = h('div', { class: 'tl-grow tl-card', style: 'display:grid;place-items:center;overflow:hidden;padding:8px' }, hint);
        const buttons = Object.keys(FILTERS).map(name => h('button', { class: 'btn btn-sm', onclick: () => { chosen.set(name); look(); } }, T(name)));
        const save = h('button', { class: 'btn btn-sm btn-accent', disabled: true, onclick: async () => {
          const canvas = h('canvas', { width: picture.naturalWidth, height: picture.naturalHeight });
          const pen = canvas.getContext('2d');
          pen.filter = FILTERS[chosen.get()];
          pen.drawImage(picture, 0, 0);
          const dot = file.name.lastIndexOf('.'), stem = dot > 0 ? file.name.slice(0, dot) : file.name;
          h('a', { href: canvas.toDataURL('image/png'), download: `${stem} (${chosen.get().toLowerCase()}).png` }).click();
        } }, h('i', { class: 'bx bx-download' }), ' ', T('Save'));
        const look = () => {
          picture.style.filter = FILTERS[chosen.get()] ?? 'none';
          buttons.forEach(b => { const on = b.textContent === T(chosen.get()); b.setAttribute('aria-pressed', String(on)); b.classList.toggle('btn-accent', on); });
        };
        chosen.subscribe(look);
        inputs.on('picture', async data => {
          if (!data.value.mime?.startsWith('image')) { ui.notify(T('Photo Filter takes pictures only.'), 'error'); return null; }
          file = data.value;
          picture.src = file.url;
          stage.replaceChildren(picture);
          save.disabled = false;
          return null;
        });
        look();
        body.append(stage, h('div', { class: 'tl-row' }, ...buttons), h('div', { class: 'tl-row', style: 'justify-content:flex-end' }, save));
        win.show();
      },
    },
  });
})();
