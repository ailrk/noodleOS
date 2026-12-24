// What the viewers that come with noodleOS share (the files beside this one):
// a viewer's window, a file's bytes and saving them, zip archives read and
// written, and Office's XML read by its local names. It's there for other
// plugins that read files too, as `window.noodleos.viewers`; and what works on
// the files of a storage (list, read, write, rename, remove) as `window.noodleos.files`.
//
// Nothing here is fetched from anywhere, and there's no library: an Office
// file is a zip of XML, and the browser unzips (DecompressionStream) and
// reads XML (DOMParser) by itself.
//
// Everything a file says is put on the page as text, never as markup.
(() => {
  const T = window.noodleos.t ?? (s => s);
  const { h } = window.noodleos;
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
  `));

  /** A viewer's window: a bar (the file's name, and `tools`) over a body. */
  function frame(ui, params, { width = 860, height = 620, tools = [] } = {}) {
    const win = ui.window({ title: params.fileName, width, height });
    win.body.style.padding = '0';
    const body = h('div', { class: 'vw-body' }, h('div', { class: 'vw-note' }, T('Opening…')));
    const name = h('span', { class: 'vw-grow' }, params.fileName);
    const bar = h('div', { class: 'vw-bar' }, name, ...tools,
      h('a', { class: 'btn btn-sm', href: params.url, download: params.fileName, title: T('Download') }, h('i', { class: 'bx bx-download' })));
    const root = h('div', { class: 'vw' }, bar, body);
    win.body.append(root);
    win.show();
    const note = body.firstChild;
    return { win, root, bar, body,
      /** The file's name in the bar, marked while what's shown isn't what's saved. */
      unsaved: is => { name.textContent = (is ? '• ' : '') + params.fileName; },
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
  // ---------------------------------------------------------------------
  // Files, for plugins that work on more than the one they're handed: what's
  // in a folder, a file read and written, folders made, files renamed and
  // removed. A storage is named by its id (`targetId`), a file by its path
  // as the page writes paths (`filePath`: from the storage's top, percent-
  // encoded as one piece; the top itself is ''). Each does what the person
  // using the page may do there, and fails with what the storage said.
  // ---------------------------------------------------------------------
  const enc = encodeURIComponent;
  const asked = async (address, options = {}) => {
    const res = await fetch(address, options);
    if (!res.ok) throw new Error((await res.text().catch(() => '')).replace(/<[^>]*>/g, ' ').trim().slice(0, 200) || T('the storage answered {status}', { status: res.status }));
    return res;
  };
  const changing = (target, more = {}) => ({ headers: { 'X-NoodleOS-TargetId': target, ...more } });
  const files = {
    /** A path as it reads ("my docs/a.txt"), and the path that reads so. */
    plain: path => decodeURIComponent(path),
    path: plain => enc(plain),
    /** The path of `names` under a folder; a path's last name; the folder it's in. */
    join: (dir, ...names) => enc([decodeURIComponent(dir), ...names].filter(Boolean).join('/')),
    name: path => decodeURIComponent(path).split('/').pop(),
    parent: path => enc(decodeURIComponent(path).split('/').slice(0, -1).join('/')),
    /** Where a file's bytes are served: for `fetch`, an <img>, a <video>. */
    url: (target, path) => `/serve?file=${enc(path)}&target=${enc(target)}`,
    /** What's in a folder: [{ name, path, dir, size, mtime, mime }]. */
    list: async (target, dir = '') => (await asked(`/files/list?target=${enc(target)}${dir ? '&dir=' + enc(dir) : ''}`)).json(),
    /** Every file under a folder, those of its folders too: `each(file)` as they're found. */
    async walk(target, dir, each) {
      for (const file of await files.list(target, dir)) { if (file.dir) await files.walk(target, file.path, each); else await each(file); }
    },
    read: async (target, path) => new Uint8Array(await (await asked(files.url(target, path))).arrayBuffer()),
    /** Put `content` (bytes, a Blob, or text) at a path: a new file, or in place of the one there. */
    write: (target, path, content) => asked(`/files/content?file=${enc(path)}`, { method: 'PUT', body: content, ...changing(target, { 'Content-Type': 'application/octet-stream' }) }),
    /** Make a folder, and those above it that aren't there. One that's there is left as it is. */
    folder: (target, path) => asked(`/files/folder?file=${enc(path)}`, { method: 'PUT', ...changing(target) }),
    /** Give a file another name, in the folder it's in. */
    rename: (target, path, name) => asked('/files/rename', { method: 'POST', body: `old=${enc(path)}&new=${enc(name)}`, ...changing(target, { 'Content-Type': 'application/x-www-form-urlencoded' }) }),
    /** Move files or folders into a folder. A name that's taken there gets another ("a (1).txt"): nothing is written over. */
    move: (target, paths, dir) => asked('/files/move', { method: 'POST', body: [paths].flat().map(p => 'src=' + enc(p)).join('&') + '&tgt=' + enc(dir), ...changing(target, { 'Content-Type': 'application/x-www-form-urlencoded' }) }),
    remove: (target, paths) => asked('/files/delete?' + [paths].flat().map(p => 'file=' + enc(p)).join('&'), { method: 'DELETE', ...changing(target) }),
    /** A size as people read one. */
    size: n => n == null ? '' : n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : n < 1073741824 ? (n / 1048576).toFixed(1) + ' MB' : (n / 1073741824).toFixed(2) + ' GB',
  };
  /** Put `content` (bytes, or text) in the file's place. It fails with what the storage said. */
  const save = (params, content) => files.write(params.targetId, params.filePath, content);
  /**
   * What a viewer that edits has in its bar: a Save button, lit while there's
   * something to save (Ctrl+S does the same). `content` gives what to save.
   * The viewer calls `changed` at every edit.
   */
  function saver(ui, params, view, content) {
    let edits = 0, saved = 0, busy = false;
    const button = h('button', { class: 'btn btn-sm', disabled: true, title: T('Save') + ' (Ctrl+S)' }, h('i', { class: 'bx bx-save' }), ' ', T('Save'));
    const show = () => { button.disabled = busy || edits === saved; view.unsaved(edits !== saved); };
    const go = async () => {
      if (busy || edits === saved) return;
      const now = edits;
      busy = true; show();
      try { await save(params, await content()); saved = now; ui.refresh?.(); }
      catch (e) { ui.notify(T("This couldn't be saved: {why}", { why: e?.message ?? String(e) }), 'error'); }
      busy = false; show();
    };
    button.addEventListener('click', go);
    view.root.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') { e.preventDefault(); go(); } });
    return { button, changed() { edits++; show(); } };
  }
  /** A button that opens the file as text, in whichever editor there is. */
  const editButton = (ui, params) => h('button', { class: 'btn btn-sm', title: T('Edit as text'), onclick: () => ui.open('edit-file', { targetId: params.targetId, path: params.filePath, name: params.fileName }) },
    h('i', { class: 'bx bx-edit-alt' }));
  /** The address of a file beside this one (a picture a page names). */
  const beside = (params, relative) => {
    const dir = decodeURIComponent(params.filePath).split('/').slice(0, -1);
    for (const part of relative.split('/')) { if (part === '..') dir.pop(); else if (part && part !== '.') dir.push(part); }
    return files.url(params.targetId, enc(dir.join('/')));
  };
  const safeLink = url => /^(https?:|mailto:)/i.test(url) ? url : null;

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

  // ---------------------------------------------------------------------
  // Zip: the files in an archive, each read (and inflated) when asked for;
  // and an archive made of files, those of another among them as they were.
  // ---------------------------------------------------------------------
  async function unzip(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let end = bytes.length - 22;
    while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0) throw new Error(T('not a zip archive'));
    const files = new Map();
    let at = view.getUint32(end + 16, true);
    for (let n = view.getUint16(end + 10, true); n > 0 && view.getUint32(at, true) === 0x02014b50; n--) {
      const method = view.getUint16(at + 10, true), crc = view.getUint32(at + 16, true), packed = view.getUint32(at + 20, true), size = view.getUint32(at + 24, true);
      const nameLength = view.getUint16(at + 28, true), extra = view.getUint16(at + 30, true), comment = view.getUint16(at + 32, true);
      const local = view.getUint32(at + 42, true);
      const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
      const start = () => local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      files.set(name, { name, size, method, crc, get data() { return bytes.subarray(start(), start() + packed); }, async bytes() {
        const data = this.data;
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
  const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n; });
  const crc32 = bytes => { let c = ~0; for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 255] ^ (c >>> 8); return ~c >>> 0; };
  /** A file for an archive, deflated: what `zip` takes. */
  const packed = async (name, bytes) => ({ name, method: 8, crc: crc32(bytes), size: bytes.length,
    data: new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()) });
  /**
   * An archive of `entries`, in their order: each as `packed` makes one, or
   * as `unzip` found it (taken as it is, not inflated and deflated again).
   */
  function zip(entries) {
    const names = entries.map(e => new TextEncoder().encode(e.name));
    // What a file's own header and its line in the directory both say: UTF-8 names, how it's packed, its sum and sizes.
    const about = (v, at, e, name) => {
      v.setUint16(at, 20, true); v.setUint16(at + 2, 0x0800, true); v.setUint16(at + 4, e.method, true); v.setUint16(at + 8, 0x21, true);
      v.setUint32(at + 10, e.crc, true); v.setUint32(at + 14, e.data.length, true); v.setUint32(at + 18, e.size, true); v.setUint16(at + 22, name.length, true);
    };
    const filesSize = entries.reduce((n, e, i) => n + 30 + names[i].length + e.data.length, 0);
    const directorySize = names.reduce((n, name) => n + 46 + name.length, 0);
    const out = new Uint8Array(filesSize + directorySize + 22), v = new DataView(out.buffer);
    let at = 0, line = filesSize;
    entries.forEach((e, i) => {
      v.setUint32(line, 0x02014b50, true); v.setUint16(line + 4, 20, true); about(v, line + 6, e, names[i]); v.setUint32(line + 42, at, true);
      out.set(names[i], line + 46); line += 46 + names[i].length;
      v.setUint32(at, 0x04034b50, true); about(v, at + 4, e, names[i]);
      out.set(names[i], at + 30); out.set(e.data, at + 30 + names[i].length); at += 30 + names[i].length + e.data.length;
    });
    v.setUint32(line, 0x06054b50, true); v.setUint16(line + 8, entries.length, true); v.setUint16(line + 10, entries.length, true);
    v.setUint32(line + 12, directorySize, true); v.setUint32(line + 16, filesSize, true);
    return out;
  }
  // XML, by local names: Office's parts are all namespaces.
  const kids = (el, name) => [...(el?.children ?? [])].filter(c => c.localName === name);
  const kid = (el, name) => kids(el, name)[0] ?? null;
  const all = (el, name) => [...(el?.getElementsByTagNameNS('*', name) ?? [])];
  const attr = (el, name) => { for (const a of el?.attributes ?? []) if (a.localName === name) return a.value; return null; };
  /** The relationship an element names (its r:id), which is not its own id. */
  const rid = el => { for (const a of el?.attributes ?? []) if (a.localName === 'id' && /relationships$/.test(a.namespaceURI ?? '')) return a.value; return null; };
  const EMU = 9525;       // Office's units to a pixel

  window.noodleos.files = files;
  window.noodleos.viewers = { frame, bytesOf, save, saver, editButton, beside, safeLink, readable, unzip, zip, packed, kids, kid, all, attr, rid, EMU };
})();
