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
    .vw-page :is(h1, h2, h3, h4, h5, h6, p, li, td, th, blockquote) { color: inherit; opacity: 1; }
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
    .vw-md table { border-collapse: collapse; font-size: .95em; }
    .vw-md :is(th, td) { padding: 6px 12px; border: 1px solid var(--border); text-align: left; vertical-align: top; }
    .vw-md th { background: var(--background3); font-weight: 600; }
    .vw-md tbody tr:nth-child(even) { background: color-mix(in srgb, var(--frontground) 3%, transparent); }
    .vw-grid { min-width: 100%; border-collapse: separate; border-spacing: 0; font: 12px/1.3 system-ui, sans-serif; background: var(--background1); }
    .vw-grid th, .vw-grid td { border-right: 1px solid var(--border); border-bottom: 1px solid var(--border); padding: 3px 8px; max-width: 360px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .vw-grid td.is-number { text-align: right; font-variant-numeric: tabular-nums; }
    .vw-grid thead th { position: sticky; top: 0; z-index: 2; background: var(--background3); font-weight: 600; text-align: left; cursor: default; user-select: none; }
    .vw-grid thead th[data-sort] { cursor: pointer; }
    .vw-grid th.vw-n { position: sticky; left: 0; z-index: 1; width: 1%; min-width: 34px; background: var(--background3); color: var(--muted); font-weight: 400; text-align: right; }
    .vw-grid thead th.vw-n { z-index: 3; }
    .vw-slides { display: flex; flex-direction: column; align-items: center; gap: 16px; padding: 16px; }
    .vw-slide { position: relative; flex: none; overflow: hidden; background: #fff; color: #1c1c1f; box-shadow: var(--shadow-md); }
    .vw-slide > div { position: absolute; left: 0; top: 0; transform-origin: 0 0; }
    .vw-shape { position: absolute; box-sizing: border-box; padding: 4px 8px; font-family: system-ui, sans-serif; display: flex; flex-direction: column; overflow-wrap: anywhere; }
    .vw-slide-table { position: absolute; border-collapse: collapse; font: 16px system-ui, sans-serif; background: #fff; }
    .vw-slide-table td { border: 1px solid #c9c9d1; padding: 4px 8px; vertical-align: top; }
    .vw-slide-table p { margin: 0; }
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
    const note = body.firstChild;
    return { win, root, bar, body,
      /** Say how the opening is going, while the first note is still what's shown. */
      waiting: words => { if (note.isConnected) note.textContent = words; },
      fail: e => body.replaceChildren(h('div', { class: 'vw-note' }, T("This file couldn't be shown: {why}", { why: e?.message ?? String(e) }))) };
  }
  /**
   * The file's bytes. `view` (a viewer's frame) says how much has come while
   * they do: a file that's far away (a drive on the internet) can take a
   * while, and shouldn't look stuck.
   */
  const bytesOf = async (params, view) => {
    const res = await fetch(params.url);
    if (!res.ok) throw new Error((await res.text().catch(() => '')).slice(0, 200) || T('the storage answered {status}', { status: res.status }));
    if (!res.body || !view) return new Uint8Array(await res.arrayBuffer());
    const parts = [], reader = res.body.getReader();
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value); size += value.length;
      view.waiting(T('Opening… {size}', { size: size < 1048576 ? Math.round(size / 1024) + ' KB' : (size / 1048576).toFixed(1) + ' MB' }));
    }
    const all = new Uint8Array(size);
    let at = 0;
    for (const part of parts) { all.set(part, at); at += part.length; }
    return all;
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
      const zip = await unzip(await bytesOf(params, view));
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
      // Styles: what a paragraph or a run is said to be ("Heading 1", "Quote") says how it looks,
      // each style on top of the one it's based on. What's written on the text itself comes last.
      const sheet = await zip.xml('word/styles.xml');
      const styles = Object.fromEntries(all(sheet, 'style').map(st => [attr(st, 'styleId'), st]));
      const chain = id => { const out = []; for (let st = styles[id], n = 0; st && n < 12; st = styles[attr(kid(st, 'basedOn'), 'val')], n++) out.unshift(st); return out; };
      const base = all(sheet, 'style').find(st => attr(st, 'type') === 'paragraph' && attr(st, 'default') === '1');
      /** How text looks, from the run properties given, the later over the earlier. */
      const look = (...props) => {
        const f = {};
        for (const p of props) {
          if (!p) continue;
          const on = name => { const e = kid(p, name); if (e) f[name] = !['0', 'false', 'none'].includes(attr(e, 'val') ?? ''); };
          for (const name of ['b', 'i', 'u', 'strike', 'caps']) on(name);
          const color = attr(kid(p, 'color'), 'val'), size = attr(kid(p, 'sz'), 'val'), up = attr(kid(p, 'vertAlign'), 'val');
          if (color) f.color = /^[0-9a-f]{6}$/i.test(color) ? color : null;
          if (size) f.size = Number(size) / 2;
          if (up) f.up = up;
          if (kid(p, 'highlight')) f.highlight = attr(kid(p, 'highlight'), 'val') !== 'none';
        }
        return f;
      };
      /**
       * A colour that reads on the page: Word's own are kept, but text set in a
       * pale grey (templates do it, for a look that leans on their own fonts and
       * spacing) or in white is darkened until it stands out from the white paper.
       */
      const readable = hex => {
        const rgb = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16));
        const light = c => { const v = c.map(x => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
        // (A grey is body text made pale: it's brought down further than a colour, which is there to be one.)
        const enough = Math.max(...rgb) - Math.min(...rgb) < 28 ? 7 : 4.5;
        let c = rgb;
        for (let n = 0; n < 40 && 1.05 / (light(c) + 0.05) < enough; n++) c = c.map(x => x * 0.9);
        return '#' + c.map(x => Math.round(x).toString(16).padStart(2, '0')).join('');
      };
      const run = async (r, inherited) => {
        const own = kid(r, 'rPr'), span = h('span');
        const f = look(...inherited, ...chain(attr(kid(own, 'rStyle'), 'val')).map(st => kid(st, 'rPr')), own);
        if (f.b) span.style.fontWeight = '700';
        if (f.i) span.style.fontStyle = 'italic';
        if (f.u || f.strike) span.style.textDecoration = [f.u && 'underline', f.strike && 'line-through'].filter(Boolean).join(' ');
        if (f.caps) span.style.textTransform = 'uppercase';
        if (f.color) span.style.color = readable(f.color);
        if (f.size) span.style.fontSize = f.size + 'pt';
        if (f.highlight) span.style.background = '#fff3a3';
        if (f.up === 'superscript' || f.up === 'subscript') { span.style.verticalAlign = f.up === 'superscript' ? 'super' : 'sub'; span.style.fontSize = '0.75em'; }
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
        const pr = kid(p, 'pPr'), of = chain(attr(kid(pr, 'pStyle'), 'val') ?? attr(base, 'styleId'));
        // A heading: by its style's name (whatever language Word was in, the name is English), or by its outline level.
        const names = of.map(st => attr(kid(st, 'name'), 'val') ?? ''), id = attr(kid(pr, 'pStyle'), 'val') ?? '';
        const named = [...names, id].map(n => /^heading\s*([1-6])$/i.exec(n)?.[1] ?? (/^title$/i.test(n) ? '1' : /^subtitle$/i.test(n) ? '2' : null)).find(Boolean);
        const outline = [...of.map(st => kid(st, 'pPr')), pr].map(x => attr(kid(x, 'outlineLvl'), 'val')).filter(v => v != null).pop();
        const heading = named ?? (outline != null && Number(outline) < 6 ? String(Number(outline) + 1) : null);
        const el = h(heading ? 'h' + heading : 'p');
        const inherited = of.map(st => kid(st, 'rPr'));
        const para = name => [...of.map(st => kid(kid(st, 'pPr'), name)), kid(pr, name)].filter(Boolean).pop();
        const align = attr(para('jc'), 'val');
        if (align === 'center' || align === 'right' || align === 'end') el.style.textAlign = align === 'end' ? 'right' : align; else if (align === 'both') el.style.textAlign = 'justify';
        // Set in from the margin (twentieths of a point), as quotes and nested text are.
        const inset = Number(attr(para('ind'), 'left') ?? attr(para('ind'), 'start') ?? 0);
        if (inset > 0 && !kid(pr, 'numPr')) el.style.marginLeft = Math.min(240, inset / 15) + 'px';
        const num = kid(pr, 'numPr');
        if (num) {
          const id = attr(kid(num, 'numId'), 'val'), depth = Number(attr(kid(num, 'ilvl'), 'val') ?? 0), key = `${id}/${depth}`;
          counters[key] = (counters[key] ?? 0) + 1;
          for (const k of Object.keys(counters)) if (k.startsWith(id + '/') && Number(k.split('/')[1]) > depth) delete counters[k];   // deeper levels start again
          el.style.paddingLeft = 24 * (depth + 1) + 'px'; el.style.textIndent = '-18px';
          el.append(formats[key] === 'bullet' || !formats[key] ? '•  ' : counters[key] + '.  ');
        }
        for (const c of p.children) {
          if (c.localName === 'r') el.append(await run(c, inherited));
          else if (c.localName === 'hyperlink') {
            const to = safeLink(links[rid(c)]?.target ?? ''), a = h(to ? 'a' : 'span', to ? { href: to, target: '_blank', rel: 'noopener noreferrer' } : {});
            for (const r of kids(c, 'r')) a.append(await run(r, inherited));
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
  // A table is drawn a part at a time, the next when the last is scrolled to:
  // a sheet of a hundred thousand rows opens as fast as one of ten.
  const ROWS_AT_ONCE = 200, MOST_COLUMNS = 300;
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
    const width = Math.min(MOST_COLUMNS, rows.reduce((most, r) => Math.max(most, r.length), 1));
    const table = h('table', { class: 'vw-grid' }), tbody = h('tbody');
    let order = data.map((_, i) => i), sorted = null, words = [], more = null;
    const covered = new Set();
    for (const [at, [r, c]] of Object.entries(spans)) { const [y, x] = at.split('/').map(Number); for (let i = 0; i < r; i++) for (let j = 0; j < c; j++) if (i || j) covered.add(`${y + i}/${x + j}`); }
    const row = i => h('tr', {}, h('th', { class: 'vw-n' }, String(i + 1)),
      ...Array.from({ length: width }, (_, x) => {
        if (covered.has(`${i}/${x}`)) return null;
        const v = data[i][x] ?? '', span = spans[`${i}/${x}`];
        return h('td', { class: numeric(v) ? 'is-number' : null, title: String(v).length > 40 ? String(v) : null, rowspan: span?.[0], colspan: span?.[1] }, String(v));
      }));
    const draw = () => {
      const shown = words.length ? order.filter(i => words.every(w => data[i].some(v => String(v ?? '').toLowerCase().includes(w)))) : order;
      more?.disconnect();
      tbody.replaceChildren();
      let drawn = 0;
      // The last row drawn is watched: when it comes into view, the next part is drawn under it.
      const part = () => {
        tbody.append(...shown.slice(drawn, drawn + ROWS_AT_ONCE).map(row));
        drawn = Math.min(shown.length, drawn + ROWS_AT_ONCE);
        more?.disconnect();
        if (drawn < shown.length) { more = new IntersectionObserver(seen => { if (seen.some(e => e.isIntersecting)) part(); }, { rootMargin: '600px' }); more.observe(tbody.lastElementChild); }
      };
      part();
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
      const rows = parseCsv(new TextDecoder().decode(await bytesOf(params, view)).replace(/^\uFEFF/, ''), /\.tsv$/i.test(params.fileName) ? '\t' : undefined);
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
  // A sheet, and its shared strings, are read by scanning their text: a sheet
  // of a million cells is more than the browser's XML parser takes quickly.
  // (Tags may come with a namespace prefix: x:row, x:c.)
  const tag = name => `<(?:\\w+:)?${name}\\b([^>]*?)(?:\\/>|>([\\s\\S]*?)<\\/(?:\\w+:)?${name}>)`;
  const ROW = new RegExp(tag('row'), 'g'), CELL = new RegExp(tag('c'), 'g'), SI = new RegExp(tag('si'), 'g');
  const TEXT = /<(?:\w+:)?t\b[^>]*>([\s\S]*?)<\/(?:\w+:)?t>/g, PHONETIC = /<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g;
  const MERGE = /<(?:\w+:)?mergeCell\b[^>]*?\sref="([^"]+)"/g;
  const VALUE = /<(?:\w+:)?v>([\s\S]*?)<\/(?:\w+:)?v>/;
  const attrOf = name => { const re = new RegExp(`\\s${name}="([^"]*)"`); return s => re.exec(s)?.[1] ?? null; };
  const refOf = attrOf('r'), typeOf = attrOf('t'), styleOf = attrOf('s');
  const ENTITY = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
  const unescape = s => s.indexOf('&') < 0 ? s : s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) =>
    e[0] !== '#' ? ENTITY[e] ?? m : String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))));
  /** The words of a run of text: every <t> in it but a reading aid's (rPh). */
  const words = inner => { let out = ''; for (const m of (inner ?? '').replace(PHONETIC, '').matchAll(TEXT)) out += unescape(m[1]); return out; };
  /** A sheet's cells, as rows of raw cells { x, type, style, raw } (raw: what <v> held, or the inline text). */
  function* sheetCells(text) {
    let y = -1;
    for (const row of text.matchAll(ROW)) {
      const r = refOf(row[1]);
      y = r ? Number(r) - 1 : y + 1;
      let x = -1;
      const cells = [];
      for (const c of (row[2] ?? '').matchAll(CELL)) {
        const ref = refOf(c[1]);
        x = ref ? column(ref) : x + 1;
        const type = typeOf(c[1]), inner = c[2] ?? '';
        cells.push({ x, type, style: Number(styleOf(c[1]) ?? 0), raw: type === 'inlineStr' ? words(inner) : unescape(VALUE.exec(inner)?.[1] ?? '') });
      }
      yield [y, cells];
    }
  }
  /** A cell reference's column, from 0: A1 → 0, AB7 → 27. */
  const column = ref => { let x = 0; for (let i = 0; i < ref.length; i++) { const ch = ref.charCodeAt(i); if (ch < 65 || ch > 90) break; x = x * 26 + ch - 64; } return x - 1; };

  async function xlsx(params, ui) {
    const view = frame(ui, params, { width: 920 });
    try {
      const zip = await unzip(await bytesOf(params, view));
      const book = await zip.xml('xl/workbook.xml');
      if (!book) throw new Error(T('not an Excel workbook'));
      const parts = await zip.rels('xl/workbook.xml');
      const strings = [...(await zip.text('xl/sharedStrings.xml') ?? '').matchAll(SI)].map(m => words(m[2]));
      // Which cells are dates: a number is one when its format says so.
      const styles = await zip.xml('xl/styles.xml');
      const custom = Object.fromEntries(all(styles, 'numFmt').map(f => [attr(f, 'numFmtId'), attr(f, 'formatCode')]));
      const isDate = kids(all(styles, 'cellXfs')[0], 'xf').map(xf => {
        const id = Number(attr(xf, 'numFmtId') ?? 0);
        return (id >= 14 && id <= 22) || (id >= 45 && id <= 47) || /[ymdh]/i.test((custom[id] ?? '').replace(/\[[^\]]*\]|"[^"]*"/g, ''));
      });
      const place = ref => [Number(/\d+/.exec(ref)[0]) - 1, column(ref)];
      const sheets = all(book, 'sheet').map(s => ({ name: attr(s, 'name'), part: parts[rid(s)]?.target }));
      const body = h('div', { class: 'vw-body' }), tabs = h('div', { class: 'vw-tabs', role: 'tablist' });
      const show = async n => {
        [...tabs.children].forEach((t, i) => t.setAttribute('aria-selected', String(i === n)));
        const sheet = await zip.text(sheets[n].part) ?? '';
        const rows = [];
        for (const [y, cells] of sheetCells(sheet)) {
          for (const { x, type, style, raw } of cells) {
            // (A cell with nothing in it is only formatting: sheets have those far past their last value.)
            if ((raw === '' && type !== 'inlineStr') || x >= MOST_COLUMNS) continue;
            let value = type === 's' ? strings[Number(raw)] ?? '' : type === 'b' ? (raw === '1' ? 'TRUE' : 'FALSE') : raw;
            if (!type && raw !== '' && !isNaN(Number(raw))) {
              const n2 = Number(raw);
              // A date is days since the end of 1899; a time, a part of a day.
              if (isDate[style]) { const d = new Date(Math.round((n2 - 25569) * 86400000)); value = n2 < 1 ? d.toISOString().slice(11, 19) : d.toISOString().slice(0, n2 % 1 ? 16 : 10).replace('T', ' '); }
              else value = n2;
            }
            (rows[y] ??= [])[x] = value;
          }
        }
        for (let r = 0; r < rows.length; r++) rows[r] ??= [];
        const spans = {};
        for (const [, ref] of sheet.matchAll(MERGE)) { const [a, b] = ref.split(':').map(place); if (b) spans[`${a[0]}/${a[1]}`] = [b[0] - a[0] + 1, b[1] - a[1] + 1]; }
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
      const zip = await unzip(await bytesOf(params, view));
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
        /** The words of a text body, a paragraph each. `scale`: PowerPoint shrank the text by this to fit its box. */
        const words = (body, into, scale, centred) => {
          for (const p of kids(body, 'p')) {
            const line = h('p'), depth = Number(attr(kid(p, 'pPr'), 'lvl') ?? 0), align = attr(kid(p, 'pPr'), 'algn');
            if (align === 'ctr' || (!align && centred)) line.style.textAlign = 'center'; else if (align === 'r') line.style.textAlign = 'right';
            if (depth) line.style.paddingLeft = depth * 28 + 'px';
            for (const r of p.children) {
              if (r.localName === 'br') { line.append(h('br')); continue; }
              if (r.localName !== 'r' && r.localName !== 'fld') continue;
              const pr = kid(r, 'rPr'), span = h('span', {}, kid(r, 't')?.textContent ?? '');
              const sz = attr(pr, 'sz'), color = attr(all(kid(pr, 'solidFill'), 'srgbClr')[0], 'val');
              if (sz) span.style.fontSize = Number(sz) / 100 * (96 / 72) * scale + 'px';
              if (attr(pr, 'b') === '1') span.style.fontWeight = '700';
              if (attr(pr, 'i') === '1') span.style.fontStyle = 'italic';
              if (attr(pr, 'u') && attr(pr, 'u') !== 'none') span.style.textDecoration = 'underline';
              if (/^[0-9a-f]{6}$/i.test(color ?? '')) span.style.color = '#' + color;
              line.append(span);
            }
            into.append(line);
          }
        };
        /**
         * Put one thing of the slide on it. `at` turns where it says it is into where that is
         * on the slide: what's in a group says so in the group's own measure.
         */
        const put = async (el, at) => {
          if (el.localName === 'grpSp') {
            // A group: its place and size on the slide, and the measure its children use inside it.
            const x = kid(kid(el, 'grpSpPr'), 'xfrm'), n = name => kid(x, name);
            const [off, ext, chOff, chExt] = [n('off'), n('ext'), n('chOff'), n('chExt')];
            const inside = !off || !chExt || !Number(attr(chExt, 'cx')) || !Number(attr(chExt, 'cy')) ? at : b => {
              const kx = attr(ext, 'cx') / attr(chExt, 'cx'), ky = attr(ext, 'cy') / attr(chExt, 'cy');
              return at({ x: attr(off, 'x') / EMU + (b.x - attr(chOff, 'x') / EMU) * kx, y: attr(off, 'y') / EMU + (b.y - attr(chOff, 'y') / EMU) * ky, w: b.w * kx, h: b.h * ky });
            };
            for (const child of el.children) await put(child, inside);
          } else if (el.localName === 'pic') {
            const b = box(kid(el, 'spPr')), src = await zip.picture(links[attr(all(el, 'blip')[0], 'embed')]?.target ?? '');
            if (b && src) { const p = at(b); inner.append(h('img', { src, alt: '', style: `position:absolute;left:${p.x}px;top:${p.y}px;width:${p.w}px;height:${p.h}px` })); }
          } else if (el.localName === 'graphicFrame' && all(el, 'tbl')[0]) {
            // A table: its rows and cells, where its frame is.
            const b = box(el) ?? { x: 48, y: flow, w: W - 96, h: null }, p = at(b);
            const table = h('table', { class: 'vw-slide-table', style: `left:${p.x}px;top:${p.y}px;width:${p.w}px` });
            for (const tr of all(el, 'tr')) {
              const row = h('tr');
              for (const tc of kids(tr, 'tc')) {
                if (attr(tc, 'hMerge') === '1' || attr(tc, 'vMerge') === '1') continue;
                const fill = attr(all(kid(kid(tc, 'tcPr'), 'solidFill'), 'srgbClr')[0], 'val');
                const cell = h('td', { colspan: attr(tc, 'gridSpan'), rowspan: attr(tc, 'rowSpan'), style: /^[0-9a-f]{6}$/i.test(fill ?? '') ? `background:#${fill}` : null });
                words(kid(tc, 'txBody'), cell, 1, false);
                row.append(cell);
              }
              table.append(row);
            }
            inner.append(table);
          } else if (el.localName === 'sp' || el.localName === 'cxnSp') {
            const pr = kid(el, 'spPr'), body = kid(el, 'txBody');
            const kind = attr(all(el, 'ph')[0], 'type'), title = kind === 'title' || kind === 'ctrTitle';
            const fill = attr(all(kid(pr, 'solidFill'), 'srgbClr')[0], 'val'), line = attr(all(kid(pr, 'ln'), 'srgbClr')[0], 'val');
            const b = box(pr) ?? fromLayout(el);
            if (!body?.textContent.trim() && !(b && (fill || line))) return;       // nothing of it shows
            const p = at(b ?? { x: 48, y: flow, w: W - 96, h: null });
            // Where the text stands in its box, top to bottom; and how far PowerPoint shrank it to fit.
            const bodyPr = kid(body, 'bodyPr'), anchor = attr(bodyPr, 'anchor') ?? (title ? 'ctr' : 't');
            const scale = Number(attr(kid(bodyPr, 'normAutofit'), 'fontScale') ?? 100000) / 100000;
            const shape = h('div', { class: 'vw-shape', style: `left:${p.x}px;top:${p.y}px;width:${p.w}px;${p.h ? `min-height:${p.h}px;` : ''}font-size:${(title ? 40 : 22) * scale}px;`
              + `${title ? 'font-weight:600;' : ''}justify-content:${anchor === 'ctr' ? 'center' : anchor === 'b' ? 'flex-end' : 'flex-start'};`
              + (/^[0-9a-f]{6}$/i.test(fill ?? '') ? `background:#${fill};` : '') + (/^[0-9a-f]{6}$/i.test(line ?? '') ? `border:1px solid #${line};` : '') + (attr(kid(pr, 'prstGeom'), 'prst') === 'ellipse' ? 'border-radius:50%;' : '') });
            if (body) words(body, shape, scale, kind === 'ctrTitle' || kind === 'subTitle');
            inner.append(shape);
            if (!b) flow += 60 + 30 * shape.children.length;
          }
        };
        for (const el of all(slide, 'spTree')[0]?.children ?? []) await put(el, b => b);
        list.append(h('div', { class: 'vw-slide' }, inner));
      }
      // Each slide as wide as the window lets it be, what's on it scaled with it; and as tall
      // as what's on it, where that runs past the slide's own foot (text that was too long for its box).
      const fit = () => {
        for (const s of list.children) {
          const w = Math.min(W, view.body.clientWidth - 32), k = w / W, inner = s.firstChild;
          const tall = Math.max(H, ...[...inner.children].map(c => c.offsetTop + c.offsetHeight));
          s.style.width = w + 'px'; s.style.height = tall * k + 'px';
          inner.style.transform = `scale(${k})`;
        }
      };
      view.body.replaceChildren(list.children.length ? list : h('div', { class: 'vw-note' }, T('This presentation has no slides.')));
      fit();
      new ResizeObserver(fit).observe(view.body);
    } catch (e) { view.fail(e); }
  }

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
    /** The blocks of some lines: called again for what's inside a quote or a list item. */
    const blocks = (ls) => {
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
            const inside = blocks(item.lines);
            // A list of short things: each is its words, not a paragraph of them.
            const content = !loose && inside[0]?.tagName === 'P' ? [...inside[0].childNodes, ...inside.slice(1)] : inside;
            return h('li', { class: task ? 'vw-task' : null }, task ? h('input', { type: 'checkbox', disabled: true, checked: task[1] !== ' ' }) : null, ...content);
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
          if (para.length) out.push(h('p', {}, ...inline(para.join('\n'))));
        }
      }
      return out;
    };
    return blocks(lines);
  }
  async function md(params, ui) {
    const view = frame(ui, params, { width: 780, tools: [editButton(ui, params)] });
    try { view.body.replaceChildren(h('div', { class: 'vw-md' }, ...markdown(new TextDecoder().decode(await bytesOf(params, view)), params))); }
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
