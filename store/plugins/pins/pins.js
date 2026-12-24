// Pins: remarks pinned to places on a picture, for a room to go over it
// together. Cable a picture to it (from the picture's window), click where
// you mean, and say what. Everyone sees the pins as they're put; each person
// takes their own away. Pictures only: not the pages of a PDF.
(() => {
  const { T, h, open } = window.noodleos.toolkit;
  const mine = () => localStorage.getItem('noodleos-pins-person') ?? (() => { const id = Math.random().toString(36).slice(2, 10); localStorage.setItem('noodleos-pins-person', id); return id; })();
  window.noodleos.registerPlugin({
    name: 'Pins',
    icon: 'bx-map-pin',
    description: T('Pin remarks to places on a picture, together: cable a picture to it, click where, say what.'),
    desktop: { group: 'Tools' },
    node: {
      inputs: [{ name: 'picture', accepts: ['file'] }],
      run(inputs, _output, ui) {
        const { win, body } = open(ui, T('Pins'), 640, 480);
        const me = ui.me(), id = me?.user ?? mine(), name = me?.name ?? T('Someone');
        const file = win.state('file', null);            // { url, name, path }: the picture, for every device to load
        const people = win.state('people', []);          // who has pinned, by their id
        const lists = new Map();                         // their id → their pins: [{ at: [x, y] (0 to 1), text, name, when, on (the picture's path) }]
        const pinsOf = who => { if (!lists.has(who)) { const l = win.state('pins:' + who, []); l.subscribe(show); lists.set(who, l); } return lists.get(who); };
        const picture = h('img', { alt: '', draggable: 'false', style: 'display:block;max-width:100%;max-height:100%;user-select:none' });
        const stage = h('div', { style: 'position:relative;display:inline-block;line-height:0;cursor:crosshair' }, picture);
        const frame = h('div', { class: 'tl-grow tl-card', style: 'display:grid;place-items:center;overflow:hidden;padding:8px;min-width:0' });
        const list = h('div', { style: 'flex:none;width:200px;overflow:auto;display:flex;flex-direction:column;gap:6px' });
        function show() {
          const f = file.get();
          if (pinsOf(id).get().length && !people.get().includes(id)) people.set([...people.get(), id]);
          if (!f) { frame.replaceChildren(h('div', { class: 'tl-muted', style: 'text-align:center;padding:0 24px' }, T("Cable a picture here: drag from the dot on a picture's window to this one."))); list.replaceChildren(); return; }
          if (picture.dataset.path !== f.path) { picture.dataset.path = f.path; picture.src = f.url; }
          if (!stage.isConnected) frame.replaceChildren(stage);
          const pins = people.get().flatMap(who => pinsOf(who).get().map(p => ({ ...p, who }))).filter(p => p.on === f.path).sort((a, b) => a.when - b.when);
          stage.querySelectorAll('.pin').forEach(el => el.remove());
          pins.forEach((p, n) => stage.append(h('span', { class: 'pin', title: `${p.name}: ${p.text}`,
            style: `position:absolute;left:${p.at[0] * 100}%;top:${p.at[1] * 100}%;transform:translate(-50%,-50%);width:22px;height:22px;border-radius:50%;display:grid;place-items:center;font:600 12px/1 system-ui;color:#fff;background:var(--primary);box-shadow:0 0 0 2px #fff,0 1px 4px #0008;pointer-events:none` }, String(n + 1))));
          list.replaceChildren(...(pins.length ? pins.map((p, n) => h('div', { class: 'tl-card', 'data-pin': p.text, style: 'padding:6px 8px' },
            h('div', { class: 'tl-row', style: 'flex-wrap:nowrap;gap:6px' }, h('b', {}, `${n + 1}.`), h('span', { class: 'tl-muted tl-grow', style: 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap' }, p.name),
              p.who === id ? h('button', { class: 'btn btn-icon btn-sm', title: T('Remove'), 'aria-label': T('Remove'), onclick: () => { pinsOf(id).set(pinsOf(id).get().filter(q => q.when !== p.when)); show(); } }, h('i', { class: 'bx bx-x' })) : ''),
            h('div', { style: 'overflow-wrap:anywhere' }, p.text))) : [h('div', { class: 'tl-muted' }, T('Click the picture to pin a remark.'))]));
        }
        stage.addEventListener('click', e => {
          const r = picture.getBoundingClientRect(), at = [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
          const text = prompt(T('Your remark:'));
          if (!text?.trim()) return;
          pinsOf(id).set([...pinsOf(id).get(), { at, text: text.trim(), name, when: Date.now(), on: file.get().path }]);
          show();
        });
        inputs.on('picture', async data => {
          if (!data.value.mime?.startsWith('image')) { ui.notify(T('Pins takes pictures only.'), 'error'); return null; }
          file.set({ url: data.value.url, name: data.value.name, path: data.value.path });
          show();
          return null;
        });
        file.subscribe(show); people.subscribe(show);
        body.style.flexDirection = 'row';
        body.append(frame, list);
        show();
        win.show();
      },
    },
  });
})();
