// Tables (.csv, .tsv) and Excel workbooks (.xlsx), shown as a sheet in a
// window: columns sort by a click and take the width they're dragged to, rows
// are narrowed by what's typed in the bar, and a cell that's picked is shown
// whole. And changed: a cell is typed into, rows and columns are put in and
// taken out, what's done is undone, and the file is saved where it was.
//
// A workbook is saved as the one that was opened with only what changed put
// in: its styles, its other sheets and everything this doesn't read are kept
// as they were. Its formulas aren't worked out here (Excel does that when it
// next opens the file), so a cell that holds one isn't typed over; and where
// a sheet has formulas, merged cells or anything else that says where cells
// are, rows and columns are only added at its end, where nothing moves. The
// older format (.xls) is another thing altogether, and isn't read.
(() => {
  const T = window.noodleos.t ?? (s => s);
  const { h } = window.noodleos;
  const V = window.noodleos.viewers;
  const { frame, bytesOf, saver, editButton, unzip, zip, packed, kids, all, attr, rid } = V;
  document.head.append(h('style', {}, `
    .vw-sheet { display: flex; flex-direction: column; height: 100%; min-height: 0; }
    .vw-cell { flex: none; display: flex; gap: 8px; align-items: baseline; min-height: 18px; padding: 3px 10px; border-bottom: 1px solid var(--border); background: var(--background1); font: 12px/1.5 ui-monospace, Menlo, Consolas, monospace; }
    .vw-cell b { flex: none; min-width: 44px; color: var(--muted); font-weight: 600; }
    .vw-cell span { flex: 1; min-width: 0; max-height: 4.5em; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; user-select: text; }
    .vw-scroll { flex: 1; min-height: 0; overflow: auto; outline: none; background: var(--background1); }
    .vw-grid { border-collapse: separate; border-spacing: 0; font: 12px/1.3 system-ui, sans-serif; background: var(--background1); }
    .vw-grid th, .vw-grid td { box-sizing: border-box; height: 23px; min-width: 56px; max-width: 360px; padding: 3px 8px; border-right: 1px solid var(--border); border-bottom: 1px solid var(--border); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .vw-grid td { cursor: cell; scroll-margin: 52px 16px 8px 48px; }
    .vw-grid td.is-number { text-align: right; font-variant-numeric: tabular-nums; }
    .vw-grid td.is-at { outline: 2px solid var(--primary); outline-offset: -2px; }
    .vw-grid td.is-editing { padding: 0; overflow: visible; }
    .vw-edit { box-sizing: border-box; width: 100%; min-width: 120px; height: 100%; padding: 2px 7px; border: 0; outline: 2px solid var(--primary); background: var(--background1); color: inherit; font: inherit; }
    .vw-grid thead th { position: sticky; top: 0; z-index: 2; background: var(--background3); color: var(--muted); font-weight: 500; text-align: center; cursor: pointer; user-select: none; }
    .vw-grid thead th[aria-sort]::after { content: ' ▲'; color: var(--primary); font-size: 9px; }
    .vw-grid thead th[aria-sort=descending]::after { content: ' ▼'; }
    .vw-grid .vw-names > * { position: sticky; top: 23px; z-index: 2; background: var(--background2); font-weight: 650; box-shadow: 0 1px 0 var(--border); }
    .vw-grid th.vw-n { position: sticky; left: 0; z-index: 1; min-width: 40px; max-width: none; background: var(--background3); color: var(--muted); font-weight: 400; text-align: right; cursor: default; }
    .vw-grid thead th.vw-n { z-index: 3; }
    .vw-size { position: absolute; top: 0; right: 0; width: 6px; height: 100%; cursor: col-resize; }
    .vw-menu { position: fixed; z-index: 100000; min-width: 200px; max-width: 280px; padding: 4px; border: 1px solid var(--border); border-radius: 8px; background: var(--background1); box-shadow: var(--shadow-md); font-size: 13px; }
    .vw-menu button { display: block; width: 100%; padding: 5px 10px; border: 0; border-radius: 5px; background: none; color: var(--frontground); font: inherit; text-align: left; cursor: pointer; }
    .vw-menu button:hover:not(:disabled) { background: var(--background3); }
    .vw-menu button:disabled { opacity: .45; cursor: default; }
    .vw-menu hr { margin: 4px 0; border: 0; border-top: 1px solid var(--border); }
    .vw-menu p { margin: 4px 10px; color: var(--muted); font-size: 12px; line-height: 1.4; }
  `));

  // A table is drawn a part at a time, the next when the last is scrolled to:
  // a sheet of a hundred thousand rows opens as fast as one of ten.
  const ROWS_AT_ONCE = 200, MOST_COLUMNS = 300;
  const EXCEL_ROWS = 1048576, EXCEL_COLUMNS = 16384;      // a sheet has no more: a file that says otherwise isn't opened by Excel
  /** A column's letters, from 0: 0 → A, 27 → AB. */
  const letters = n => { let s = ''; for (n++; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; };
  /** A cell reference's column, from 0: A1 → 0, AB7 → 27. */
  const column = ref => { let x = 0; for (let i = 0; i < ref.length; i++) { const ch = ref.charCodeAt(i); if (ch < 65 || ch > 90) break; x = x * 26 + ch - 64; } return x - 1; };
  const numeric = v => typeof v === 'number' || (typeof v === 'string' && v.trim() !== '' && !isNaN(Number(v)));
  /** Which of two cells comes first: numbers by their size, anything else as words (with the numbers in them counted: a2 before a10). */
  const compare = (p, q) => numeric(p) && numeric(q) ? Number(p) - Number(q) : String(p).localeCompare(String(q), undefined, { numeric: true, sensitivity: 'base' });

  /** A menu at a place on the page: [label, what it does (false: it can't be done now)], null for a line, a string for a note. */
  function popup(left, top, items) {
    const menu = h('div', { class: 'vw-menu', role: 'menu' }, ...items.map(item =>
      item === null ? h('hr') : typeof item === 'string' ? h('p', {}, item)
        : h('button', { role: 'menuitem', disabled: !item[1], onclick: () => { close(); item[1](); } }, item[0])));
    const outside = e => { if (e.type === 'keydown' ? e.key === 'Escape' : !menu.contains(e.target)) close(); };
    const close = () => { menu.remove(); document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', outside, true); };
    document.body.append(menu);
    const box = menu.getBoundingClientRect();
    menu.style.left = Math.max(4, Math.min(left, innerWidth - box.width - 4)) + 'px';
    menu.style.top = Math.max(4, Math.min(top, innerHeight - box.height - 4)) + 'px';
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', outside, true);
  }

  // ---------------------------------------------------------------------
  // The sheet: what a CSV and a workbook's sheet are both shown as
  // ---------------------------------------------------------------------
  let sheets = 0;
  /**
   * `data` (rows of cells: it's changed in place by what's done here) as a
   * sheet: lettered columns and numbered rows, a cell picked with a click or
   * the arrows and shown whole above.
   *
   *   header   the first row names the columns: it stays on top, out of the sorting and the narrowing
   *   spans    cells merged into one, { 'row/col': [rows, cols] }
   *   about    (y, x) → what to say of a cell in place of its value (its formula), or null
   *   edit     given, cells can be changed: { whole, widen, locked }
   *              whole    rows and columns go in and out anywhere (else only at the end, where nothing moves)
   *              widen    a column can be added at the end
   *              locked   (y, x) → why this cell can't be changed, or null
   *   changed  called after every change;  say: tells the person something
   *
   * What's been done is `log`, in order, as { kind: 'cell', y, x, was, now },
   * { kind: 'row' | 'col', at, add, cells, end }: `end` marks one added at
   * the end, which moves nothing.
   */
  function sheet(data, opts = {}) {
    const id = `vw-sheet-${++sheets}`, can = opts.edit ?? null, spans = opts.spans ?? {};
    const thead = h('thead'), tbody = h('tbody'), table = h('table', { class: 'vw-grid', id }, thead, tbody);
    const sizes = h('style'), where = h('b'), says = h('span');
    const scroll = h('div', { class: 'vw-scroll', tabindex: '0' }, table);
    const el = h('div', { class: 'vw-sheet' }, sizes, h('div', { class: 'vw-cell' }, where, says), scroll);
    const covered = new Set();
    for (const [key, [r, c]] of Object.entries(spans)) { const [y, x] = key.split('/').map(Number); for (let i = 0; i < r; i++) for (let j = 0; j < c; j++) if (i || j) covered.add(`${y + i}/${x + j}`); }
    if (!data.length) data.push([]);
    let named = !!opts.header, width = 1, sort = null, words = [], shown = [], drawn = 0, more = null, at = null;
    const lines = new Map(), widths = new Map(), done = [], undone = [];

    const value = (y, x) => data[y]?.[x] ?? '';
    const fill = (td, v) => { const s = String(v); td.textContent = s; td.classList.toggle('is-number', numeric(v)); td.title = s.length > 40 ? s : ''; return td; };
    const cellAt = (y, x) => { for (const c of lines.get(y)?.children ?? []) if (c.x === x) return c; return null; };
    const line = y => {
      // Merged cells are drawn as one only while the rows are where the sheet has them.
      const merged = !named && !sort && !words.length;
      const tr = h('tr', {}, h('th', { class: 'vw-n' }, String(y + 1)));
      for (let x = 0; x < width; x++) {
        if (merged && covered.has(`${y}/${x}`)) continue;
        const span = merged ? spans[`${y}/${x}`] : null;
        tr.append(Object.assign(fill(h('td', { rowspan: span?.[0], colspan: span?.[1] }), value(y, x)), { x }));
      }
      tr.y = y;
      lines.set(y, tr);
      return tr;
    };
    // The last row drawn is watched: when it comes into view, the next part is drawn under it.
    const part = () => {
      tbody.append(...shown.slice(drawn, drawn + ROWS_AT_ONCE).map(line));
      drawn = Math.min(shown.length, drawn + ROWS_AT_ONCE);
      more?.disconnect();
      if (drawn < shown.length) { more = new IntersectionObserver(seen => { if (seen.some(e => e.isIntersecting)) part(); }, { root: scroll, rootMargin: '600px' }); more.observe(tbody.lastElementChild); }
    };
    const draw = () => {
      lines.clear();
      width = Math.min(MOST_COLUMNS, data.reduce((most, r) => Math.max(most, r.length), 1));
      const rows = data.map((_, y) => y).slice(named ? 1 : 0);
      if (sort) {
        const { x, down } = sort;
        // (Empty cells come last, whichever way it's sorted; rows that are equal stay as they were.)
        rows.sort((a, b) => { const p = value(a, x), q = value(b, x); return (p === '') - (q === '') || compare(p, q) * (down ? -1 : 1) || a - b; });
      }
      shown = words.length ? rows.filter(y => words.every(w => data[y].some(v => String(v ?? '').toLowerCase().includes(w)))) : rows;
      thead.replaceChildren(
        h('tr', {}, h('th', { class: 'vw-n' }), ...Array.from({ length: width }, (_, x) => Object.assign(
          h('th', { 'aria-sort': sort?.x === x ? (sort.down ? 'descending' : 'ascending') : null }, letters(x), h('span', { class: 'vw-size' })), { x }))),
        ...(named ? [Object.assign(line(0), { className: 'vw-names' })] : []));
      tbody.replaceChildren();
      drawn = 0;
      part();
      mark();
    };

    // The cell that's picked.
    const mark = show => {
      table.querySelector('.is-at')?.classList.remove('is-at');
      if (!at) return;
      at = { y: Math.min(at.y, data.length - 1), x: Math.min(at.x, width - 1) };
      if (show && shown.includes(at.y)) while (!lines.has(at.y) && drawn < shown.length) part();
      const td = cellAt(at.y, at.x);
      td?.classList.add('is-at');
      if (show) td?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      where.textContent = letters(at.x) + (at.y + 1);
      says.textContent = opts.about?.(at.y, at.x) ?? String(value(at.y, at.x));
    };
    const pick = (y, x, show) => { at = { y, x }; mark(show); };
    const move = (dy, dx) => {
      const rows = named ? [0].concat(shown) : shown;
      if (!at) return pick(rows[0] ?? 0, 0, true);
      const i = Math.max(0, rows.indexOf(at.y));
      pick(rows[Math.max(0, Math.min(rows.length - 1, i + dy))] ?? at.y, Math.max(0, Math.min(width - 1, at.x + dx)), true);
    };

    // Changes: each is done through `act`, so it can be undone, and is in the log.
    const apply = (op, back) => {
      const put = op.add !== back;
      if (op.kind === 'cell') { const r = data[op.y]; while (r.length < op.x) r.push(''); r[op.x] = back ? op.was : op.now; }
      else if (op.kind === 'row') put ? data.splice(op.at, 0, [...op.cells]) : data.splice(op.at, 1);
      else for (const [y, r] of data.entries()) { if (!put) r.splice(op.at, 1); else { while (r.length < op.at) r.push(''); r.splice(op.at, 0, op.cells[y] ?? ''); } }
    };
    const after = op => {
      if (op.kind === 'cell') { const td = cellAt(op.y, op.x); if (td) fill(td, value(op.y, op.x)); mark(); }
      else { if (op.kind === 'col') { widths.clear(); size(); } draw(); }
      opts.changed?.();
    };
    const act = op => { apply(op, false); done.push(op); undone.length = 0; after(op); };
    const undo = () => { const op = done.pop(); if (op) { apply(op, true); undone.push(op); after(op); } };
    const redo = () => { const op = undone.pop(); if (op) { apply(op, false); done.push(op); after(op); } };
    /** Why a cell can't be changed (said to the person), or nothing: it can. */
    const refused = (y, x) => {
      const why = can ? can.locked?.(y, x) : true;
      if (typeof why === 'string') opts.say?.(why);
      return why;
    };
    const write = (y, x, now) => { if (!refused(y, x) && String(value(y, x)) !== now) act({ kind: 'cell', y, x, was: value(y, x), now }); };
    /** Type into the picked cell: over what it holds, or (`first`) starting with a letter just typed. */
    const edit = first => {
      if (!at) return;
      // (Another cell may be picked before this one is left: what's typed is this one's.)
      const { y, x } = at, td = cellAt(y, x);
      if (!td || refused(y, x)) return;
      const input = h('input', { class: 'vw-edit', value: first ?? String(value(y, x)), 'aria-label': where.textContent });
      let over = false;
      const end = (keep, dy = 0, dx = 0) => {
        if (over) return;
        over = true;
        td.classList.remove('is-editing');
        fill(td, value(y, x));
        if (keep) write(y, x, input.value);
        if (dy || dx) move(dy, dx);
      };
      input.addEventListener('blur', () => end(true));
      input.addEventListener('keydown', e => {
        if (e.key === 'Enter') end(true, 1, 0);
        else if (e.key === 'Tab') end(true, 0, e.shiftKey ? -1 : 1);
        else if (e.key === 'Escape') end(false);
        // (Saving saves what's being typed too.)
        else { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') end(true); return; }
        e.preventDefault(); e.stopPropagation();
        scroll.focus({ preventScroll: true });
      });
      td.classList.add('is-editing');
      td.replaceChildren(input);
      input.focus();
      if (first === undefined) input.select();
    };
    const menu = (left, top) => {
      const y = at?.y ?? data.length - 1, x = at?.x ?? width - 1;
      // (A new row is as long as the one it's put beside: a table's rows are of one length.)
      const row = (i, add, end) => () => act({ kind: 'row', at: i, add, end, cells: add ? Array.from(data[Math.min(i, data.length - 1)], () => '') : [...data[i]] });
      const col = (i, add, end) => () => act({ kind: 'col', at: i, add, end, cells: add ? [] : data.map(r => r[i] ?? '') });
      popup(left, top, can.whole
        ? [[T('Insert a row above'), row(y, true)], [T('Insert a row below'), row(y + 1, true)], [T('Delete this row'), data.length > 1 && row(y, false)], null,
           [T('Insert a column to the left'), col(x, true)], [T('Insert a column to the right'), col(x + 1, true)], [T('Delete this column'), width > 1 && col(x, false)]]
        : [[T('Add a row at the end'), row(data.length, true, true)], [T('Add a column at the end'), can.widen && width < MOST_COLUMNS && col(width, true, true)],
           T('This sheet has formulas, merged cells or the like, which say where cells are: rows and columns are only added at its end.')]);
    };

    const size = () => { sizes.textContent = [...widths].map(([x, w]) => `#${id} tr > :nth-child(${x + 2}) { min-width: ${w}px; max-width: ${w}px; }`).join('\n'); };
    const cellOf = e => { const td = e.target.closest?.('td'); return td && table.contains(td) ? { y: td.parentNode.y, x: td.x } : null; };
    const isHandle = e => e.target.classList?.contains('vw-size');
    scroll.addEventListener('pointerdown', e => { const c = cellOf(e); if (c && e.target.localName !== 'input') pick(c.y, c.x); });
    scroll.addEventListener('dblclick', e => { if (cellOf(e) && e.target.localName !== 'input') edit(); });
    scroll.addEventListener('contextmenu', e => { const c = cellOf(e); if (!can || !c) return; e.preventDefault(); pick(c.y, c.x); menu(e.clientX, e.clientY); });
    // A column's letter sorts by it: up, then down, then as the file has it.
    thead.addEventListener('click', e => {
      const x = e.target.closest('th')?.x;
      if (x === undefined || isHandle(e)) return;
      sort = sort?.x !== x ? { x, down: false } : sort.down ? null : { x, down: true };
      draw();
    });
    // The edge of a column's letter is dragged to the width wanted (twice clicked: the width it had).
    thead.addEventListener('pointerdown', e => {
      if (!isHandle(e)) return;
      const th = e.target.parentNode, from = e.clientX, was = th.getBoundingClientRect().width;
      const drag = m => { widths.set(th.x, Math.max(36, Math.round(was + m.clientX - from))); size(); };
      e.preventDefault();
      e.target.setPointerCapture(e.pointerId);
      e.target.addEventListener('pointermove', drag);
      e.target.addEventListener('lostpointercapture', () => e.target.removeEventListener('pointermove', drag), { once: true });
    });
    thead.addEventListener('dblclick', e => { if (isHandle(e)) { widths.delete(e.target.parentNode.x); size(); } });
    scroll.addEventListener('keydown', e => {
      if (e.target !== scroll) return;
      const mod = e.ctrlKey || e.metaKey, k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      const moves = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1], PageUp: [-20, 0], PageDown: [20, 0], Home: [0, -MOST_COLUMNS], End: [0, MOST_COLUMNS] };
      if (moves[k] && !mod) move(...moves[k]);
      else if (mod && k === 'c' && at) navigator.clipboard?.writeText(String(value(at.y, at.x)));
      else if (mod && k === 'z') e.shiftKey ? redo() : undo();
      else if (mod && k === 'y') redo();
      else if (mod || e.altKey) return;
      else if (k === 'Enter' || k === 'F2') can ? edit() : move(1, 0);
      else if (k === 'Delete' || k === 'Backspace') { if (at && can) write(at.y, at.x, ''); }
      else if (e.key.length === 1 && can && at) edit(e.key);
      else return;
      e.preventDefault();
    });

    draw();
    return { el, log: done, undo, redo,
      /** Only the rows that have every word of `text` somewhere in them. */
      filter(text) { words = text.toLowerCase().split(/\s+/).filter(Boolean); draw(); },
      header(on) { named = on; draw(); },
      /** The menu of what's done to rows and columns, under `rect` (a button's place). */
      menu: rect => menu(rect.left, rect.bottom + 2),
      state: () => ({ rows: data.length - (named ? 1 : 0), shown: shown.length, header: named, undo: done.length, redo: undone.length }) };
  }

  /**
   * What a table's viewer has in its bar, for whichever sheet is shown (a
   * workbook has several): how many rows, the words to narrow them by, whether
   * the first row names the columns; and for changing it, undoing, doing
   * again, and the rows and columns menu.
   */
  function sheetTools() {
    let now = null;
    const button = (icon, title, onclick) => h('button', { class: 'btn btn-sm', title, 'aria-label': title, onclick }, h('i', { class: `bx ${icon}` }));
    const count = h('span', { style: 'color:var(--muted); white-space:nowrap' });
    const search = h('input', { type: 'search', class: 'form-control', placeholder: T('Filter rows'), 'aria-label': T('Filter rows') });
    const names = button('bx-dock-top', T('The first row names the columns'), () => { now.header(!now.state().header); sync(); });
    const undo = button('bx-undo', T('Undo'), () => now.undo()), redo = button('bx-redo', T('Redo'), () => now.redo());
    const more = button('bx-table', T('Rows and columns'), () => now.menu(more.getBoundingClientRect()));
    const sync = () => {
      const s = now.state();
      count.textContent = s.shown < s.rows ? T('{shown} of {rows} rows', s) : T('{rows} rows', s);
      names.setAttribute('aria-pressed', String(s.header));
      names.style.color = s.header ? 'var(--primary)' : '';
      undo.disabled = !s.undo; redo.disabled = !s.redo;
    };
    search.addEventListener('input', () => { now.filter(search.value); sync(); });
    return { elements: [count, search, names, undo, redo, more], sync, show(s) { now = s; s.filter(search.value); sync(); } };
  }

  // ---------------------------------------------------------------------
  // CSV
  // ---------------------------------------------------------------------
  /** Whichever of , ; tab | separates this file's fields: the one its first line has most of. */
  const separatorOf = text => {
    const first = text.slice(0, text.indexOf('\n') >= 0 ? text.indexOf('\n') : undefined);
    return [',', ';', '\t', '|'].map(s => [s, first.split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
  };
  /** CSV as rows: quoted fields, quotes doubled inside them. Lines with nothing on them are left out. */
  function parseCsv(text, separator) {
    const sep = separator ?? separatorOf(text);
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
  /** Rows as CSV, which `parseCsv` reads back as the same rows: a field is quoted when it has to be. */
  function writeCsv(rows, sep = ',', eol = '\n') {
    const field = v => { const s = String(v ?? ''); return s.includes(sep) || /["\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    return rows.map(r => Array.from(r, field).join(sep) + eol).join('');
  }

  async function csv(params, ui) {
    const tools = sheetTools();
    const view = frame(ui, params, { width: 920, tools: [...tools.elements, editButton(ui, params)] });
    try {
      // Saved as it came: with its separator, its line ends, and the mark some programs start a file with.
      const whole = new TextDecoder().decode(await bytesOf(params, view)), mark = whole.startsWith('﻿') ? '﻿' : '', text = whole.slice(mark.length);
      const sep = /\.tsv$/i.test(params.fileName) ? '\t' : separatorOf(text), eol = text.includes('\r\n') ? '\r\n' : '\n';
      const rows = parseCsv(text, sep);
      const keep = saver(ui, params, view, () => mark + writeCsv(rows, sep, eol));
      view.bar.lastChild.before(keep.button);
      const s = sheet(rows, { header: true, edit: { whole: true }, say: m => ui.notify(m), changed: () => { keep.changed(); tools.sync(); } });
      tools.show(s);
      view.body.replaceChildren(s.el);
    } catch (e) { view.fail(e); }
  }

  // ---------------------------------------------------------------------
  // Excel
  // ---------------------------------------------------------------------
  // A sheet, and its shared strings, are read by scanning their text: a sheet
  // of a million cells is more than the browser's XML parser takes quickly.
  // (Tags may come with a namespace prefix: x:row, x:c.)
  const tag = name => `<(?:\\w+:)?${name}\\b([^>]*?)(?:\\/>|>([\\s\\S]*?)<\\/(?:\\w+:)?${name}>)`;
  const ROW = new RegExp(tag('row'), 'g'), CELL = new RegExp(tag('c'), 'g'), SI = new RegExp(tag('si'), 'g'), DATA = new RegExp(tag('sheetData'));
  const TEXT = /<(?:\w+:)?t\b[^>]*>([\s\S]*?)<\/(?:\w+:)?t>/g, PHONETIC = /<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g;
  const MERGE = /<(?:\w+:)?mergeCell\b[^>]*?\sref="([^"]+)"/g;
  const VALUE = /<(?:\w+:)?v>([\s\S]*?)<\/(?:\w+:)?v>/, FORMULA = /<(?:\w+:)?f\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?f>)/;
  // What says where a sheet's cells are, besides the cells: with any of it, putting a row in the middle would leave it pointing at the wrong ones.
  const PLACED = /<(?:\w+:)?(?:f|mergeCell|conditionalFormatting|dataValidation|autoFilter|tablePart|hyperlink|drawing|legacyDrawing)\b/;
  const attrOf = name => { const re = new RegExp(`\\s${name}="([^"]*)"`); return s => re.exec(s)?.[1] ?? null; };
  const refOf = attrOf('r'), typeOf = attrOf('t'), styleOf = attrOf('s');
  const ENTITY = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
  const unescape = s => s.indexOf('&') < 0 ? s : s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) =>
    e[0] !== '#' ? ENTITY[e] ?? m : String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))));
  const escape = s => s.replace(/[<>&]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c]);
  /** The words of a run of text: every <t> in it but a reading aid's (rPh). */
  const words = inner => { let out = ''; for (const m of (inner ?? '').replace(PHONETIC, '').matchAll(TEXT)) out += unescape(m[1]); return out; };
  /**
   * A sheet's cells, row by row: [y, cells, the row's attributes], a cell
   * being { x, type, style, raw, formula, attrs, inner }. raw: what <v> held,
   * or the inline text. formula: what <f> held (null: the cell has none).
   * attrs and inner: the cell as the file has it, for writing it back.
   */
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
        const type = typeOf(c[1]), inner = c[2] ?? '', f = FORMULA.exec(inner);
        cells.push({ x, type, style: Number(styleOf(c[1]) ?? 0), raw: type === 'inlineStr' ? words(inner) : unescape(VALUE.exec(inner)?.[1] ?? ''),
          formula: f ? unescape(f[1] ?? '') : null, attrs: c[1], inner });
      }
      yield [y, cells, row[1]];
    }
  }

  /** What's typed, as the number a sheet would take it for: not a code that only looks like one (007), nor more digits than a number keeps. */
  const asNumber = s => /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(s) && !/^[+-]?0\d/.test(s) && s.replace(/\D/g, '').length <= 15 ? Number(s) : null;
  /** A date or a time as it's shown here (2024-03-01, 2024-03-01 14:30, 14:30:00), as Excel's count of days. Null: it isn't one. */
  const asDays = s => {
    const d = /^(\d{4})-(\d\d)-(\d\d)(?:[ T](\d\d):(\d\d)(?::(\d\d))?)?$/.exec(s), t = d ? null : /^(\d\d):(\d\d)(?::(\d\d))?$/.exec(s);
    if (d) return Date.UTC(+d[1], d[2] - 1, +d[3], +(d[4] ?? 0), +(d[5] ?? 0), +(d[6] ?? 0)) / 86400000 + 25569;
    return t ? (t[1] * 3600 + t[2] * 60 + +(t[3] ?? 0)) / 86400 : null;
  };
  /** Days since the end of 1899 (a time: a part of a day), as a date is shown here. */
  const fromDays = n => { const d = new Date(Math.round((n - 25569) * 86400000)); return n < 1 ? d.toISOString().slice(11, 19) : d.toISOString().slice(0, n % 1 ? 16 : 10).replace('T', ' '); };

  /**
   * A sheet's XML with what was done to it (`log`, a sheet's changes in
   * order): its rows written again, every cell that wasn't touched as the
   * file had it (its style, its formula), in the place it now has. A cell
   * that was typed into keeps its style, and holds a number, a date (where
   * its style, by `isDate`, is one) or the text itself. All else in the
   * sheet is left as it was. (What's pushed past a sheet's last row or column
   * by rows and columns put in is left out: there's nowhere for it.)
   */
  function writeSheet(text, log, isDate = []) {
    const p = /<(\w+:)?sheetData\b/.exec(text)?.[1] ?? '';
    const blank = () => ({ attrs: '', cells: [] });
    const rows = [];
    for (const [y, cells, attrs] of sheetCells(text)) { rows[y] = { attrs, cells: [] }; for (const c of cells) rows[y].cells[c.x] = c; }
    for (const op of log) {
      if (op.end) continue;
      while (rows.length < (op.kind === 'cell' ? op.y + 1 : op.kind === 'row' ? op.at : 0)) rows.push(blank());
      if (op.kind === 'cell') (rows[op.y] ??= blank()).cells[op.x] = { style: rows[op.y].cells[op.x]?.style ?? 0, now: String(op.now) };
      else if (op.kind === 'row') op.add ? rows.splice(op.at, 0, blank()) : rows.splice(op.at, 1);
      else for (const r of rows) if (r) op.add ? r.cells.length > op.at && r.cells.splice(op.at, 0, undefined) : r.cells.splice(op.at, 1);
    }
    let right = 0, bottom = 0;
    const cell = (c, ref) => {
      if (!('now' in c)) return `<${p}c r="${ref}"${c.attrs.replace(/\sr="[^"]*"/, '')}` + (c.inner === '' ? '/>' : `>${c.inner}</${p}c>`);
      const s = c.style ? ` s="${c.style}"` : '', n = (isDate[c.style] ? asDays(c.now) : null) ?? asNumber(c.now);
      if (c.now === '') return s ? `<${p}c r="${ref}"${s}/>` : '';
      return n !== null ? `<${p}c r="${ref}"${s}><${p}v>${n}</${p}v></${p}c>`
        : `<${p}c r="${ref}"${s} t="inlineStr"><${p}is><${p}t xml:space="preserve">${escape(c.now)}</${p}t></${p}is></${p}c>`;
    };
    const lines = rows.slice(0, EXCEL_ROWS).map((r, y) => {
      if (!r) return '';
      let cells = '';
      r.cells.slice(0, EXCEL_COLUMNS).forEach((c, x) => { if (c) { cells += cell(c, letters(x) + (y + 1)); right = Math.max(right, x); bottom = y; } });
      const attrs = r.attrs.replace(/\s(?:r|spans)="[^"]*"/g, '');
      return cells || attrs.trim() ? `<${p}row r="${y + 1}"${attrs}>${cells}</${p}row>` : '';
    }).join('');
    return text.replace(DATA, () => `<${p}sheetData>${lines}</${p}sheetData>`)
      .replace(/<((?:\w+:)?dimension)\b[^>]*\/>/, (m, name) => `<${name} ref="A1:${letters(right)}${bottom + 1}"/>`);
  }
  /** A workbook (its XML) that has Excel work its formulas out again when it's next opened: what they held was worked out before the change. */
  const recalculated = book => /<(?:\w+:)?calcPr\b/.test(book)
    ? book.replace(/<((?:\w+:)?calcPr)\b([^>]*?)(\/?)>/, (m, name, attrs, end) => `<${name}${attrs.replace(/\sfullCalcOnLoad="[^"]*"/, '')} fullCalcOnLoad="1"${end}>`)
    // (It has its place among a workbook's parts: after the last of these that there is.)
    : book.replace(/<\/((?:\w+:)?)(?:definedNames|externalReferences|functionGroups|sheets)>(?![\s\S]*<\/(?:\w+:)?(?:definedNames|externalReferences|functionGroups|sheets)>)/,
        (m, p) => `${m}<${p}calcPr fullCalcOnLoad="1"/>`);

  async function xlsx(params, ui) {
    const tools = sheetTools();
    const view = frame(ui, params, { width: 920, tools: tools.elements });
    try {
      const file = await unzip(await bytesOf(params, view));
      const book = await file.xml('xl/workbook.xml');
      if (!book) throw new Error(T('not an Excel workbook'));
      const parts = await file.rels('xl/workbook.xml');
      const strings = [...(await file.text('xl/sharedStrings.xml') ?? '').matchAll(SI)].map(m => words(m[2]));
      // Which cells are dates: a number is one when its format says so.
      const styles = await file.xml('xl/styles.xml');
      const custom = Object.fromEntries(all(styles, 'numFmt').map(f => [attr(f, 'numFmtId'), attr(f, 'formatCode')]));
      const isDate = kids(all(styles, 'cellXfs')[0], 'xf').map(xf => {
        const id = Number(attr(xf, 'numFmtId') ?? 0);
        return (id >= 14 && id <= 22) || (id >= 45 && id <= 47) || /[ymdh]/i.test((custom[id] ?? '').replace(/\[[^\]]*\]|"[^"]*"/g, ''));
      });
      const place = ref => [Number(/\d+/.exec(ref)[0]) - 1, column(ref)];
      const named = all(book, 'sheet').map(s => ({ name: attr(s, 'name'), part: parts[rid(s)]?.target }));
      // A workbook of one sheet that nothing else points into is a plain table: rows and columns go in and out anywhere.
      const alone = named.length === 1 && !all(book, 'definedName').length;
      const opened = [];       // the sheets shown so far: { text (its XML, as the file has it), sheet }
      const keep = saver(ui, params, view, async () => {
        const changed = new Map(opened.flatMap((o, n) => o?.sheet.log.length ? [[named[n].part, writeSheet(o.text, o.sheet.log, isDate)]] : []));
        changed.set('xl/workbook.xml', recalculated(await file.text('xl/workbook.xml')));
        return zip(await Promise.all([...file.files.values()].map(f => changed.has(f.name) ? packed(f.name, new TextEncoder().encode(changed.get(f.name))) : f)));
      });
      view.bar.lastChild.before(keep.button);
      const open = async n => {
        const text = await file.text(named[n].part) ?? '', rows = [], formulas = new Map();
        let cut = false;
        for (const [y, cells] of sheetCells(text)) {
          for (const { x, type, style, raw, formula } of cells) {
            // (A cell with nothing in it is only formatting: sheets have those far past their last value.)
            if (raw === '' && type !== 'inlineStr' && formula === null) continue;
            if (x >= MOST_COLUMNS) { cut = true; continue; }
            if (formula !== null) formulas.set(`${y}/${x}`, formula);
            const number = !type && raw !== '' && !isNaN(Number(raw));
            (rows[y] ??= [])[x] = type === 's' ? strings[Number(raw)] ?? '' : type === 'b' ? (raw === '1' ? 'TRUE' : 'FALSE')
              : number ? (isDate[style] ? fromDays(Number(raw)) : Number(raw)) : raw;
          }
        }
        for (let r = 0; r < rows.length; r++) rows[r] ??= [];
        const spans = {};
        for (const [, ref] of text.matchAll(MERGE)) { const [a, b] = ref.split(':').map(place); if (b) spans[`${a[0]}/${a[1]}`] = [b[0] - a[0] + 1, b[1] - a[1] + 1]; }
        return { text, sheet: sheet(rows, { spans, say: m => ui.notify(m), changed: () => { keep.changed(); tools.sync(); },
          about: (y, x) => formulas.has(`${y}/${x}`) ? '=' + formulas.get(`${y}/${x}`) : null,
          edit: { whole: alone && !PLACED.test(text), widen: !cut,
            locked: (y, x) => formulas.has(`${y}/${x}`) ? T('This cell holds a formula, which Excel works out: it isn\'t typed over here.') : null } }) };
      };
      const body = h('div', { class: 'vw-body' }), tabs = h('div', { class: 'vw-tabs', role: 'tablist' });
      const show = async n => {
        [...tabs.children].forEach((t, i) => t.setAttribute('aria-selected', String(i === n)));
        opened[n] ??= await open(n);
        body.replaceChildren(opened[n].sheet.el);
        tools.show(opened[n].sheet);
      };
      named.forEach((s, n) => tabs.append(h('button', { class: 'vw-tab', role: 'tab', onclick: () => show(n).catch(view.fail) }, s.name)));
      view.body.replaceWith(body, tabs);
      await show(0);
    } catch (e) { view.fail(e); }
  }

  window.noodleos.registerPlugin({
    name: 'Tables and workbooks',
    icon: 'bx-table',
    description: T('Opens tables (.csv, .tsv) and Excel workbooks (.xlsx) as a sheet in a window: sorted, narrowed, changed and saved. Nothing is sent anywhere: the files are read in the browser.'),
    viewer: [
      { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml', ext: ['xlsx'], script: xlsx },
      { mime: 'text/csv', ext: ['csv', 'tsv'], script: csv },
    ],
  });

  Object.assign(V, { sheet, compare, parseCsv, writeCsv, sheetCells, writeSheet, recalculated, column, words });
})();
