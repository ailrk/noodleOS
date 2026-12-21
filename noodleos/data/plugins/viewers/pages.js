// Markdown, JSON (set out as a tree, or as it is), web pages, PDFs, and
// what's in a zip, shown in a window. A web page is shown in a frame that
// can't reach noodleOS (and runs no scripts until asked to).
(() => {
  const T = window.noodleos.t ?? (s => s);
  const { h } = window.noodleos;
  const V = window.noodleos.viewers;
  const { frame, bytesOf, saver, editButton, beside, safeLink, unzip } = V;
  document.head.append(h('style', {}, `
    .vw-md { box-sizing: border-box; max-width: 860px; margin: 0 auto; padding: 28px 40px 56px; color: var(--frontground); font: 15px/1.65 system-ui, -apple-system, 'Segoe UI', sans-serif; overflow-wrap: anywhere; }
    .vw-md > :first-child { margin-top: 0; }
    .vw-md :is(h1, h2, h3, h4, h5, h6) { margin: 1.5em 0 .55em; line-height: 1.25; font-weight: 650; color: inherit; letter-spacing: -0.01em; }
    .vw-md h1 { font-size: 1.9em; padding-bottom: .3em; border-bottom: 1px solid var(--border); }
    .vw-md h2 { font-size: 1.45em; padding-bottom: .25em; border-bottom: 1px solid var(--border); }
    .vw-md h3 { font-size: 1.2em; } .vw-md h4 { font-size: 1.05em; } .vw-md h5 { font-size: .95em; } .vw-md h6 { font-size: .9em; color: var(--muted); }
    .vw-md p { margin: 0 0 1em; white-space: normal; }
    .vw-md :is(ul, ol) { margin: 0 0 1em; padding-left: 1.7em; }
    .vw-md ul { list-style: disc outside; } .vw-md ul ul { list-style-type: circle; } .vw-md ul ul ul { list-style-type: square; }
    .vw-md ol { list-style: decimal outside; } .vw-md ol ol { list-style-type: lower-alpha; } .vw-md ol ol ol { list-style-type: lower-roman; }
    .vw-md strong { font-weight: 700; } .vw-md em { font-style: italic; } .vw-md s { text-decoration: line-through; }
    .vw-md li { margin: .2em 0; } .vw-md li > :is(ul, ol) { margin: .2em 0 .2em; } .vw-md li > p { margin: .4em 0; }
    .vw-md li.vw-task { list-style: none; margin-left: -1.4em; } .vw-md li.vw-task > input { margin: 0 .5em 0 0; vertical-align: -1px; }
    .vw-md a { color: var(--primary); text-decoration: none; } .vw-md a:hover { text-decoration: underline; }
    .vw-md :is(code, pre) { font: 0.88em/1.55 ui-monospace, 'Cascadia Mono', Menlo, Consolas, monospace; }
    .vw-md code { padding: .15em .4em; border-radius: 5px; background: var(--background3); }
    .vw-md pre { position: relative; margin: 0 0 1em; padding: 12px 14px; border-radius: 8px; border: 1px solid var(--border); background: var(--background1); overflow: auto; white-space: pre; }
    .vw-md pre code { padding: 0; background: none; font-size: 1em; }
    .vw-md pre[data-lang]::after { content: attr(data-lang); position: absolute; top: 6px; right: 10px; font: 600 10px system-ui, sans-serif; letter-spacing: .05em; text-transform: uppercase; color: var(--muted); }
    .vw-md blockquote { margin: 0 0 1em; padding: .1em 1em; border-left: 3px solid var(--border); color: var(--muted); }
    .vw-md blockquote > :last-child { margin-bottom: .4em; } .vw-md blockquote > :first-child { margin-top: .4em; }
    .vw-md hr { border: 0; border-top: 1px solid var(--border); margin: 1.8em 0; }
    .vw-md img { max-width: 100%; height: auto; border-radius: 6px; vertical-align: middle; }
    .vw-md-table { overflow-x: auto; margin: 0 0 1em; }
    .vw-md-both { display: flex; height: 100%; min-height: 0; }
    .vw-md-both > * { flex: 1; min-width: 0; overflow: auto; }
    .vw-md-both .vw-md { padding: 18px 24px 40px; font-size: 14px; }
    .vw-md-source { box-sizing: border-box; resize: none; padding: 18px; border: 0; border-right: 1px solid var(--border); outline: none; background: var(--background1); color: var(--frontground); font: 13px/1.6 ui-monospace, 'Cascadia Mono', Menlo, Consolas, monospace; tab-size: 2; }
    .vw-md table { border-collapse: collapse; font-size: .95em; }
    .vw-md :is(th, td) { padding: 6px 12px; border: 1px solid var(--border); text-align: left; vertical-align: top; }
    .vw-md th { background: var(--background3); font-weight: 600; }
    .vw-md tbody tr:nth-child(even) { background: color-mix(in srgb, var(--frontground) 3%, transparent); }
    .vw-frame { flex: 1; width: 100%; border: 0; background: #fff; }
    .vw-switch { display: inline-flex; padding: 2px; border-radius: 8px; background: var(--background3); }
    .vw-switch button { padding: 3px 10px; border: 0; border-radius: 6px; background: none; color: var(--muted); font: inherit; cursor: pointer; }
    .vw-switch button[aria-pressed=true] { background: var(--background1); color: var(--frontground); font-weight: 600; box-shadow: var(--shadow-sm); }
    .vw-switch button:disabled { opacity: .45; cursor: default; }
    .vw-json, .vw-json-original { margin: 0; padding: 12px 14px; font: 12.5px/1.6 ui-monospace, Menlo, Consolas, monospace; background: var(--background1); min-height: 100%; box-sizing: border-box; }
    .vw-json-original { white-space: pre-wrap; overflow-wrap: anywhere; }
    .vw-json-line { white-space: pre-wrap; overflow-wrap: anywhere; padding-left: 16px; }
    .vw-json-inside { margin-left: 7px; padding-left: 12px; border-left: 1px solid var(--border); display: none; }
    .vw-json-fold { position: relative; cursor: pointer; border-radius: 4px; }
    .vw-json-fold:hover { background: var(--background3); }
    .vw-json-fold > i { position: absolute; left: 0; top: 0.2em; font-size: 14px; color: var(--muted); transition: rotate .12s ease; }
    .vw-json-count { margin: 0 6px; padding: 0 6px; border-radius: 999px; background: var(--background3); color: var(--muted); font-size: 11px; }
    .is-open > .vw-json-inside { display: block; }
    .is-open > .vw-json-fold > i { rotate: 90deg; }
    .is-open > .vw-json-fold > .vw-json-count, .is-open > .vw-json-fold > .vw-json-close { display: none; }
    div:not(.is-open) > .vw-json-fold + .vw-json-inside + .vw-json-line { display: none; }
    .vw-json-key { color: #9a3fb5; } .vw-json-string { color: #2f8f4e; } .vw-json-number { color: #2a6fdb; } .vw-json-bool { color: #c2512a; } .vw-json-null { color: var(--muted); font-style: italic; }
  `));

  // ---------------------------------------------------------------------
  // Markdown
  // ---------------------------------------------------------------------
  /**
   * Markdown as elements, the way it's commonly written (CommonMark, with the
   * tables, task lists and struck-out text people expect): headings of both
   * kinds, lists inside lists, quotes, code (fenced, with its language, or
   * indented), tables with their columns' alignment, rules, links (inline, by
   * reference, bare), pictures, emphasis, line breaks. What it doesn't take
   * for Markdown is shown as the text it is: nothing a file says becomes markup.
   */
  function markdown(source, params) {
    const lines = source.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n');
    // Links named once and used by name: [text][name], with "[name]: address" somewhere.
    const named = {};
    for (let i = 0; i < lines.length; i++) {
      const m = /^ {0,3}\[([^\]]+)\]:\s*<?(\S+?)>?(?:\s+["'(].*["')])?\s*$/.exec(lines[i]);
      if (m) { named[m[1].toLowerCase()] = m[2]; lines[i] = ''; }
    }
    const addressOf = url => /^(https?:|data:image\/)/i.test(url) ? url : beside(params, url);
    const link = (url, children) => {
      const to = safeLink(url) ?? (url.startsWith('#') ? url : null);
      return to ? h('a', { href: to, target: to.startsWith('#') ? null : '_blank', rel: 'noopener noreferrer' }, ...children) : h('span', {}, ...children);
    };
    // What's inside a line: the first of these that matches, from the left; the rest is text.
    const INLINE = new RegExp([
      /\\(?<taken>[\\`*_{}\[\]()#+\-.!|~<>])/,                                       // a character taken as itself
      /(?<ticks>`+)(?<code>[\s\S]+?)\k<ticks>(?!`)/,
      /!\[(?<alt>[^\]]*)\]\(\s*<?(?<src>[^)\s>]+)>?(?:\s+["'][^"']*["'])?\s*\)/,
      /\[(?<text>(?:[^\[\]]|\[[^\]]*\])+)\]\(\s*<?(?<href>[^)\s>]*)>?(?:\s+["'][^"']*["'])?\s*\)/,
      /\[(?<reftext>(?:[^\[\]]|\[[^\]]*\])+)\]\[(?<ref>[^\]]*)\]/,                    // a link by name
      /<(?<angled>(?:https?:\/\/|mailto:)[^>\s]+)>/,
      /\b(?<bare>https?:\/\/[^\s<>]*[^\s<>.,;:!?)\]}'"])/,
      /(?<both>\*\*\*|___)(?=\S)(?<bothtext>[\s\S]*?\S)(?<!\\)\k<both>/,              // strong and emphasised
      /(?<strong>\*\*|__)(?=\S)(?<strongtext>[\s\S]*?\S)(?<!\\)\k<strong>/,
      /(?<em>\*|_)(?=\S)(?<emtext>[\s\S]*?\S)(?<!\\)\k<em>(?![\w*])/,
      /~~(?=\S)(?<struck>[\s\S]*?\S)~~/,
      /(?<br>(?: {2,}|\\)\n|<br\s*\/?>)/,
    ].map(r => r.source).join('|'), 'g');
    const inline = (text) => {
      const out = [];
      let last = 0, m;
      INLINE.lastIndex = 0;
      while ((m = INLINE.exec(text))) {
        const g = m.groups;
        // (An underscore inside a word is part of the word: snake_case_names.)
        if ((g.em ?? g.strong ?? g.both ?? '')[0] === '_' && /\w/.test(text[m.index - 1] ?? '')) { INLINE.lastIndex = m.index + 1; continue; }
        if (m.index > last) out.push(text.slice(last, m.index));
        const at = INLINE.lastIndex;
        if (g.taken !== undefined) out.push(g.taken);
        else if (g.ticks) out.push(h('code', {}, g.code.replace(/\n/g, ' ').replace(/^ (.*) $/, '$1')));
        else if (g.src !== undefined) out.push(h('img', { alt: g.alt, src: addressOf(g.src), loading: 'lazy' }));
        else if (g.href !== undefined) out.push(link(g.href, inline(g.text)));
        else if (g.reftext !== undefined) { const to = named[(g.ref || g.reftext).toLowerCase()]; out.push(to ? link(to, inline(g.reftext)) : m[0]); }
        else if (g.angled) out.push(link(g.angled, [g.angled.replace(/^mailto:/, '')]));
        else if (g.bare) out.push(link(g.bare, [g.bare]));
        else if (g.both) out.push(h('strong', {}, h('em', {}, ...inline(g.bothtext))));
        else if (g.strong) out.push(h('strong', {}, ...inline(g.strongtext)));
        else if (g.em) out.push(h('em', {}, ...inline(g.emtext)));
        else if (g.struck !== undefined) out.push(h('s', {}, ...inline(g.struck)));
        else out.push(h('br'));
        INLINE.lastIndex = last = at;
      }
      if (last < text.length) out.push(text.slice(last));
      return out;
    };

    const ITEM = /^( *)([-*+]|\d{1,9}[.)])( +|$)/, RULE = /^ {0,3}([-*_])( *\1){2,} *$/, FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)/;
    const cells = line => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, '|'));
    const startsBlock = line => /^ {0,3}(#{1,6}(\s|$)|>|```|~~~)/.test(line) || ITEM.test(line) || RULE.test(line);
    /**
     * The blocks of some lines: called again for what's inside a quote or a
     * list item. `tight`: an item of a list of short things, whose first
     * paragraph is its words, not a paragraph of them.
     */
    const blocks = (ls, tight = false) => {
      const out = [];
      for (let i = 0; i < ls.length; i++) {
        const line = ls[i];
        let m;
        if (line.trim() === '') continue;
        if ((m = FENCE.exec(line))) {
          const code = [], indent = line.search(/\S/);
          for (i++; i < ls.length && !new RegExp(`^ {0,3}${m[1][0]}{${m[1].length},}\\s*$`).test(ls[i]); i++) code.push(ls[i].slice(Math.min(indent, ls[i].search(/\S|$/))));
          out.push(h('pre', { 'data-lang': m[2] || null }, h('code', {}, code.join('\n'))));
        } else if (/^ {4}/.test(line)) {
          const code = [];
          for (; i < ls.length && (/^ {4}/.test(ls[i]) || ls[i].trim() === ''); i++) code.push(ls[i].slice(4));
          i--;
          out.push(h('pre', {}, h('code', {}, code.join('\n').replace(/\n+$/, ''))));
        } else if ((m = /^ {0,3}(#{1,6})(?:\s+(.*?))?(?:\s+#+)?\s*$/.exec(line))) {
          const text = m[2] ?? '';
          out.push(h('h' + m[1].length, { id: text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || null }, ...inline(text)));
        } else if (RULE.test(line)) out.push(h('hr'));
        else if (/^ {0,3}>/.test(line)) {
          const quoted = [];
          // (A quote goes on through lines that don't say they're in it, until a blank one.)
          for (; i < ls.length && (/^ {0,3}>/.test(ls[i]) || (ls[i].trim() !== '' && quoted.length && !startsBlock(ls[i]))); i++) quoted.push(ls[i].replace(/^ {0,3}> ?/, ''));
          i--;
          out.push(h('blockquote', {}, ...blocks(quoted)));
        } else if ((m = ITEM.exec(line)) && m[1].length < 4) {
          const ordered = /\d/.test(m[2]), base = m[1].length, items = [];
          let loose = false;
          for (; i < ls.length; i++) {
            const mark = ITEM.exec(ls[i]);
            if (mark && mark[1].length <= base + 1 && /\d/.test(mark[2]) === ordered) {
              if (mark[1].length < base) break;
              // What belongs to the item stands as far in as its text does.
              items.push({ inset: mark[0].length, lines: [ls[i].slice(mark[0].length)] });
            } else if (ls[i].trim() === '') {
              // A blank line: the item goes on only if what follows is set in under it.
              const next = ls.slice(i + 1).find(l => l.trim() !== '');
              if (next === undefined || next.search(/\S/) < Math.min(items[items.length - 1].inset, base + 2)) { const again = next !== undefined && ITEM.exec(next); if (!(again && again[1].length === base && /\d/.test(again[2]) === ordered)) break; loose = true; continue; }
              items[items.length - 1].lines.push('');
              if (!ITEM.test(next)) loose = true;
            } else if (ls[i].search(/\S/) >= base + 2 || !startsBlock(ls[i])) {
              const item = items[items.length - 1];
              item.lines.push(ls[i].slice(Math.min(item.inset, ls[i].search(/\S/))));
            } else break;
          }
          i--;
          const start = ordered ? parseInt(m[2], 10) : null;
          out.push(h(ordered ? 'ol' : 'ul', { start: start !== null && start !== 1 ? start : null }, ...items.map(item => {
            const task = /^\[( |x|X)\]\s+/.exec(item.lines[0]);
            if (task) item.lines[0] = item.lines[0].slice(task[0].length);
            return h('li', { class: task ? 'vw-task' : null }, task ? h('input', { type: 'checkbox', disabled: true, checked: task[1] !== ' ' }) : null, ...blocks(item.lines, !loose));
          })));
        } else if (line.includes('|') && /^ {0,3}\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(ls[i + 1] ?? '') && (ls[i + 1] ?? '').includes('-')) {
          const head = cells(line), align = cells(ls[i + 1]).map(c => /^:-+:$/.test(c) ? 'center' : /-:$/.test(c) ? 'right' : /^:-/.test(c) ? 'left' : null), rows = [];
          for (i += 2; i < ls.length && ls[i].trim() !== '' && ls[i].includes('|'); i++) rows.push(cells(ls[i]));
          i--;
          const cell = (tag, c, n) => h(tag, { style: align[n] ? `text-align:${align[n]}` : null }, ...inline(c ?? ''));
          out.push(h('div', { class: 'vw-md-table' }, h('table', {}, h('thead', {}, h('tr', {}, ...head.map((c, n) => cell('th', c, n)))),
            h('tbody', {}, ...rows.map(r => h('tr', {}, ...head.map((_, n) => cell('td', r[n], n))))))));
        } else {
          const para = [line.trimStart()];
          for (; i + 1 < ls.length && ls[i + 1].trim() !== ''; i++) {
            // A line of = or - under words makes them a heading.
            const under = /^ {0,3}(=+|-+) *$/.exec(ls[i + 1]);
            if (under) { out.push(h(under[1][0] === '=' ? 'h1' : 'h2', {}, ...inline(para.join('\n')))); para.length = 0; i++; break; }
            if (startsBlock(ls[i + 1])) break;
            para.push(ls[i + 1].trimStart());
          }
          if (para.length) {
            const words = inline(para.join('\n'));
            if (tight && out.length === 0) out.push(...words); else out.push(h('p', {}, ...words));
          }
        }
      }
      return out;
    };
    return blocks(lines);
  }
  /** A Markdown file as the page it makes; and, to write it, its text beside the page, which follows what's typed. */
  async function md(params, ui) {
    const write = h('button', { class: 'btn btn-sm', title: T('Write'), 'aria-label': T('Write'), 'aria-pressed': 'false' }, h('i', { class: 'bx bx-edit-alt' }));
    const view = frame(ui, params, { width: 780, tools: [write] });
    try {
      const whole = new TextDecoder().decode(await bytesOf(params, view)), eol = whole.includes('\r\n') ? '\r\n' : '\n';
      let source = whole.replace(/\r\n/g, '\n'), soon = 0;
      const page = h('div', { class: 'vw-md' });
      const text = h('textarea', { class: 'vw-md-source', spellcheck: 'false', 'aria-label': T('Markdown') });
      const side = h('div', { class: 'vw-md-side' }), both = h('div', { class: 'vw-md-both' }, text, side);
      const read = () => page.replaceChildren(...markdown(source, params));
      // (Saved with the line ends it came with.)
      const keep = saver(ui, params, view, () => eol === '\n' ? source : source.replace(/\n/g, eol));
      view.bar.lastChild.before(keep.button);
      text.addEventListener('input', () => { source = text.value; keep.changed(); clearTimeout(soon); soon = setTimeout(read, 150); });
      text.addEventListener('keydown', e => { if (e.key === 'Tab' && !e.shiftKey) { e.preventDefault(); text.setRangeText('  ', text.selectionStart, text.selectionEnd, 'end'); text.dispatchEvent(new Event('input')); } });
      write.addEventListener('click', () => {
        const on = write.getAttribute('aria-pressed') !== 'true';
        write.setAttribute('aria-pressed', String(on));
        write.style.color = on ? 'var(--primary)' : '';
        if (on) { text.value = source; side.append(page); view.body.replaceChildren(both); text.focus(); }
        else view.body.replaceChildren(page);
      });
      read();
      view.body.replaceChildren(page);
    } catch (e) { view.fail(e); }
  }

  // ---------------------------------------------------------------------
  // JSON
  // ---------------------------------------------------------------------
  /**
   * A JSON value as a tree: objects and lists fold, and say how much is in
   * them when folded. What's inside one is only drawn when it's opened, so a
   * large file opens at once. `depth`: how far down it starts open.
   */
  function jsonTree(value, depth = 2) {
    const leaf = v => v === null ? h('span', { class: 'vw-json-null' }, 'null')
      : typeof v === 'string' ? h('span', { class: 'vw-json-string' }, JSON.stringify(v))
      : h('span', { class: typeof v === 'number' ? 'vw-json-number' : 'vw-json-bool' }, String(v));
    const node = (key, v, open, last) => {
      const name = key === null ? null : [h('span', { class: 'vw-json-key' }, typeof key === 'number' ? String(key) : JSON.stringify(key)), ': '];
      if (v === null || typeof v !== 'object') return h('div', { class: 'vw-json-line' }, name, leaf(v), last ? null : ',');
      const list = Array.isArray(v), entries = list ? v.map((x, i) => [i, x]) : Object.entries(v);
      const [left, right] = list ? ['[', ']'] : ['{', '}'];
      if (entries.length === 0) return h('div', { class: 'vw-json-line' }, name, left + right, last ? null : ',');
      const inside = h('div', { class: 'vw-json-inside' });
      const count = h('span', { class: 'vw-json-count' }, list ? T('{n} items', { n: entries.length }) : T('{n} keys', { n: entries.length }));
      const head = h('div', { class: 'vw-json-line vw-json-fold', role: 'button', tabindex: '0', 'aria-expanded': 'false' }, h('i', { class: 'bx bx-chevron-right' }), name, left, count, h('span', { class: 'vw-json-close' }, right + (last ? '' : ',')));
      const foot = h('div', { class: 'vw-json-line' }, right + (last ? '' : ','));
      const box = h('div', {}, head, inside, foot);
      const set = (on) => {
        // (Drawn the first time it's opened; lists of thousands, a part at a time.)
        if (on && !inside.firstChild) {
          const more = (from) => {
            const part = entries.slice(from, from + 500);
            inside.append(...part.map(([k, x], i) => node(list ? null : k, x, false, from + i === entries.length - 1)));
            if (from + 500 < entries.length) {
              const next = h('button', { class: 'btn btn-sm', style: 'margin:4px 0' }, T('Show more ({n} left)', { n: entries.length - from - 500 }));
              next.addEventListener('click', () => { next.remove(); more(from + 500); });
              inside.append(next);
            }
          };
          more(0);
        }
        box.classList.toggle('is-open', on);
        head.setAttribute('aria-expanded', String(on));
      };
      head.addEventListener('click', () => set(!box.classList.contains('is-open')));
      head.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); head.click(); } });
      set(open);
      // What's open to start with opens its own children one level less deep.
      if (open && depth > 1) for (const child of inside.children) if (child.firstChild?.classList?.contains('vw-json-fold') && inside.children.length <= 50) child.firstChild.click();
      return box;
    };
    return h('div', { class: 'vw-json' }, node(null, value, true, true));
  }

  async function json(params, ui) {
    // The file as it is, or set out: a switch between the two.
    const says = h('span', { style: 'color:var(--muted)' });
    const pick = h('div', { class: 'vw-switch', role: 'group', 'aria-label': T('How it is shown') });
    const all = h('button', { class: 'btn btn-icon btn-sm', title: T('Open everything'), 'aria-label': T('Open everything') }, h('i', { class: 'bx bx-expand-vertical' }));
    const view = frame(ui, params, { width: 720, tools: [says, all, pick, editButton(ui, params)] });
    try {
      const source = new TextDecoder().decode(await bytesOf(params, view)).replace(/^\uFEFF/, '');
      let value, wrong = null;
      try { value = JSON.parse(source); } catch (e) { wrong = e.message; }
      const original = h('pre', { class: 'vw-json-original' }, source);
      let tree = null;
      const show = (which) => {
        for (const b of pick.children) b.setAttribute('aria-pressed', String(b.dataset.view === which));
        all.hidden = which !== 'formatted';
        if (which === 'formatted') view.body.replaceChildren(tree ??= jsonTree(value));
        else view.body.replaceChildren(original);
      };
      for (const [which, label] of [['formatted', T('Formatted')], ['original', T('Original')]]) {
        const b = h('button', { 'data-view': which, disabled: which === 'formatted' && wrong !== null }, label);
        b.addEventListener('click', () => show(which));
        pick.append(b);
      }
      all.addEventListener('click', () => { for (let n = 0; n < 6; n++) for (const head of view.body.querySelectorAll('.vw-json-fold[aria-expanded=false]')) head.click(); });
      // Not JSON after all: it's shown as it is, with what's wrong with it.
      if (wrong !== null) { says.textContent = T("This isn't valid JSON: {why}", { why: wrong }); says.style.color = 'var(--danger)'; show('original'); }
      else show('formatted');
    } catch (e) { view.fail(e); }
  }

  // ---------------------------------------------------------------------
  // Web pages, PDFs, archives
  // ---------------------------------------------------------------------
  async function html(params, ui) {
    // In a frame of its own that can't reach noodleOS, or anyone's session:
    // no scripts until asked for, and never this page's origin.
    const scripts = h('button', { class: 'btn btn-sm', title: T('The page\'s own scripts are off: turn them on') }, h('i', { class: 'bx bx-code-block' }), ' ', T('Run scripts'));
    const view = frame(ui, params, { width: 920, height: 660, tools: [scripts, editButton(ui, params)] });
    try {
      const source = new TextDecoder().decode(await bytesOf(params, view));
      const show = (withScripts) => {
        const page = h('iframe', { class: 'vw-frame', sandbox: withScripts ? 'allow-scripts allow-forms allow-popups' : '', referrerpolicy: 'no-referrer', title: params.fileName });
        page.srcdoc = source;
        view.body.replaceWith(page); view.body = page;
        scripts.hidden = withScripts;
      };
      scripts.addEventListener('click', () => show(true));
      show(false);
    } catch (e) { view.fail(e); }
  }
  function pdf(params, ui) {
    const view = frame(ui, params, { width: 900, height: 700 });
    view.body.replaceWith(h('iframe', { class: 'vw-frame', src: params.url, title: params.fileName }));
  }
  async function archive(params, ui) {
    const count = h('span', { style: 'color:var(--muted)' });
    const view = frame(ui, params, { width: 640, height: 520, tools: [count] });
    try {
      const files = [...(await unzip(await bytesOf(params, view))).files.values()].filter(f => !f.name.endsWith('/'));
      const kb = n => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB';
      count.textContent = T('{n} files', { n: files.length });
      view.body.replaceChildren(V.sheet([[T('Name'), T('Size')], ...files.map(f => [f.name, kb(f.size)])], { header: true }).el);
    } catch (e) { view.fail(e); }
  }

  window.noodleos.registerPlugin({
    name: 'Markdown, JSON and web pages',
    icon: 'bx-file-find',
    description: T('Opens Markdown, JSON, web pages, PDFs and zip archives in a window. Nothing is sent anywhere: the files are read in the browser.'),
    viewer: [
      { mime: 'text/markdown', ext: ['md', 'markdown'], script: md },
      { mime: 'application/json', ext: ['json', 'geojson', 'webmanifest'], script: json },
      { mime: 'text/html', ext: ['html', 'htm'], script: html },
      { mime: 'application/pdf', ext: ['pdf'], script: pdf },
      { mime: 'application/zip', ext: ['zip'], script: archive },
    ],
  });

  Object.assign(V, { markdown, jsonTree });
})();
