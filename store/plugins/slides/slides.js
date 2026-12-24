// Slides: a Markdown file as a deck, and everyone in the room on the same
// slide. A new slide starts at each line that is "---", or at each heading of
// the first size. Whoever turns the page turns it for all. "Present as
// slides" in a Markdown file's menu.
(() => {
  const { T, h, open } = window.noodleos.toolkit;
  const F = window.noodleos.files, V = window.noodleos.viewers;
  let asked = null;
  /** A Markdown text as its slides: split at lines of "---", or (where there are none) before each "# " heading. */
  const slidesOf = text => {
    const cut = /^---\s*$/m.test(text) ? text.split(/^---\s*$/m) : text.split(/^(?=# )/m);
    return cut.map(s => s.trim()).filter(Boolean);
  };
  window.noodleosSlides = { slidesOf };
  window.noodleos.registerPlugin({
    name: 'Slides',
    icon: 'bx-slideshow',
    description: T('A Markdown file as a deck of slides, with the whole room on the same one. A slide starts at each "---", or at each top heading.'),
    desktop: { group: 'Together' },
    contextMenu: [{ mime: 'text/markdown', ext: ['md', 'markdown'], label: T('Present as slides'), script: (file, ui) => { asked = { target: file.targetId, path: file.filePath, name: file.fileName }; ui.spawn('Slides'); } }],
    node: {
      inputs: [{ name: 'file', accepts: ['file'] }],
      run(inputs, _output, ui) {
        const { win, body } = open(ui, T('Slides'), 720, 480);
        const deck = win.state('deck', null), at = win.state('at', 0);     // the file, and the slide everyone is on
        const slide = h('div', { class: 'tl-grow tl-card slides-slide', style: 'overflow:auto; padding:28px 40px; font-size:20px; line-height:1.5; min-height:0' }, h('div', { class: 'tl-muted', style: 'font-size:14px' }, T('Choose "Present as slides" in a Markdown file\'s menu.')));
        const says = h('span', { class: 'tl-muted tl-grow slides-says' });
        let slides = [], read = '';
        const show = () => {
          if (!slides.length) return;
          const n = Math.min(slides.length - 1, Math.max(0, at.get()));
          slide.replaceChildren(...V.markdown(slides[n], { filePath: deck.get().path, targetId: deck.get().target }));
          says.textContent = `${n + 1} / ${slides.length}`; says.dataset.at = String(n + 1);
        };
        async function load() {
          const d = deck.get();
          if (!d || read === d.path) { show(); return; }
          read = d.path;
          try { slides = slidesOf(new TextDecoder().decode(await F.read(d.target, d.path))); win.root?.querySelector('.noodleos-window-title')?.replaceChildren(d.name); show(); }
          catch (e) { ui.notify(T("Slides: that file couldn't be read ({why})", { why: e.message }), 'error'); }
        }
        const turn = by => { at.set(Math.min(slides.length - 1, Math.max(0, at.get() + by))); show(); };
        const present = file => { deck.set(file); at.set(0); load(); };
        body.tabIndex = 0;
        body.addEventListener('keydown', e => { if (['ArrowRight', 'PageDown', ' '].includes(e.key)) { e.preventDefault(); turn(1); } else if (['ArrowLeft', 'PageUp'].includes(e.key)) { e.preventDefault(); turn(-1); } });
        inputs.on('file', async data => { if (data.value.target) present({ target: data.value.target, path: data.value.path, name: data.value.name }); return null; });
        deck.subscribe(load); at.subscribe(show);
        body.append(slide, h('div', { class: 'tl-row' }, says,
          h('button', { class: 'btn btn-sm', 'aria-label': T('Previous'), onclick: () => turn(-1) }, h('i', { class: 'bx bx-chevron-left' })),
          h('button', { class: 'btn btn-sm btn-accent', 'aria-label': T('Next'), onclick: () => turn(1) }, h('i', { class: 'bx bx-chevron-right' }))));
        win.show();
        if (asked) { present(asked); asked = null; } else load();
      },
    },
  });
})();
