// Dice: roll one to six dice, of four to twenty sides.
(() => {
  const el = (tag, style, text) => { const e = document.createElement(tag); e.style.cssText = style ?? ''; if (text !== undefined) e.textContent = text; return e; };
  /** A number from 1 to `sides`, every one as likely as another. */
  const roll = sides => { const most = Math.floor(0x100000000 / sides) * sides, d = new Uint32Array(1); do crypto.getRandomValues(d); while (d[0] >= most); return d[0] % sides + 1; };
  window.noodleos.registerPlugin({
    name: 'Dice',
    icon: 'bx-dice-5',
    description: 'Roll dice: one to six of them, with four to twenty sides.',
    desktop: {
      run(ui) {
        const win = ui.window({ title: 'Dice', width: 280, height: 240 });
        const body = el('div', 'height:100%;box-sizing:border-box;display:flex;flex-direction:column;gap:12px;padding:14px;align-items:center');
        const dice = el('div', 'flex:1;display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:center');
        const total = el('div', 'font-size:13px;color:var(--muted)');
        const pick = (values, value) => { const s = el('select', 'padding:5px 8px;border-radius:8px;border:1px solid var(--border);background:var(--background2);color:inherit;font:inherit'); for (const v of values) { const o = el('option', '', String(v)); o.selected = v === value; s.append(o); } return s; };
        const count = pick([1, 2, 3, 4, 5, 6], 2), sides = pick([4, 6, 8, 10, 12, 20], 6);
        const go = el('button', '', 'Roll'); go.className = 'btn btn-accent';
        const throwThem = () => {
          const rolled = Array.from({ length: Number(count.value) }, () => roll(Number(sides.value)));
          dice.replaceChildren(...rolled.map(n => el('div', 'width:44px;height:44px;display:grid;place-items:center;border-radius:10px;font-size:20px;font-weight:700;background:var(--background3);border:1px solid var(--border)', String(n))));
          total.textContent = rolled.length > 1 ? 'Together: ' + rolled.reduce((a, b) => a + b, 0) : '';
        };
        go.addEventListener('click', throwThem);
        const row = el('div', 'display:flex;gap:8px;align-items:center');
        row.append(count, el('span', 'color:var(--muted)', 'd'), sides, go);
        body.append(dice, total, row);
        win.body.style.padding = '0';
        win.body.append(body);
        throwThem();
        win.show();
      },
    },
  });
})();
