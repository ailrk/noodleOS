// Text Toolbox: paste text, pick what to do with it. Encoding and decoding
// (Base64, URLs), tidying JSON, changing case, sorting lines, a SHA-256, and
// counting what's there. All of it in the browser.
(() => {
  const { T, h, copyButton, open } = window.noodleos.toolkit;
  const bytes = s => new TextEncoder().encode(s);
  const TOOLS = {
    'Base64: encode': s => btoa(String.fromCharCode(...bytes(s))),
    'Base64: decode': s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s+/g, '')), c => c.charCodeAt(0))),
    'URL: encode': s => encodeURIComponent(s),
    'URL: decode': s => decodeURIComponent(s),
    'JSON: tidy': s => JSON.stringify(JSON.parse(s), null, 2),
    'JSON: one line': s => JSON.stringify(JSON.parse(s)),
    'UPPER CASE': s => s.toUpperCase(),
    'lower case': s => s.toLowerCase(),
    'Title Case': s => s.toLowerCase().replace(/(^|[\s\-_])(\p{L})/gu, (_, gap, c) => gap + c.toUpperCase()),
    'Lines: sort': s => s.split('\n').sort((a, b) => a.localeCompare(b)).join('\n'),
    'Lines: remove repeats': s => [...new Set(s.split('\n'))].join('\n'),
    'Lines: reverse': s => s.split('\n').reverse().join('\n'),
    'Lines: trim each': s => s.split('\n').map(l => l.trim()).join('\n'),
    'SHA-256': async s => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes(s)))].map(b => b.toString(16).padStart(2, '0')).join(''),
  };
  window.noodleos.registerPlugin({
    name: 'Text Toolbox',
    icon: 'bx-text',
    description: T('Encode and decode Base64 and URLs, tidy JSON, change case, sort lines, hash, and count words: all in your browser.'),
    desktop: {
      group: 'Tools',
      run(ui) {
        const { win, body } = open(ui, T('Text Toolbox'), 520, 440);
        const input = h('textarea', { class: 'tl-grow', placeholder: T('Paste or type text here'), 'aria-label': T('Text') });
        const output = h('textarea', { class: 'tl-grow', readonly: true, 'aria-label': T('Result') });
        const pick = h('select', { 'aria-label': T('What to do') }, ...Object.keys(TOOLS).map(name => h('option', { value: name }, T(name))));
        const counts = h('span', { class: 'tl-muted tl-grow' });
        const run = async () => {
          const s = input.value;
          counts.textContent = T('{chars} characters · {words} words · {lines} lines', { chars: [...s].length, words: (s.trim().match(/\S+/g) ?? []).length, lines: s ? s.split('\n').length : 0 });
          try { output.value = s ? await TOOLS[pick.value](s) : ''; output.style.color = ''; }
          catch { output.value = T("That can't be done with this text."); output.style.color = 'var(--danger)'; }
        };
        input.oninput = run; pick.onchange = run;
        body.append(input, h('div', { class: 'tl-row' }, pick, counts,
          h('button', { class: 'btn btn-sm', title: T('Use the result as the text'), onclick: () => { input.value = output.value; run(); } }, h('i', { class: 'bx bx-up-arrow-alt' })), copyButton(() => output.value)), output);
        run();
        win.show();
      },
    },
  });
  window.noodleos.toolkit.textTools = TOOLS;
})();
