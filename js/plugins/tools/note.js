// Note: a sticky note. What's written in it stays with the workspace, on
// every device, and two people can write in one at the same time. Each click
// on its icon opens another.
(() => {
  const { T, h } = window.noodleos.toolkit;
  const PAPERS = { yellow: '#fff3a8', pink: '#ffd0dc', green: '#cdf2c8', blue: '#cfe4ff', white: '#ffffff' };
  window.noodleos.registerPlugin({
    name: 'Note',
    icon: 'bx-note',
    desktop: { group: 'Tools' },
    description: T('A sticky note: what you write stays with the workspace, on every device. Open as many as you like.'),
    node: {
      output: { produces: 'text' },
      run(_inputs, output, ui) {
        const win = ui.window({ title: T('Note'), width: 260, height: 240 });
        win.body.style.padding = '0';
        const text = win.text('body'), paper = win.state('paper', 'yellow');
        const area = h('textarea', { style: 'flex:1;width:100%;box-sizing:border-box;border:0;outline:0;resize:none;padding:12px;background:transparent;color:#2a2620;font:14px/1.45 system-ui,sans-serif', placeholder: T('Write something…'), 'aria-label': T('Note') });
        const swatches = h('div', { style: 'display:flex;gap:5px;padding:6px 10px;justify-content:flex-end' },
          ...Object.entries(PAPERS).map(([name, color]) => h('button', { title: name, 'aria-label': name, style: `width:14px;height:14px;padding:0;border-radius:50%;border:1px solid rgba(0,0,0,.2);background:${color};cursor:pointer`, onclick: () => { paper.set(name); look(); } })));
        const sheet = h('div', { style: 'height:100%;display:flex;flex-direction:column' }, area, swatches);
        const look = () => { sheet.style.background = PAPERS[paper.get()] ?? PAPERS.yellow; };
        area.value = text.get();
        area.addEventListener('input', () => { text.set(area.value); output.emit({ kind: 'text', value: area.value }); });
        text.subscribe((value, move) => { const [s, e] = [move(area.selectionStart), move(area.selectionEnd)]; area.value = value; area.setSelectionRange(s, e); });
        paper.subscribe(look);
        look();
        win.body.append(sheet);
        win.show();
      },
    },
  });
})();
