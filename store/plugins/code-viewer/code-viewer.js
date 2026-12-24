// Code viewer: source files open read with their lines numbered and their
// comments, strings, numbers and keywords told apart; the pencil opens the
// text editor. It colours by a few rules that suit most languages, not by
// knowing each one: enough to read by.
(() => {
  const { T } = window.noodleos.toolkit;
  const { h } = window.noodleos;
  const V = window.noodleos.viewers;
  const KINDS = ['js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py', 'hs', 'c', 'h', 'cpp', 'hpp', 'cc', 'rs', 'go', 'java', 'kt', 'swift', 'rb', 'php', 'lua', 'sh', 'bash', 'zsh', 'fish',
    'css', 'scss', 'sql', 'nix', 'toml', 'yaml', 'yml', 'ini', 'conf', 'cabal', 'el', 'lisp', 'clj', 'ex', 'erl', 'ml', 'zig', 'dart', 'r', 'pl', 'vim', 'diff', 'patch', 'makefile', 'dockerfile', 'cmake'];
  const WORDS = new Set(('if else elif then fi for while do done loop break continue return yield function fn func def lambda class struct enum union interface trait impl type typedef data newtype instance where let var const val mut ' +
    'static final public private protected import export from module package use using namespace include require as in of is not and or new delete try catch except finally throw raise with match case switch default ' +
    'when unless begin end async await true false null nil none None True False void int float double char bool string self this super extends implements deriving forall pub crate mod select insert update create table').split(' '));
  // Which sign starts a comment that runs to the line's end, by the file's ending.
  const HASH = new Set(['py', 'sh', 'bash', 'zsh', 'fish', 'rb', 'toml', 'yaml', 'yml', 'ini', 'conf', 'nix', 'r', 'pl', 'makefile', 'dockerfile', 'cmake', 'ex']);
  const DASH = new Set(['hs', 'sql', 'lua', 'cabal', 'elm']);
  const SEMI = new Set(['el', 'lisp', 'clj', 'ini']);
  document.head.append(h('style', {}, `
    .cv { display: grid; grid-template-columns: auto 1fr; font: 12.5px/1.55 ui-monospace, Menlo, Consolas, monospace; tab-size: 4; background: var(--background1); min-height: 100%; }
    .cv-nums { padding: 10px 10px 10px 14px; text-align: right; color: var(--muted); user-select: none; border-right: 1px solid var(--border); white-space: pre; }
    .cv-code { padding: 10px 14px; margin: 0; white-space: pre; overflow-x: auto; user-select: text; }
    .cv-c { color: var(--muted); font-style: italic; } .cv-s { color: #2e9e5b; } .cv-n { color: #d4884a; } .cv-k { color: var(--primary); font-weight: 600; }
  `));
  /** The text as spans: a piece is a comment, a string, a number, a word that's a keyword, or as it is. */
  function coloured(text, ending) {
    const line = HASH.has(ending) ? '#' : DASH.has(ending) ? '--' : SEMI.has(ending) ? ';' : '//';
    const block = DASH.has(ending) && ending === 'hs' ? ['{-', '-}'] : HASH.has(ending) || SEMI.has(ending) ? null : ['/*', '*/'];
    const out = [];
    const put = (kind, piece) => out.push(kind ? h('span', { class: 'cv-' + kind }, piece) : piece);
    let at = 0, plain = '';
    const flush = () => { if (plain) { out.push(plain); plain = ''; } };
    while (at < text.length) {
      const rest = text.slice(at, at + 3), c = text[at];
      if (rest.startsWith(line) && (line !== '#' || at === 0 || /[\s;({]/.test(text[at - 1]))) { const end = text.indexOf('\n', at); flush(); put('c', text.slice(at, end < 0 ? text.length : end)); at = end < 0 ? text.length : end; }
      else if (block && rest.startsWith(block[0])) { const end = text.indexOf(block[1], at + 2); flush(); put('c', text.slice(at, end < 0 ? text.length : end + 2)); at = end < 0 ? text.length : end + 2; }
      else if (c === '"' || c === "'" || c === '`') {
        let end = at + 1;
        while (end < text.length && text[end] !== c && (c === '`' || text[end] !== '\n')) end += text[end] === '\\' ? 2 : 1;
        // (An apostrophe that closes nothing on its line is one: a prime, a contraction in a comment-less file.)
        if (c === "'" && text[end] !== c) { plain += c; at++; continue; }
        flush(); put('s', text.slice(at, end + 1)); at = end + 1;
      }
      else if (/[0-9]/.test(c) && !/[\w$]/.test(text[at - 1] ?? '')) { const m = /^(0x[\da-f_]+|\d[\d_]*\.?[\d_]*(e[+-]?\d+)?)/i.exec(text.slice(at, at + 40)); flush(); put('n', m[0]); at += m[0].length; }
      else if (/[A-Za-z_]/.test(c)) { const m = /^[A-Za-z_][\w]*/.exec(text.slice(at, at + 80)); if (WORDS.has(m[0])) { flush(); put('k', m[0]); } else plain += m[0]; at += m[0].length; }
      else { plain += c; at++; }
    }
    flush();
    return out;
  }
  async function run(file, ui) {
    const view = V.frame(ui, file, { width: 820, height: 620, tools: [V.editButton(ui, file)] });
    try {
      const bytes = await V.bytesOf(file, view);
      if (bytes.length > 1_500_000) throw new Error(T('it is too long to colour: open it in the editor'));
      const text = new TextDecoder().decode(bytes), ending = file.fileName.toLowerCase().split('.').pop();
      const lines = text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
      view.body.replaceChildren(h('div', { class: 'cv' },
        h('div', { class: 'cv-nums' }, Array.from({ length: lines }, (_, n) => n + 1).join('\n')),
        h('pre', { class: 'cv-code' }, ...coloured(text, ending))));
    } catch (e) { view.fail(e); }
  }
  window.noodleos.registerPlugin({
    name: 'Code viewer',
    icon: 'bx-code-alt',
    description: T('Source files open with numbered lines and their comments, strings, numbers and keywords in colour. The pencil opens the editor.'),
    viewer: [{ mime: 'text/x-', ext: KINDS, script: run }],
  });
})();
