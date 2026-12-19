// Viewers for more kinds of file, built into noodleOS: Word, Excel and
// PowerPoint documents (.docx, .xlsx, .pptx), tables (.csv, .tsv), Markdown,
// JSON (set out as a tree, or as it is), web pages, PDFs, and what's in a zip.
//
// Nothing here is fetched from anywhere, and there's no library: an Office
// file is a zip of XML, and the browser unzips (DecompressionStream) and
// reads XML (DOMParser) by itself. So these show what a document says and
// roughly how it looks, not every feature of it: a Word file's text, its
// headings, lists, tables and pictures; a workbook's sheets as values; a
// presentation's slides with their text and pictures where they stand. The
// older formats (.doc, .xls, .ppt) are another thing altogether, and aren't
// read.
//
// Everything a file says is put on the page as text, never as markup; a web
// page is shown in a frame that can't reach noodleOS (and runs no scripts
// until asked to).
(() => {
  const T = window.noodleos.t ?? (s => s);
  const h = (tag, attrs = {}, ...children) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'style') el.style.cssText = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
    }
    el.append(...children.flat().filter(c => c != null && c !== false));
    return el;
  };

  document.head.append(h('style', {}, `
    .vw { display: flex; flex-direction: column; height: 100%; min-height: 0; background: var(--background2); color: var(--frontground); font-size: 13px; }
    .vw-bar { flex: none; display: flex; align-items: center; gap: 8px; padding: 6px 10px; border-bottom: 1px solid var(--border); background: var(--background1); }
    .vw-bar .vw-grow { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); }
    .vw-bar input[type=search] { width: 180px; }
    .vw-body { flex: 1; min-height: 0; overflow: auto; }
    .vw-note { padding: 24px; color: var(--muted); text-align: center; }
    .vw-tabs { flex: none; display: flex; gap: 2px; padding: 4px 8px; overflow-x: auto; border-top: 1px solid var(--border); background: var(--background1); }
    .vw-tab { padding: 3px 10px; border: 0; border-radius: 6px; background: none; color: var(--muted); font: inherit; cursor: pointer; white-space: nowrap; }
    .vw-tab[aria-selected=true] { background: var(--background3); color: var(--frontground); font-weight: 600; }
    .vw-page { box-sizing: border-box; max-width: 820px; margin: 16px auto; padding: 48px 56px; background: #fff; color: #1c1c1f; box-shadow: var(--shadow-md);
               font: 15px/1.55 Georgia, 'Times New Roman', serif; overflow-wrap: anywhere; }
    .vw-page h1, .vw-page h2, .vw-page h3, .vw-page h4 { font-family: system-ui, sans-serif; line-height: 1.25; margin: 1.1em 0 .4em; }
    .vw-page p { margin: 0 0 .6em; min-height: 1em; white-space: pre-wrap; }
    .vw-page img { max-width: 100%; height: auto; }
    .vw-page table { border-collapse: collapse; margin: .6em 0; }
    .vw-page td, .vw-page th { border: 1px solid #c9c9d1; padding: 4px 8px; vertical-align: top; }
    .vw-page td p:last-child { margin-bottom: 0; }
    .vw-page a { color: #1a5fd0; }
    .vw-page pre, .vw-page code { font: 13px/1.45 ui-monospace, Menlo, Consolas, monospace; background: #f3f3f6; border-radius: 4px; }
    .vw-page code { padding: 1px 4px; } .vw-page pre { padding: 10px 12px; overflow: auto; } .vw-page pre code { padding: 0; background: none; }
    .vw-page blockquote { margin: .6em 0; padding-left: 12px; border-left: 3px solid #c9c9d1; color: #55555f; }
    .vw-page hr { border: 0; border-top: 1px solid #c9c9d1; margin: 1.2em 0; }
    .vw-md { font-family: system-ui, sans-serif; }
    .vw-grid { border-collapse: separate; border-spacing: 0; font: 12px/1.3 system-ui, sans-serif; background: var(--background1); }
    .vw-grid th, .vw-grid td { border-right: 1px solid var(--border); border-bottom: 1px solid var(--border); padding: 3px 8px; max-width: 360px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .vw-grid td.is-number { text-align: right; font-variant-numeric: tabular-nums; }
    .vw-grid thead th { position: sticky; top: 0; z-index: 2; background: var(--background3); font-weight: 600; text-align: left; cursor: default; user-select: none; }
    .vw-grid thead th[data-sort] { cursor: pointer; }
    .vw-grid th.vw-n { position: sticky; left: 0; z-index: 1; min-width: 34px; background: var(--background3); color: var(--muted); font-weight: 400; text-align: right; }
    .vw-grid thead th.vw-n { z-index: 3; }
    .vw-slides { display: flex; flex-direction: column; align-items: center; gap: 16px; padding: 16px; }
    .vw-slide { position: relative; flex: none; overflow: hidden; background: #fff; color: #1c1c1f; box-shadow: var(--shadow-md); }
    .vw-slide > div { position: absolute; left: 0; top: 0; transform-origin: 0 0; }
    .vw-shape { position: absolute; box-sizing: border-box; overflow: hidden; font-family: system-ui, sans-serif; display: flex; flex-direction: column; }
    .vw-shape p { margin: 0 0 .25em; white-space: pre-wrap; }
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

  /** A viewer's window: a bar (the file's name, and `tools`) over a body. */
  function frame(ui, params, { width = 860, height = 620, tools = [] } = {}) {
    const win = ui.window({ title: params.fileName, width, height });
    win.body.style.padding = '0';
    const body = h('div', { class: 'vw-body' }, h('div', { class: 'vw-note' }, T('Opening…')));
    const bar = h('div', { class: 'vw-bar' }, h('span', { class: 'vw-grow' }, params.fileName), ...tools,
      h('a', { class: 'btn btn-sm', href: params.url, download: params.fileName, title: T('Download') }, h('i', { class: 'bx bx-download' })));
    const root = h('div', { class: 'vw' }, bar, body);
    win.body.append(root);
    win.show();
    return { win, root, bar, body, fail: e => body.replaceChildren(h('div', { class: 'vw-note' }, T("This file couldn't be shown: {why}", { why: e?.message ?? String(e) }))) };
  }
  const bytesOf = async params => {
    const res = await fetch(params.url);
    if (!res.ok) throw new Error(`${res.status}`);
    return new Uint8Array(await res.arrayBuffer());
  };
  /** A button that opens the file as text, in whichever editor there is. */
  const editButton = (ui, params) => h('button', { class: 'btn btn-sm', title: T('Edit as text'), onclick: () => ui.open('edit-file', { targetId: params.targetId, path: params.filePath, name: params.fileName }) },
    h('i', { class: 'bx bx-edit-alt' }));
  /** The address of a file beside this one (a picture a page names). */
  const beside = (params, relative) => {
    const dir = params.filePath.split('/').slice(0, -1);
    for (const part of relative.split('/')) { if (part === '..') dir.pop(); else if (part && part !== '.') dir.push(part); }
    return `/serve?file=${encodeURIComponent(dir.join('/'))}&target=${encodeURIComponent(params.targetId)}`;
  };
  const safeLink = url => /^(https?:|mailto:)/i.test(url) ? url : null;

  // ---------------------------------------------------------------------
  // Zip: the files in an archive, each read (and inflated) when asked for.
  // ---------------------------------------------------------------------
  async function unzip(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let end = bytes.length - 22;
    while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0) throw new Error(T('not a zip archive'));
    const files = new Map();
    let at = view.getUint32(end + 16, true);
    for (let n = view.getUint16(end + 10, true); n > 0 && view.getUint32(at, true) === 0x02014b50; n--) {
      const method = view.getUint16(at + 10, true), packed = view.getUint32(at + 20, true), size = view.getUint32(at + 24, true);
      const nameLength = view.getUint16(at + 28, true), extra = view.getUint16(at + 30, true), comment = view.getUint16(at + 32, true);
      const local = view.getUint32(at + 42, true);
      const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
      files.set(name, { name, size, async bytes() {
        const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
        const data = bytes.subarray(start, start + packed);
        if (method === 0) return data;
        if (method !== 8) throw new Error(T('packed in a way that isn\'t read'));
        return new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
      } });
      at += 46 + nameLength + extra + comment;
    }
    const text = async name => files.has(name) ? new TextDecoder().decode(await files.get(name).bytes()) : null;
    const xml = async name => { const t = await text(name); return t === null ? null : new DOMParser().parseFromString(t, 'application/xml'); };
    const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', svg: 'image/svg+xml', webp: 'image/webp' };
    /** A picture in the archive, as an address an <img> can show. Null: it's a kind browsers don't show (EMF, WMF). */
    const picture = async name => {
      const type = MIME[name.split('.').pop().toLowerCase()];
      return type && files.has(name) ? URL.createObjectURL(new Blob([await files.get(name).bytes()], { type })) : null;
    };
    /** What a part's relationships point at: id → { target (a path in the archive, or an address outside), outside }. */
    const rels = async part => {
      const dir = part.split('/').slice(0, -1).join('/'), file = part.split('/').pop();
      const doc = await xml(`${dir}/_rels/${file}.rels`);
      const out = {};
      for (const r of doc?.getElementsByTagName('Relationship') ?? []) {
        const outside = r.getAttribute('TargetMode') === 'External', target = r.getAttribute('Target');
        const path = [];
        if (!outside) for (const p of (target.startsWith('/') ? target.slice(1) : dir + '/' + target).split('/')) { if (p === '..') path.pop(); else if (p !== '.') path.push(p); }
        out[r.getAttribute('Id')] = { outside, target: outside ? target : path.join('/') };
      }
      return out;
    };
    return { files, text, xml, picture, rels };
  }
  // XML, by local names: Office's parts are all namespaces.
  const kids = (el, name) => [...(el?.children ?? [])].filter(c => c.localName === name);
  const kid = (el, name) => kids(el, name)[0] ?? null;
  const all = (el, name) => [...(el?.getElementsByTagNameNS('*', name) ?? [])];
  const attr = (el, name) => { for (const a of el?.attributes ?? []) if (a.localName === name) return a.value; return null; };
  /** The relationship an element names (its r:id), which is not its own id. */
  const rid = el => { for (const a of el?.attributes ?? []) if (a.localName === 'id' && /relationships$/.test(a.namespaceURI ?? '')) return a.value; return null; };
  const EMU = 9525;       // Office's units to a pixel

  // ---------------------------------------------------------------------
  // Word
  // ---------------------------------------------------------------------
  async function docx(params, ui) {
    const view = frame(ui, params);
    try {
      const zip = await unzip(await bytesOf(params));
      const doc = await zip.xml('word/document.xml');
      if (!doc) throw new Error(T('not a Word document'));
      const links = await zip.rels('word/document.xml');
      // How lists count: numbering.xml says, for each list and depth, bullets or numbers.
      const numbering = await zip.xml('word/numbering.xml');
      const formats = {}, counters = {};
      for (const num of all(numbering, 'num')) {
        const abstract = all(numbering, 'abstractNum').find(a => attr(a, 'abstractNumId') === attr(kid(num, 'abstractNumId'), 'val'));
        for (const lvl of kids(abstract, 'lvl')) formats[`${attr(num, 'numId')}/${attr(lvl, 'ilvl')}`] = attr(kid(lvl, 'numFmt'), 'val');
      }
      const run = async r => {
        const p = kid(r, 'rPr'), span = h('span');
        const on = name => { const e = kid(p, name); return e && attr(e, 'val') !== '0' && attr(e, 'val') !== 'false' && attr(e, 'val') !== 'none'; };
        if (on('b')) span.style.fontWeight = '700';
        if (on('i')) span.style.fontStyle = 'italic';
        if (on('u')) span.style.textDecoration = 'underline';
        if (on('strike')) span.style.textDecoration = 'line-through';
        const color = attr(kid(p, 'color'), 'val'), size = attr(kid(p, 'sz'), 'val'), up = attr(kid(p, 'vertAlign'), 'val');
        if (/^[0-9a-f]{6}$/i.test(color ?? '')) span.style.color = '#' + color;
        if (size) span.style.fontSize = Number(size) / 2 + 'pt';
        if (kid(p, 'highlight')) span.style.background = '#fff3a3';
        if (up === 'superscript' || up === 'subscript') { span.style.verticalAlign = up === 'superscript' ? 'super' : 'sub'; span.style.fontSize = '0.75em'; }
        for (const c of r.children) {
          if (c.localName === 't') span.append(c.textContent);
          else if (c.localName === 'tab') span.append('\t');
          else if (c.localName === 'br') span.append(attr(c, 'type') === 'page' ? h('hr') : h('br'));
          else if (c.localName === 'drawing' || c.localName === 'pict') {
            const blip = all(c, 'blip')[0], size = all(c, 'extent')[0];
            const src = blip && await zip.picture(links[attr(blip, 'embed')]?.target ?? '');
            if (src) span.append(h('img', { src, alt: '', width: size ? Math.round(attr(size, 'cx') / EMU) : null }));
          }
        }
        return span;
      };
      const paragraph = async p => {
        const pr = kid(p, 'pPr'), style = attr(kid(pr, 'pStyle'), 'val') ?? '';
        const heading = /^(heading|titre|berschrift)\s*([1-6])$/i.exec(style)?.[2] ?? (/^title$/i.test(style) ? '1' : /^subtitle$/i.test(style) ? '2' : null);
        const el = h(heading ? 'h' + heading : 'p');
        const align = attr(kid(pr, 'jc'), 'val');
        if (align === 'center' || align === 'right') el.style.textAlign = align; else if (align === 'both') el.style.textAlign = 'justify';
        const num = kid(pr, 'numPr');
        if (num) {
          const id = attr(kid(num, 'numId'), 'val'), depth = Number(attr(kid(num, 'ilvl'), 'val') ?? 0), key = `${id}/${depth}`;
          counters[key] = (counters[key] ?? 0) + 1;
          for (const k of Object.keys(counters)) if (k.startsWith(id + '/') && Number(k.split('/')[1]) > depth) delete counters[k];   // deeper levels start again
          el.style.paddingLeft = 24 * (depth + 1) + 'px'; el.style.textIndent = '-18px';
          el.append(formats[key] === 'bullet' || !formats[key] ? '•  ' : counters[key] + '.  ');
        }
        for (const c of p.children) {
          if (c.localName === 'r') el.append(await run(c));
          else if (c.localName === 'hyperlink') {
            const to = safeLink(links[rid(c)]?.target ?? ''), a = h(to ? 'a' : 'span', to ? { href: to, target: '_blank', rel: 'noopener noreferrer' } : {});
            for (const r of kids(c, 'r')) a.append(await run(r));
            el.append(a);
          }
        }
        return el;
      };
      const block = async parent => {
        const out = [];
        for (const c of parent.children) {
          if (c.localName === 'p') out.push(await paragraph(c));
          else if (c.localName === 'tbl') {
            const rows = [];
            for (const tr of kids(c, 'tr')) {
              const cells = [];
              for (const tc of kids(tr, 'tc')) cells.push(h('td', { colspan: attr(kid(kid(tc, 'tcPr'), 'gridSpan'), 'val') }, ...await block(tc)));
              rows.push(h('tr', {}, ...cells));
            }
            out.push(h('table', {}, ...rows));
          }
        }
        return out;
      };
      view.body.replaceChildren(h('div', { class: 'vw-page' }, ...await block(kid(doc.documentElement, 'body'))));
    } catch (e) { view.fail(e); }
  }

  // ---------------------------------------------------------------------
  // Tables: what a sheet and a CSV both are
  // ---------------------------------------------------------------------
  const MOST_ROWS = 5000;
  const letters = n => { let s = ''; for (n++; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; };
  const numeric = v => typeof v === 'number' || (typeof v === 'string' && v.trim() !== '' && !isNaN(Number(v)));
  /**
   * A grid of values as a table. `header`: the first row names the columns
   * (they sort by a click, and `filter` narrows the rows); else columns are
   * lettered and rows numbered, as a spreadsheet's are. `spans`: cells merged
   * into one, { 'row/col': [rows, cols] }.
   */
  function grid(rows, { header = false, spans = {} } = {}) {
    const head = header ? rows[0] ?? [] : null, data = header ? rows.slice(1) : rows;
    const width = Math.max(1, ...rows.map(r => r.length));
    const table = h('table', { class: 'vw-grid' }), tbody = h('tbody');
    let order = data.map((_, i) => i), sorted = null, words = [];
    const covered = new Set();
    for (const [at, [r, c]] of Object.entries(spans)) { const [y, x] = at.split('/').map(Number); for (let i = 0; i < r; i++) for (let j = 0; j < c; j++) if (i || j) covered.add(`${y + i}/${x + j}`); }
    const draw = () => {
      const shown = order.filter(i => words.every(w => data[i].some(v => String(v ?? '').toLowerCase().includes(w)))).slice(0, MOST_ROWS);
      tbody.replaceChildren(...shown.map(i => h('tr', {}, h('th', { class: 'vw-n' }, String(i + 1)),
        ...Array.from({ length: width }, (_, x) => {
          if (covered.has(`${i}/${x}`)) return null;
          const v = data[i][x] ?? '', span = spans[`${i}/${x}`];
          return h('td', { class: numeric(v) ? 'is-number' : null, title: String(v).length > 40 ? String(v) : null, rowspan: span?.[0], colspan: span?.[1] }, String(v));
        }))));
      return shown.length;
    };
    const top = h('tr', {}, h('th', { class: 'vw-n' }), ...Array.from({ length: width }, (_, x) => {
      const th = h('th', { 'data-sort': header ? '' : null }, header ? String(head[x] ?? '') : letters(x));
      if (header) th.addEventListener('click', () => {
        const down = sorted === x;
        sorted = down ? null : x;
        order = data.map((_, i) => i).sort((a, b) => {
          const [p, q] = [data[a][x] ?? '', data[b][x] ?? ''];
          const by = numeric(p) && numeric(q) ? Number(p) - Number(q) : String(p).localeCompare(String(q));
          return down ? -by : by;
        });
        for (const o of top.children) o.textContent = o.textContent.replace(/ [▲▼]$/, '');
        th.textContent += down ? ' ▼' : ' ▲';
        draw();
      });
      return th;
    }));
    table.append(h('thead', {}, top), tbody);
    const shown = draw();
    return { table, rows: data.length, shown, filter(text) { words = text.toLowerCase().split(/\s+/).filter(Boolean); return draw(); } };
  }

  /** CSV as rows: quoted fields, quotes doubled inside them, and whichever of , ; tab separates this file. */
  function parseCsv(text, separator) {
    const first = text.slice(0, text.indexOf('\n') >= 0 ? text.indexOf('\n') : undefined);
    const sep = separator ?? [',', ';', '\t', '|'].map(s => [s, first.split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
    const rows = [];
    let row = [], field = '', quoted = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) { if (c === '"' && text[i + 1] === '"') { field += '"'; i++; } else if (c === '"') quoted = false; else field += c; }
      else if (c === '"' && field === '') quoted = true;
      else if (c === sep) { row.push(field); field = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(field); rows.push(row); row = []; field = ''; }
      else field += c;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    return rows.filter(r => r.length > 1 || r[0] !== '');
  }

  async function csv(params, ui) {
    const count = h('span', { style: 'color:var(--muted)' });
    const search = h('input', { type: 'search', class: 'form-control', placeholder: T('Filter rows'), 'aria-label': T('Filter rows') });
    const view = frame(ui, params, { tools: [count, search, editButton(ui, params)] });
    try {
      const rows = parseCsv(new TextDecoder().decode(await bytesOf(params)).replace(/^\uFEFF/, ''), /\.tsv$/i.test(params.fileName) ? '\t' : undefined);
      const g = grid(rows, { header: true });
      const say = shown => { count.textContent = shown < g.rows ? T('{shown} of {rows} rows', { shown, rows: g.rows }) : T('{rows} rows', { rows: g.rows }); };
      search.addEventListener('input', () => say(g.filter(search.value)));
      say(g.shown);
      view.body.replaceChildren(g.table);
    } catch (e) { view.fail(e); }
  }

  // ---------------------------------------------------------------------
  // Excel
  // ---------------------------------------------------------------------
  async function xlsx(params, ui) {
    const view = frame(ui, params, { width: 920 });
    try {
      const zip = await unzip(await bytesOf(params));
      const book = await zip.xml('xl/workbook.xml');
      if (!book) throw new Error(T('not an Excel workbook'));
      const parts = await zip.rels('xl/workbook.xml');
      const strings = all(await zip.xml('xl/sharedStrings.xml'), 'si').map(si => all(si, 't').map(t => t.textContent).join(''));
      // Which cells are dates: a number is one when its format says so.
      const styles = await zip.xml('xl/styles.xml');
      const custom = Object.fromEntries(all(styles, 'numFmt').map(f => [attr(f, 'numFmtId'), attr(f, 'formatCode')]));
      const isDate = kids(all(styles, 'cellXfs')[0], 'xf').map(xf => {
        const id = Number(attr(xf, 'numFmtId') ?? 0);
        return (id >= 14 && id <= 22) || (id >= 45 && id <= 47) || /[ymdh]/i.test((custom[id] ?? '').replace(/\[[^\]]*\]|"[^"]*"/g, ''));
      });
      const place = ref => { const m = /^([A-Z]+)(\d+)$/.exec(ref); let x = 0; for (const ch of m[1]) x = x * 26 + ch.charCodeAt(0) - 64; return [Number(m[2]) - 1, x - 1]; };
      const sheets = all(book, 'sheet').map(s => ({ name: attr(s, 'name'), part: parts[rid(s)]?.target }));
      const body = h('div', { class: 'vw-body' }), tabs = h('div', { class: 'vw-tabs', role: 'tablist' });
      const show = async n => {
        [...tabs.children].forEach((t, i) => t.setAttribute('aria-selected', String(i === n)));
        const sheet = await zip.xml(sheets[n].part);
        const rows = [];
        for (const c of all(sheet, 'c')) {
          const [y, x] = place(attr(c, 'r')), type = attr(c, 't'), raw = kid(c, 'v')?.textContent ?? '';
          let value = type === 's' ? strings[Number(raw)] ?? '' : type === 'inlineStr' ? all(c, 't').map(t => t.textContent).join('') : type === 'b' ? (raw === '1' ? 'TRUE' : 'FALSE') : raw;
          if (!type && raw !== '' && !isNaN(Number(raw))) {
            const n2 = Number(raw);
            // A date is days since the end of 1899; a time, a part of a day.
            if (isDate[Number(attr(c, 's') ?? 0)]) { const d = new Date(Math.round((n2 - 25569) * 86400000)); value = n2 < 1 ? d.toISOString().slice(11, 19) : d.toISOString().slice(0, n2 % 1 ? 16 : 10).replace('T', ' '); }
            else value = n2;
          }
          (rows[y] ??= [])[x] = value;
        }
        for (let y = 0; y < rows.length; y++) rows[y] ??= [];
        const spans = {};
        for (const m of all(sheet, 'mergeCell')) { const [a, b] = attr(m, 'ref').split(':').map(place); if (b) spans[`${a[0]}/${a[1]}`] = [b[0] - a[0] + 1, b[1] - a[1] + 1]; }
        body.replaceChildren(rows.length ? grid(rows, { spans }).table : h('div', { class: 'vw-note' }, T('This sheet is empty.')));
      };
      sheets.forEach((s, n) => tabs.append(h('button', { class: 'vw-tab', role: 'tab', onclick: () => show(n).catch(view.fail) }, s.name)));
      view.body.replaceWith(body, tabs);
      await show(0);
    } catch (e) { view.fail(e); }
  }

  // ---------------------------------------------------------------------
  // PowerPoint
  // ---------------------------------------------------------------------
  async function pptx(params, ui) {
    const view = frame(ui, params, { width: 900, height: 640 });
    try {
      const zip = await unzip(await bytesOf(params));
      const deck = await zip.xml('ppt/presentation.xml');
      if (!deck) throw new Error(T('not a PowerPoint presentation'));
      const parts = await zip.rels('ppt/presentation.xml');
      const size = all(deck, 'sldSz')[0], W = attr(size, 'cx') / EMU, H = attr(size, 'cy') / EMU;
      const list = h('div', { class: 'vw-slides' });
      const box = el => { const off = all(el, 'off')[0], ext = all(el, 'ext')[0]; return off && ext ? { x: attr(off, 'x') / EMU, y: attr(off, 'y') / EMU, w: attr(ext, 'cx') / EMU, h: attr(ext, 'cy') / EMU } : null; };
      for (const id of all(deck, 'sldId')) {
        const part = parts[rid(id)]?.target, slide = await zip.xml(part), links = await zip.rels(part);
        // Where a placeholder stands, when the slide leaves that to its layout.
        const layoutPart = Object.values(links).find(r => /slideLayout/.test(r.target))?.target;
        const layout = layoutPart ? await zip.xml(layoutPart) : null;
        const fromLayout = sp => {
          const ph = all(sp, 'ph')[0];
          if (!ph || !layout) return null;
          const same = all(layout, 'sp').find(l => { const p = all(l, 'ph')[0]; return p && ((attr(p, 'idx') ?? '') === (attr(ph, 'idx') ?? '') && (attr(p, 'type') ?? 'body') === (attr(ph, 'type') ?? 'body')); })
                    ?? all(layout, 'sp').find(l => attr(all(l, 'ph')[0], 'type') === attr(ph, 'type'));
          return same ? box(kid(same, 'spPr')) : null;
        };
        const inner = h('div', { style: `width:${W}px;height:${H}px` });
        let flow = 40;      // for what says nowhere where it stands: one under the other
        for (const el of all(slide, 'spTree')[0]?.children ?? []) {
          if (el.localName === 'pic') {
            const at = box(kid(el, 'spPr')), src = await zip.picture(links[attr(all(el, 'blip')[0], 'embed')]?.target ?? '');
            if (at && src) inner.append(h('img', { src, alt: '', style: `position:absolute;left:${at.x}px;top:${at.y}px;width:${at.w}px;height:${at.h}px` }));
          } else if (el.localName === 'sp' && kid(el, 'txBody')) {
            const kind = attr(all(el, 'ph')[0], 'type'), title = kind === 'title' || kind === 'ctrTitle';
            const at = box(kid(el, 'spPr')) ?? fromLayout(el) ?? { x: 48, y: flow, w: W - 96, h: null };
            const shape = h('div', { class: 'vw-shape', style: `left:${at.x}px;top:${at.y}px;width:${at.w}px;${at.h ? `height:${at.h}px;` : ''}font-size:${title ? 40 : 22}px;${title ? 'font-weight:600;justify-content:center;' : ''}` });
            for (const p of kids(kid(el, 'txBody'), 'p')) {
              const line = h('p'), depth = Number(attr(kid(p, 'pPr'), 'lvl') ?? 0), align = attr(kid(p, 'pPr'), 'algn');
              if (align === 'ctr' || kind === 'ctrTitle' || kind === 'subTitle') line.style.textAlign = 'center'; else if (align === 'r') line.style.textAlign = 'right';
              if (depth) line.style.paddingLeft = depth * 28 + 'px';
              for (const r of p.children) {
                if (r.localName === 'br') { line.append(h('br')); continue; }
                if (r.localName !== 'r' && r.localName !== 'fld') continue;
                const pr = kid(r, 'rPr'), span = h('span', {}, kid(r, 't')?.textContent ?? '');
                const sz = attr(pr, 'sz'), color = attr(all(pr, 'srgbClr')[0], 'val');
                if (sz) span.style.fontSize = Number(sz) / 100 * (96 / 72) + 'px';
                if (attr(pr, 'b') === '1') span.style.fontWeight = '700';
                if (attr(pr, 'i') === '1') span.style.fontStyle = 'italic';
                if (attr(pr, 'u') && attr(pr, 'u') !== 'none') span.style.textDecoration = 'underline';
                if (/^[0-9a-f]{6}$/i.test(color ?? '')) span.style.color = '#' + color;
                line.append(span);
              }
              shape.append(line);
            }
            if (shape.textContent.trim()) { inner.append(shape); if (!at.h) flow += 60 + 30 * shape.children.length; }
          }
        }
        list.append(h('div', { class: 'vw-slide', 'data-w': W, 'data-h': H }, inner));
      }
      // Each slide as wide as the window lets it be, what's on it scaled with it.
      const fit = () => { for (const s of list.children) { const w = Math.min(W, view.body.clientWidth - 32), k = w / W; s.style.width = w + 'px'; s.style.height = H * k + 'px'; s.firstChild.style.transform = `scale(${k})`; } };
      view.body.replaceChildren(list.children.length ? list : h('div', { class: 'vw-note' }, T('This presentation has no slides.')));
      fit();
      new ResizeObserver(fit).observe(view.body);
    } catch (e) { view.fail(e); }
  }

  // ---------------------------------------------------------------------
  // Markdown
  // ---------------------------------------------------------------------
  /** Markdown as elements: headings, lists, quotes, code, tables, links and pictures, emphasis. */
  function markdown(source, params) {
    const inline = (text) => {
      const out = [];
      const pattern = /(`+)(.+?)\1|!\[([^\]]*)\]\(([^)\s]+)[^)]*\)|\[([^\]]+)\]\(([^)\s]+)[^)]*\)|(\*\*|__)(.+?)\7|(\*|_)(.+?)\9|~~(.+?)~~|<(https?:[^>\s]+)>/g;
      let last = 0, m;
      while ((m = pattern.exec(text))) {
        if (m.index > last) out.push(text.slice(last, m.index));
        if (m[1]) out.push(h('code', {}, m[2]));
        else if (m[4]) out.push(h('img', { alt: m[3], src: /^(https?:|data:image\/)/i.test(m[4]) ? m[4] : beside(params, m[4]) }));
        else if (m[6]) { const to = safeLink(m[6]); out.push(to ? h('a', { href: to, target: '_blank', rel: 'noopener noreferrer' }, ...inline(m[5])) : h('span', {}, ...inline(m[5]))); }
        else if (m[7]) out.push(h('strong', {}, ...inline(m[8])));
        else if (m[9]) out.push(h('em', {}, ...inline(m[10])));
        else if (m[11]) out.push(h('s', {}, ...inline(m[11])));
        else if (m[12]) out.push(h('a', { href: m[12], target: '_blank', rel: 'noopener noreferrer' }, m[12]));
        last = pattern.lastIndex;
      }
      if (last < text.length) out.push(text.slice(last));
      return out;
    };
    const lines = source.replace(/\r\n?/g, '\n').split('\n'), out = [];
    const cells = line => line.replace(/^\s*\||\|\s*$/g, '').split('|').map(c => c.trim());
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      let m;
      if ((m = /^\s*(```|~~~)/.exec(line))) {
        const code = [];
        for (i++; i < lines.length && !lines[i].trimStart().startsWith(m[1]); i++) code.push(lines[i]);
        out.push(h('pre', {}, h('code', {}, code.join('\n'))));
      } else if ((m = /^(#{1,6})\s+(.*?)\s*#*$/.exec(line))) out.push(h('h' + m[1].length, {}, ...inline(m[2])));
      else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) out.push(h('hr'));
      else if (/^\s*>/.test(line)) {
        const quoted = [];
        for (; i < lines.length && /^\s*>/.test(lines[i]); i++) quoted.push(lines[i].replace(/^\s*>\s?/, ''));
        i--;
        out.push(h('blockquote', {}, ...markdown(quoted.join('\n'), params)));
      } else if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
        const ordered = /^\s*\d/.test(line), items = [];
        for (; i < lines.length && (/^\s*([-*+]|\d+[.)])\s+/.test(lines[i]) || (/^\s{2,}\S/.test(lines[i]) && items.length)); i++) {
          const item = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/.exec(lines[i]);
          if (item) items.push(item[1]); else items[items.length - 1] += ' ' + lines[i].trim();
        }
        i--;
        out.push(h(ordered ? 'ol' : 'ul', {}, ...items.map(t => h('li', {}, ...inline(t.replace(/^\[( |x)\]\s/i, (_, on) => on === ' ' ? '☐ ' : '☑ '))))));
      } else if (line.includes('|') && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] ?? '')) {
        const head = cells(line), rows = [];
        for (i += 2; i < lines.length && lines[i].includes('|'); i++) rows.push(cells(lines[i]));
        i--;
        out.push(h('table', {}, h('thead', {}, h('tr', {}, ...head.map(c => h('th', {}, ...inline(c))))), h('tbody', {}, ...rows.map(r => h('tr', {}, ...r.map(c => h('td', {}, ...inline(c))))))));
      } else if (line.trim() !== '') {
        const para = [line.trim()];
        for (; i + 1 < lines.length && lines[i + 1].trim() !== '' && !/^\s*(#{1,6}\s|>|```|~~~|[-*+]\s|\d+[.)]\s)/.test(lines[i + 1]); i++) para.push(lines[i + 1].trim());
        out.push(h('p', { style: 'white-space:normal' }, ...inline(para.join(' '))));
      }
    }
    return out;
  }
  async function md(params, ui) {
    const view = frame(ui, params, { width: 780, tools: [editButton(ui, params)] });
    try { view.body.replaceChildren(h('div', { class: 'vw-page vw-md' }, ...markdown(new TextDecoder().decode(await bytesOf(params)), params))); }
    catch (e) { view.fail(e); }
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
      const source = new TextDecoder().decode(await bytesOf(params)).replace(/^\uFEFF/, '');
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
      const source = new TextDecoder().decode(await bytesOf(params));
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
      const files = [...(await unzip(await bytesOf(params))).files.values()].filter(f => !f.name.endsWith('/'));
      const kb = n => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB';
      count.textContent = T('{n} files', { n: files.length });
      view.body.replaceChildren(grid([[T('Name'), T('Size')], ...files.map(f => [f.name, kb(f.size)])], { header: true }).table);
    } catch (e) { view.fail(e); }
  }

  window.noodleos.registerPlugin({
    name: 'Document viewers',
    icon: 'bx-file-find',
    description: T('Opens Word, Excel and PowerPoint files (.docx, .xlsx, .pptx), tables (.csv, .tsv), Markdown, JSON, web pages, PDFs and zip archives, in a window. Nothing is sent anywhere: the files are read in the browser.'),
    viewer: [
      { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml', ext: ['docx'], script: docx },
      { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml', ext: ['xlsx'], script: xlsx },
      { mime: 'application/vnd.openxmlformats-officedocument.presentationml', ext: ['pptx'], script: pptx },
      { mime: 'text/csv', ext: ['csv', 'tsv'], script: csv },
      { mime: 'text/markdown', ext: ['md', 'markdown'], script: md },
      { mime: 'application/json', ext: ['json', 'geojson', 'webmanifest'], script: json },
      { mime: 'text/html', ext: ['html', 'htm'], script: html },
      { mime: 'application/pdf', ext: ['pdf'], script: pdf },
      { mime: 'application/zip', ext: ['zip'], script: archive },
    ],
  });

  window.noodleos.viewers = { unzip, parseCsv, markdown, jsonTree };
})();
