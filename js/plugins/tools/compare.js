// Compare Texts: two texts side by side, and under them what differs, line
// by line: what's only in the first, what's only in the second. Paste them,
// or cable a text or a file into each side.
(() => {
  const { T, h, open } = window.noodleos.toolkit;
  /** The lines of two texts, as they follow one another: [' ' | '-' | '+', line], where '-' is only in the first and '+' only in the second. */
  function diff(a, b) {
    const x = a.split('\n'), y = b.split('\n');
    // The longest run of lines the two have in common, from each place on.
    const common = Array.from({ length: x.length + 1 }, () => new Uint32Array(y.length + 1));
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) common[i][j] = x[i] === y[j] ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1]);
    const out = [];
    let i = 0, j = 0;
    while (i < x.length && j < y.length) {
      if (x[i] === y[j]) { out.push([' ', x[i]]); i++; j++; }
      else if (common[i + 1][j] >= common[i][j + 1]) out.push(['-', x[i++]]);
      else out.push(['+', y[j++]]);
    }
    while (i < x.length) out.push(['-', x[i++]]);
    while (j < y.length) out.push(['+', y[j++]]);
    return out;
  }
  window.noodleos.registerPlugin({
    name: 'Compare Texts',
    icon: 'bx-git-compare',
    description: T('Two texts side by side, and what differs between them, line by line.'),
    desktop: { group: 'Tools' },
    node: {
      inputs: [{ name: 'first', accepts: ['text', 'file'] }, { name: 'second', accepts: ['text', 'file'] }],
      output: { produces: 'text' },
      run(inputs, output, ui) {
        const { win, body } = open(ui, T('Compare Texts'), 640, 520);
        const a = h('textarea', { style: 'flex:1;height:130px', placeholder: T('The first text'), 'aria-label': T('The first text') }), b = h('textarea', { style: 'flex:1;height:130px', placeholder: T('The second text'), 'aria-label': T('The second text') });
        const says = h('div', { class: 'tl-muted compare-says' }), out = h('div', { class: 'tl-grow tl-card tl-mono', style: 'overflow:auto;font-size:12px;padding:6px 0;white-space:pre' });
        const run = () => {
          if (a.value.split('\n').length * b.value.split('\n').length > 4e6) { says.textContent = T('These are too long to compare here.'); out.replaceChildren(); return; }
          const lines = diff(a.value, b.value), gone = lines.filter(l => l[0] === '-').length, added = lines.filter(l => l[0] === '+').length;
          says.textContent = !a.value && !b.value ? T('Paste a text on each side, or cable two texts or files in.') : gone + added === 0 ? T('They are the same.') : T('{gone} lines only in the first, {added} only in the second', { gone, added });
          out.replaceChildren(...lines.map(([kind, line]) => h('div', { 'data-line': kind, style: `padding:0 10px;${kind === '-' ? 'background:color-mix(in srgb, var(--danger) 16%, transparent)' : kind === '+' ? 'background:color-mix(in srgb, #22a06b 18%, transparent)' : ''}` }, `${kind} ${line}`)));
          // What differs, as a patch would write it: for a window that takes text.
          output.emit({ kind: 'text', value: lines.filter(l => l[0] !== ' ').map(([kind, line]) => `${kind} ${line}`).join('\n') });
        };
        a.oninput = b.oninput = run;
        // A text or a file on a cable is put on its side: a file's as the text it is.
        const taking = side => async data => {
          try { side.value = data.kind === 'text' ? data.value : await (await fetch(data.value.url)).text(); run(); }
          catch (e) { ui.notify(T("That couldn't be read: {why}", { why: e.message }), 'error'); }
          return null;
        };
        inputs.on('first', taking(a)); inputs.on('second', taking(b));
        body.append(h('div', { class: 'tl-row', style: 'flex-wrap:nowrap;align-items:stretch' }, a, b), says, out);
        run();
        win.show();
      },
    },
  });
  window.noodleos.toolkit.diff = diff;
})();
