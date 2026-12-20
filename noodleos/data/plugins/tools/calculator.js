// Calculator: type a sum or press the keys. It reads what's written, with
// brackets and the usual order: 2 + 3 × (4 − 1)², sqrt(2), 15% of something
// as 0.15 × it. Earlier results are kept below, for the session; a click puts
// one back.
(() => {
  const { T, h, open } = window.noodleos.toolkit;
  const FUNCTIONS = { sqrt: Math.sqrt, sin: Math.sin, cos: Math.cos, tan: Math.tan, ln: Math.log, log: Math.log10, abs: Math.abs, round: Math.round };
  const CONSTANTS = { pi: Math.PI, e: Math.E };

  /** What a sum comes to. Throws (with words for the person) if it isn't one. */
  function evaluate(text) {
    const tokens = text.replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-').replace(/,/g, '.').match(/\d*\.?\d+(?:e[+-]?\d+)?|[a-z]+|[-+*/^%()]/gi) ?? [];
    if (tokens.join('') !== text.replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-').replace(/,/g, '.').replace(/\s+/g, '')) throw new Error(T("That isn't a sum"));
    let at = 0;
    const peek = () => tokens[at], take = () => tokens[at++];
    // The usual order: brackets and functions, powers, signs, × and ÷, + and −.
    const atom = () => {
      const t = take();
      if (t === undefined) throw new Error(T('Something is missing'));
      if (t === '(') { const v = sum(); if (take() !== ')') throw new Error(T('A bracket is left open')); return v; }
      if (/^[\d.]/.test(t)) return Number(t);
      const name = t.toLowerCase();
      if (name in FUNCTIONS) { if (take() !== '(') throw new Error(T('{name} needs brackets', { name })); const v = sum(); if (take() !== ')') throw new Error(T('A bracket is left open')); return FUNCTIONS[name](v); }
      if (name in CONSTANTS) return CONSTANTS[name];
      throw new Error(T("That isn't a sum"));
    };
    const percent = () => { let v = atom(); while (peek() === '%') { take(); v /= 100; } return v; };
    const power = () => { const base = percent(); return peek() === '^' ? (take(), base ** signed()) : base; };
    const signed = () => peek() === '-' ? (take(), -signed()) : peek() === '+' ? (take(), signed()) : power();
    const product = () => { let v = signed(); for (;;) { if (peek() === '*') { take(); v *= signed(); } else if (peek() === '/') { take(); v /= signed(); } else return v; } };
    const sum = () => { let v = product(); for (;;) { if (peek() === '+') { take(); v += product(); } else if (peek() === '-') { take(); v -= product(); } else return v; } };
    const value = sum();
    if (at < tokens.length) throw new Error(T("That isn't a sum"));
    if (!Number.isFinite(value)) throw new Error(T("That can't be worked out"));
    return value;
  }
  const shown = v => String(Number(v.toPrecision(12)));

  window.noodleos.registerPlugin({
    name: 'Calculator',
    icon: 'bx-calculator',
    description: T('Type a sum or press the keys: brackets, powers, percent, roots and the rest, worked out in the usual order.'),
    desktop: {
      group: 'Tools',
      run(ui) {
        const { win, body } = open(ui, T('Calculator'), 280, 480);
        const input = h('input', { type: 'text', class: 'tl-mono', style: 'width:100%;font-size:18px;text-align:right', placeholder: '0', 'aria-label': T('Sum'), autocomplete: 'off', spellcheck: 'false' });
        const result = h('div', { class: 'tl-big', style: 'text-align:right;min-height:36px;overflow:hidden;text-overflow:ellipsis' }, '0');
        const history = h('div', { class: 'tl-grow', style: 'overflow:auto;display:flex;flex-direction:column;gap:2px' });
        const preview = () => { try { result.textContent = input.value.trim() ? shown(evaluate(input.value)) : '0'; result.classList.remove('tl-muted'); } catch { result.classList.add('tl-muted'); } };
        const equals = () => {
          if (!input.value.trim()) return;
          try {
            const v = shown(evaluate(input.value)), sum = input.value;
            history.prepend(h('button', { class: 'btn btn-sm', style: 'justify-content:space-between;font-variant-numeric:tabular-nums', title: T('Use this again'), onclick: () => { input.value = sum; preview(); input.focus(); } },
              h('span', { class: 'tl-muted' }, sum), h('span', {}, '= ' + v)));
            input.value = v; preview();
          } catch (e) { result.textContent = e.message; result.classList.add('tl-muted'); }
        };
        const press = key => {
          if (key === '=') equals();
          else if (key === 'C') { input.value = ''; preview(); }
          else if (key === '⌫') { input.value = input.value.slice(0, -1); preview(); }
          else { input.value += key; preview(); }
          input.focus();
        };
        const KEYS = ['C', '(', ')', '⌫', '7', '8', '9', '÷', '4', '5', '6', '×', '1', '2', '3', '−', '0', '.', '%', '+', 'sqrt(', '^', 'pi', '='];
        const pad = h('div', { style: 'display:grid;grid-template-columns:repeat(4,1fr);gap:6px' },
          ...KEYS.map(k => h('button', { class: 'btn' + (k === '=' ? ' btn-accent' : ''), style: 'padding:9px 0;justify-content:center;font-size:15px', onclick: () => press(k) }, k === 'sqrt(' ? '√' : k === 'pi' ? 'π' : k)));
        input.addEventListener('input', preview);
        input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); equals(); } });
        body.append(input, result, pad, history);
        win.show();
        input.focus();
      },
    },
  });
  window.noodleos.toolkit.evaluate = evaluate;
})();
