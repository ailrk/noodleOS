// Password Generator: passwords made in this browser, from its own source of
// randomness. Nothing is sent or kept.
(() => {
  const { T, h, copyButton, open } = window.noodleos.toolkit;
  const SETS = { lower: 'abcdefghijklmnopqrstuvwxyz', upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', digits: '0123456789', symbols: '!@#$%^&*()-_=+[]{};:,.?/' };
  const ALIKE = /[O0oIl1|]/g;
  /** A number below `n`, every one as likely as another. */
  const below = n => { const most = Math.floor(0x100000000 / n) * n, d = new Uint32Array(1); do crypto.getRandomValues(d); while (d[0] >= most); return d[0] % n; };
  /** A password of `length` from these sets, with one at least of each. */
  function generate(length, sets, noAlike) {
    const pools = sets.map(s => noAlike ? SETS[s].replace(ALIKE, '') : SETS[s]), all = pools.join('');
    if (!all) return '';
    const out = pools.slice(0, length).map(p => p[below(p.length)]);
    while (out.length < length) out.push(all[below(all.length)]);
    for (let i = out.length - 1; i > 0; i--) { const j = below(i + 1); [out[i], out[j]] = [out[j], out[i]]; }
    return out.join('');
  }
  window.noodleos.registerPlugin({
    name: 'Password Generator',
    icon: 'bx-key',
    description: T('Strong passwords, made in your browser and sent nowhere.'),
    desktop: {
      group: 'Tools',
      run(ui) {
        const { win, body } = open(ui, T('Password Generator'), 340, 320);
        const out = h('code', { class: 'tl-grow tl-mono', style: 'font-size:15px;overflow-wrap:anywhere' });
        const strength = h('div', { class: 'tl-muted' });
        const length = h('input', { type: 'range', min: 8, max: 64, value: 20, style: 'flex:1', 'aria-label': T('Length') }), lengthSays = h('span', { style: 'width:24px;text-align:right' });
        const boxes = Object.fromEntries([['lower', T('a–z'), true], ['upper', T('A–Z'), true], ['digits', T('0–9'), true], ['symbols', T('Symbols'), true], ['alike', T('No look-alikes (O 0, l 1)'), false]]
          .map(([key, label, on]) => { const box = h('input', { type: 'checkbox', checked: on }); return [key, { box, row: h('label', { class: 'tl-row', style: 'cursor:pointer' }, box, label) }]; }));
        const make = () => {
          const sets = ['lower', 'upper', 'digits', 'symbols'].filter(k => boxes[k].box.checked), n = Number(length.value);
          lengthSays.textContent = n;
          out.textContent = generate(n, sets, boxes.alike.box.checked) || T('Pick at least one kind of character');
          const size = sets.reduce((sum, s) => sum + (boxes.alike.box.checked ? SETS[s].replace(ALIKE, '') : SETS[s]).length, 0), bits = size ? Math.round(n * Math.log2(size)) : 0;
          strength.textContent = bits ? `${bits} ${T('bits')} · ${bits < 60 ? T('weak') : bits < 90 ? T('good') : T('strong')}` : '';
        };
        length.oninput = make;
        for (const { box } of Object.values(boxes)) box.onchange = make;
        body.append(h('div', { class: 'tl-card tl-row' }, out, copyButton(() => out.textContent),
            h('button', { class: 'btn btn-icon btn-sm', title: T('Another'), 'aria-label': T('Another'), onclick: make }, h('i', { class: 'bx bx-refresh' }))),
          strength, h('div', { class: 'tl-row' }, h('span', { class: 'tl-muted' }, T('Length')), length, lengthSays), ...Object.values(boxes).map(b => b.row));
        make();
        win.show();
      },
    },
  });
  window.noodleos.toolkit.generatePassword = generate;
})();
