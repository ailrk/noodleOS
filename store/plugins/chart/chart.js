// Chart: a table drawn. Cable in a CSV file, a table's window or JSON (or
// "Chart" in a CSV's menu): the first column that isn't numbers names the
// points, and every column of numbers is a series. As lines, bars, or a pie
// of the first series. Hover for the numbers; Save writes it as an SVG.
(() => {
  const { T, h, open } = window.noodleos.toolkit;
  const F = window.noodleos.files, V = window.noodleos.viewers;
  // Told apart by people who don't see every colour too (Okabe and Ito's), always in this order: a series keeps its colour.
  const COLOURS = ['#0072B2', '#E69F00', '#009E73', '#CC79A7', '#56B4E9', '#D55E00', '#7A6FD0', '#8C8C8C'];
  const numberOf = v => { const s = String(v ?? '').trim().replace(/,(?=\d{3}\b)/g, ''); return s !== '' && isFinite(s) ? Number(s) : null; };
  /** Rows (the first: the columns' names) as what's drawn: { labels, series: [{ name, values }] }. Eight series at most. */
  function seriesOf(rows) {
    if (rows.length < 2) return { labels: [], series: [] };
    const [head, ...body] = rows, columns = head.map((name, c) => ({ name: String(name ?? ''), c, cells: body.map(r => r[c]) }));
    const numeric = col => { const said = col.cells.filter(v => String(v ?? '').trim() !== ''); return said.length > 0 && said.filter(v => numberOf(v) !== null).length >= said.length * 0.8; };
    const named = columns.find(col => !numeric(col));
    return { labels: named ? named.cells.map(v => String(v ?? '')) : body.map((_, i) => String(i + 1)),
      series: columns.filter(col => col !== named && numeric(col)).slice(0, COLOURS.length).map(col => ({ name: col.name, values: col.cells.map(numberOf) })) };
  }
  /** JSON as rows: a list of objects (their keys the columns), or a list of lists as it is. */
  const rowsOf = value => !Array.isArray(value) ? [] : value.every(Array.isArray) ? value
    : (keys => [keys, ...value.map(o => keys.map(k => o?.[k]))])([...new Set(value.flatMap(o => o && typeof o === 'object' ? Object.keys(o) : []))]);
  /** Round numbers to mark an axis from `low` to `high` with: about five of them. */
  function ticks(low, high) {
    if (low === high) high = low + 1;
    const rough = (high - low) / 5, power = 10 ** Math.floor(Math.log10(rough)), step = [1, 2, 5, 10].map(m => m * power).find(s => s >= rough);
    const out = [];
    for (let v = Math.floor(low / step) * step; v <= high + step * 1e-9; v += step) out.push(Number(v.toPrecision(12)));
    if (out[out.length - 1] < high) out.push(Number((out[out.length - 1] + step).toPrecision(12)));
    return out;
  }
  window.noodleosChart = { seriesOf, rowsOf, ticks };

  const NS = 'http://www.w3.org/2000/svg';
  const s = (tag, attrs = {}, ...kids) => { const el = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v); el.append(...kids); return el; };
  const short = n => Math.abs(n) >= 1e6 ? (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M' : Math.abs(n) >= 1e4 ? (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'k' : String(Number(n.toPrecision(6)));

  /** The chart as an SVG, and what to say of the mark under a point of it (for the tooltip). */
  function drawn({ labels, series }, kind, ink) {
    const W = 720, Ht = 400, svg = s('svg', { xmlns: NS, viewBox: `0 0 ${W} ${Ht}`, width: W, height: Ht, style: `font: 12px system-ui, sans-serif; color: ${ink.text}` });
    const marks = [];                                    // { x, y, w, h (where it answers to the pointer), says }
    const legend = series.length > 1 || kind === 'pie';
    if (kind === 'pie') {
      // The first series' share of its sum; past seven slices the smallest are one, "Other".
      const all = labels.map((name, i) => ({ name, value: Math.max(0, series[0].values[i] ?? 0) })).filter(p => p.value > 0).sort((a, b) => b.value - a.value);
      const parts = all.length > 8 ? [...all.slice(0, 7), { name: T('Other'), value: all.slice(7).reduce((n, p) => n + p.value, 0) }] : all;
      const sum = parts.reduce((n, p) => n + p.value, 0), cx = 200, cy = Ht / 2, r = 150;
      let turn = -Math.PI / 2;
      parts.forEach((p, i) => {
        const a = turn, b = turn += p.value / sum * 2 * Math.PI, at = t => [cx + r * Math.cos(t), cy + r * Math.sin(t)];
        const path = parts.length === 1 ? s('circle', { cx, cy, r }) : s('path', { d: `M${cx},${cy} L${at(a)} A${r},${r} 0 ${b - a > Math.PI ? 1 : 0} 1 ${at(b)} Z` });
        path.setAttribute('fill', i === 7 ? COLOURS[7] : COLOURS[i]); path.setAttribute('stroke', ink.surface); path.setAttribute('stroke-width', 2);
        path.dataset.says = `${p.name}: ${short(p.value)} (${(p.value / sum * 100).toFixed(1)}%)`;
        svg.append(path);
        svg.append(s('rect', { x: 400, y: 60 + i * 24, width: 12, height: 12, rx: 3, fill: i === 7 ? COLOURS[7] : COLOURS[i] }),
          s('text', { x: 420, y: 71 + i * 24, fill: 'currentColor' }, `${p.name}  ${(p.value / sum * 100).toFixed(1)}%`));
      });
      return { svg, marks };
    }
    const left = 56, right = 16, top = legend ? 34 : 14, bottom = 40, w = W - left - right, ht = Ht - top - bottom;
    const values = series.flatMap(x => x.values).filter(v => v !== null);
    // (Bars are lengths from nought: their axis starts there. Lines may start where the numbers do.)
    const marksAt = ticks(kind === 'bar' ? Math.min(0, ...values) : Math.min(...values), Math.max(...values, kind === 'bar' ? 0 : -Infinity));
    const low = marksAt[0], high = marksAt[marksAt.length - 1], y = v => top + ht - (v - low) / (high - low) * ht;
    for (const v of marksAt) svg.append(s('line', { x1: left, x2: W - right, y1: y(v), y2: y(v), stroke: ink.grid, 'stroke-width': 1 }), s('text', { x: left - 8, y: y(v) + 4, 'text-anchor': 'end', fill: ink.muted }, short(v)));
    const n = labels.length, band = w / Math.max(1, n), x = i => left + band * (i + 0.5), every = Math.ceil(n / 9);
    labels.forEach((name, i) => { if (i % every === 0) svg.append(s('text', { x: x(i), y: Ht - bottom + 18, 'text-anchor': 'middle', fill: ink.muted }, name.length > 14 ? name.slice(0, 13) + '…' : name)); });
    if (legend) series.forEach((one, k) => svg.append(s('rect', { x: left + k * 150, y: 8, width: 12, height: 12, rx: 3, fill: COLOURS[k] }), s('text', { x: left + 18 + k * 150, y: 19, fill: 'currentColor' }, one.name.length > 18 ? one.name.slice(0, 17) + '…' : one.name)));
    const says = i => labels[i] + '\n' + series.map(one => `${one.name}: ${one.values[i] === null ? '–' : short(one.values[i])}`).join('\n');
    if (kind === 'bar') {
      const wide = Math.max(1, Math.min(48, (band - 6) / series.length - 2));
      series.forEach((one, k) => one.values.forEach((v, i) => {
        if (v === null) return;
        const bx = x(i) - (series.length * (wide + 2) - 2) / 2 + k * (wide + 2), by = Math.min(y(v), y(0)), bh = Math.max(1, Math.abs(y(v) - y(0))), r = Math.min(4, wide / 2, bh);
        // (Rounded at the end that says how much, square where it stands on the line of nought.)
        svg.append(s('path', { fill: COLOURS[k], d: v >= 0 ? `M${bx},${by + bh} V${by + r} Q${bx},${by} ${bx + r},${by} H${bx + wide - r} Q${bx + wide},${by} ${bx + wide},${by + r} V${by + bh} Z`
          : `M${bx},${by} V${by + bh - r} Q${bx},${by + bh} ${bx + r},${by + bh} H${bx + wide - r} Q${bx + wide},${by + bh} ${bx + wide},${by + bh - r} V${by} Z` }));
      }));
      if (low < 0) svg.append(s('line', { x1: left, x2: W - right, y1: y(0), y2: y(0), stroke: ink.muted, 'stroke-width': 1 }));
    } else {
      series.forEach((one, k) => {
        let d = '', pen = false;
        one.values.forEach((v, i) => { if (v === null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)} `; pen = true; });
        svg.append(s('path', { d, fill: 'none', stroke: COLOURS[k], 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
        if (n <= 40) one.values.forEach((v, i) => { if (v !== null) svg.append(s('circle', { cx: x(i), cy: y(v), r: 4, fill: COLOURS[k], stroke: ink.surface, 'stroke-width': 2 })); });
      });
    }
    for (let i = 0; i < n; i++) marks.push({ x: left + band * i, w: band, at: x(i), says: says(i) });
    return { svg, marks, top, bottom: Ht - bottom };
  }

  let asked = null;
  window.noodleos.registerPlugin({
    name: 'Chart',
    icon: 'bx-line-chart',
    description: T('Draws a table as lines, bars or a pie: a CSV file, a table\'s window or JSON cabled in. Saves the picture as an SVG.'),
    desktop: { group: 'Data' },
    contextMenu: [{ mime: 'text/csv', ext: ['csv', 'tsv'], label: T('Chart'), script: (file, ui) => { asked = { kind: 'file', value: { target: file.targetId, path: file.filePath, name: file.fileName } }; ui.spawn('Chart'); } }],
    node: {
      inputs: [{ name: 'table', accepts: ['file', 'json', 'text'] }],
      output: { produces: 'file' },
      run(inputs, output, ui) {
        const { win, body } = open(ui, T('Chart'), 760, 520);
        const kind = win.state('kind', 'line'), from = win.state('from', null);     // (the file drawn, so the window comes back with it)
        const stage = h('div', { class: 'tl-grow chart-stage', style: 'min-height:0; position:relative; display:grid; place-items:center' }, h('div', { class: 'tl-muted' }, T('Cable a CSV file, a table or JSON here, or choose "Chart" in a CSV\'s menu.')));
        const tip = h('div', { class: 'tl-card chart-tip', style: 'position:absolute; pointer-events:none; white-space:pre; padding:6px 8px; font-size:12px; display:none; z-index:2; background:var(--background1)' });
        const says = h('span', { class: 'tl-muted tl-grow chart-says' });
        const pick = h('select', { 'aria-label': T('Kind of chart') }, h('option', { value: 'line' }, T('Lines')), h('option', { value: 'bar' }, T('Bars')), h('option', { value: 'pie' }, T('Pie')));
        let table = null, name = 'chart', svg = null;
        function draw() {
          pick.value = kind.get();
          if (!table) return;
          if (!table.series.length) { stage.replaceChildren(h('div', { class: 'tl-muted' }, T('There is no column of numbers in that.'))); return; }
          // (Bars past sixty can't be told apart: the first sixty.)
          const shown = kind.get() === 'bar' && table.labels.length > 60 ? { labels: table.labels.slice(0, 60), series: table.series.map(o => ({ ...o, values: o.values.slice(0, 60) })) } : table;
          const look = getComputedStyle(body), ink = { text: look.color, muted: look.getPropertyValue('--muted').trim() || '#888', grid: look.getPropertyValue('--border').trim() || '#ddd', surface: look.getPropertyValue('--background1').trim() || '#fff' };
          const made = drawn(shown, kind.get(), ink);
          svg = made.svg; svg.style.maxWidth = '100%'; svg.style.height = 'auto';
          const line = document.createElementNS(NS, 'line'); line.setAttribute('stroke', ink.muted); line.setAttribute('stroke-dasharray', '3 3'); line.style.display = 'none';
          svg.append(line);
          svg.addEventListener('mousemove', e => {
            const box = svg.getBoundingClientRect(), px = (e.clientX - box.left) / box.width * 720;
            const mark = e.target.dataset?.says ? { says: e.target.dataset.says } : made.marks.find(m => px >= m.x && px < m.x + m.w);
            if (!mark) { tip.style.display = 'none'; line.style.display = 'none'; return; }
            const within = stage.getBoundingClientRect();
            tip.textContent = mark.says; tip.style.display = '';
            tip.style.left = Math.min(within.width - tip.offsetWidth - 4, e.clientX - within.left + 14) + 'px'; tip.style.top = Math.max(0, e.clientY - within.top - tip.offsetHeight - 8) + 'px';
            if (mark.at !== undefined && kind.get() === 'line') { line.style.display = ''; for (const [k, v] of [['x1', mark.at], ['x2', mark.at], ['y1', made.top], ['y2', made.bottom]]) line.setAttribute(k, v); }
          });
          svg.addEventListener('mouseleave', () => { tip.style.display = 'none'; line.style.display = 'none'; });
          stage.replaceChildren(svg, tip);
          says.textContent = T('{n} points, {s} series', { n: table.labels.length, s: table.series.length }) + (shown !== table ? ' · ' + T('the first 60 shown') : '');
          says.dataset.series = table.series.map(o => o.name).join(',');
        }
        async function take(data) {
          try {
            let rows;
            if (data.kind === 'file') {
              const text = new TextDecoder().decode(data.value.target ? await F.read(data.value.target, data.value.path) : new Uint8Array(await (await fetch(data.value.url)).arrayBuffer()));
              rows = /\.json$/i.test(data.value.name) ? rowsOf(JSON.parse(text)) : V.parseCsv(text);
              name = data.value.name.replace(/\.[^.]*$/, '');
              if (data.value.target) from.set({ target: data.value.target, path: data.value.path, name: data.value.name });
            } else rows = data.kind === 'json' ? rowsOf(data.value) : V.parseCsv(String(data.value));
            table = seriesOf(rows);
            draw();
          } catch (e) { ui.notify(T("Chart: that couldn't be read ({why})", { why: e.message }), 'error'); }
        }
        pick.onchange = () => { kind.set(pick.value); draw(); };
        kind.subscribe(draw);
        const save = h('button', { class: 'btn btn-sm' }, h('i', { class: 'bx bx-save' }), ' ', T('Save as SVG'));
        save.onclick = async () => {
          const here = ui.folder();
          if (!svg || !here) { ui.notify(T('Open a folder in the file view to save into.'), 'error'); return; }
          try {
            const file = name + ' (chart).svg', path = F.join(here.path, file);
            await F.write(here.targetId, path, new XMLSerializer().serializeToString(svg));
            ui.notify(T('Saved "{name}".', { name: file })); says.dataset.saved = file;
            ui.refresh();
            output.emit({ kind: 'file', value: { name: file, mime: 'image/svg+xml', target: here.targetId, path, url: F.url(here.targetId, path) } });
          } catch (e) { ui.notify(e.message, 'error'); }
        };
        inputs.on('table', async data => { await take(data); return null; });
        body.append(stage, h('div', { class: 'tl-row' }, says, pick, save));
        win.show();
        if (asked) { take(asked); asked = null; } else if (from.get()) take({ kind: 'file', value: from.get() });
      },
    },
  });
})();
