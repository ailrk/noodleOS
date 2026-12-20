// Telemetry: how this noodleOS is doing, for its admin. What the server
// measures of itself every few seconds (/telemetry: NoodleOS.Server.Telemetry)
// drawn over the last hours: memory, how busy it is, how long it takes to
// answer, how its caches do, and what its files take on disk.
//
// Each chart has one axis and says its values under the pointer; the last
// numbers are also there as a table ("Numbers"), for whoever reads them so.
(() => {
  if (!window.noodleosI18n?.admin) return;       // (the server refuses anyone else anyway)
  const { T, h, open } = window.noodleos.toolkit;

  // The colours of the lines, in this order whatever is drawn (a thing keeps its colour).
  document.head.append(h('style', {}, `
    .tm { --s1: #2a78d6; --s2: #eb6834; --s3: #1baf7a; --s4: #eda100; --s5: #e87ba4; --s6: #008300; --grid: color-mix(in srgb, var(--frontground) 12%, transparent); gap: 12px; }
    :root[data-theme="dark"] .tm { --s1: #3987e5; --s2: #d95926; --s3: #199e70; --s4: #c98500; --s5: #d55181; --s6: #0ca30c; }
    .tm-ranges { display: flex; gap: 2px; padding: 3px; border-radius: 10px; background: var(--background3); width: fit-content; }
    .tm-ranges button { padding: 4px 12px; border: 0; border-radius: 8px; background: none; color: var(--muted); font: inherit; cursor: pointer; }
    .tm-ranges button[aria-pressed=true] { background: var(--background1); color: var(--frontground); font-weight: 600; box-shadow: var(--shadow-sm); }
    .tm-tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 10px; }
    .tm-tile b { display: block; font-size: 22px; font-weight: 600; font-variant-numeric: tabular-nums; letter-spacing: -0.01em; }
    .tm-tile span { color: var(--muted); font-size: 12px; }
    .tm-charts { display: grid; grid-template-columns: repeat(auto-fit, minmax(330px, 1fr)); gap: 10px; transition: opacity .15s; }
    .tm-charts.is-loading { opacity: .5; }
    .tm-chart { position: relative; }
    .tm-chart h4 { margin: 0 0 2px; font-size: 13px; font-weight: 600; }
    .tm-legend { display: flex; flex-wrap: wrap; gap: 4px 12px; font-size: 12px; color: var(--muted); min-height: 16px; }
    .tm-key { display: inline-block; width: 12px; height: 2px; border-radius: 1px; vertical-align: middle; margin-right: 5px; }
    .tm-chart svg { display: block; width: 100%; height: 132px; overflow: visible; }
    .tm-chart text { fill: var(--muted); font-size: 10.5px; font-variant-numeric: tabular-nums; }
    .tm-tip { position: absolute; z-index: 2; pointer-events: none; padding: 6px 9px; border-radius: 8px; background: var(--background1); border: 1px solid var(--border); box-shadow: var(--shadow-md); font-size: 12px; white-space: nowrap; }
    .tm-tip div:first-child { color: var(--muted); margin-bottom: 2px; }
    .tm-tip b { font-variant-numeric: tabular-nums; margin-right: 6px; }
    .tm-bars { display: grid; grid-template-columns: auto 1fr auto; gap: 6px 10px; align-items: center; }
    .tm-bar { height: 12px; border-radius: 0 4px 4px 0; background: var(--s1); min-width: 2px; }
    .tm-numbers table { border-collapse: collapse; font-size: 12px; }
    .tm-numbers td { padding: 2px 14px 2px 0; font-variant-numeric: tabular-nums; }
    .tm-numbers td:first-child { color: var(--muted); }
  `));

  const svg = (tag, attrs = {}, ...children) => {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    el.append(...children);
    return el;
  };
  const size = bytes => bytes >= 1073741824 ? (bytes / 1073741824).toFixed(1) + ' GB' : bytes >= 1048576 ? Math.round(bytes / 1048576) + ' MB' : Math.round(bytes / 1024) + ' KB';
  const whole = n => Math.round(n).toLocaleString();
  const short = n => n === 0 || n >= 100 ? whole(n) : n >= 10 ? n.toFixed(1) : n.toFixed(2);
  const clock = at => new Date(at * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  /** The top of an axis for values up to `most`: a round number, so the lines between are round too. */
  const roundUp = most => { const p = 10 ** Math.floor(Math.log10(most || 1)); return [1, 2, 2.5, 5, 10].map(k => k * p).find(v => v >= most) ?? most; };

  /**
   * A chart of lines over time: `series` [{ name, values }] (a value that's null isn't drawn),
   * `times` in seconds, `show` how a value is written. One axis, from nothing.
   */
  function chart(title, times, series, show) {
    const W = 360, H = 132, left = 44, right = 8, top = 8, bottom = 18;
    const most = roundUp(Math.max(1e-9, ...series.flatMap(s => s.values.filter(v => v !== null))));
    const from = times[0], to = times[times.length - 1] ?? 0;
    const x = t => left + (to === from ? 0 : (t - from) / (to - from)) * (W - left - right);
    const y = v => top + (1 - v / most) * (H - top - bottom);
    const plot = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': title });
    for (const part of [0, 0.5, 1]) {
      plot.append(svg('line', { x1: left, x2: W - right, y1: y(most * part), y2: y(most * part), stroke: 'var(--grid)', 'stroke-width': 1 }),
        Object.assign(svg('text', { x: left - 6, y: y(most * part) + 3.5, 'text-anchor': 'end' }), { textContent: show(most * part) }));
    }
    if (times.length) plot.append(Object.assign(svg('text', { x: left, y: H - 3 }), { textContent: clock(from) }),
      Object.assign(svg('text', { x: W - right, y: H - 3, 'text-anchor': 'end' }), { textContent: clock(to) }));
    series.forEach((s, n) => {
      // A line broken where there's nothing to draw (the server was down, the first sample): its runs, each by itself.
      const runs = [];
      s.values.forEach((v, i) => { if (v === null) return; if (s.values[i - 1] == null) runs.push([]); runs[runs.length - 1].push([x(times[i]).toFixed(1), y(v).toFixed(1)]); });
      const line = run => run.map(([px, py], i) => `${i ? 'L' : 'M'}${px} ${py}`).join('');
      // (One line alone has a wash under it, down to nothing.)
      if (series.length === 1) for (const run of runs) plot.append(svg('path', { d: `${line(run)}L${run[run.length - 1][0]} ${y(0)}L${run[0][0]} ${y(0)}Z`, fill: `var(--s${n + 1})`, opacity: 0.1 }));
      plot.append(svg('path', { d: runs.map(line).join(''), fill: 'none', stroke: `var(--s${n + 1})`, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
    });
    // Under the pointer: a line at the nearest sample, a dot on each line there, and every value.
    const hair = svg('line', { y1: top, y2: H - bottom, stroke: 'var(--muted)', 'stroke-width': 1, visibility: 'hidden' });
    const dots = series.map((_, n) => svg('circle', { r: 4, fill: `var(--s${n + 1})`, stroke: 'var(--background2)', 'stroke-width': 2, visibility: 'hidden' }));
    const tip = h('div', { class: 'tm-tip', hidden: true });
    plot.append(hair, ...dots);
    const card = h('div', { class: 'tl-card tm-chart' }, h('h4', {}, title),
      h('div', { class: 'tm-legend' }, series.length > 1 ? series.map((s, n) => h('span', {}, h('i', { class: 'tm-key', style: `background:var(--s${n + 1})` }), s.name)) : null),
      plot, tip);
    const leave = () => { tip.hidden = true; for (const el of [hair, ...dots]) el.setAttribute('visibility', 'hidden'); };
    plot.addEventListener('pointerleave', leave);
    plot.addEventListener('pointermove', e => {
      if (!times.length) return;
      const box = plot.getBoundingClientRect(), at = from + ((e.clientX - box.left) / box.width * W - left) / (W - left - right) * (to - from);
      const i = times.reduce((best, t, n) => Math.abs(t - at) < Math.abs(times[best] - at) ? n : best, 0);
      hair.setAttribute('x1', x(times[i])); hair.setAttribute('x2', x(times[i])); hair.setAttribute('visibility', 'visible');
      series.forEach((s, n) => {
        const v = s.values[i];
        dots[n].setAttribute('visibility', v === null ? 'hidden' : 'visible');
        if (v !== null) { dots[n].setAttribute('cx', x(times[i])); dots[n].setAttribute('cy', y(v)); }
      });
      tip.replaceChildren(h('div', {}, clock(times[i])), ...series.map((s, n) => h('div', {},
        h('i', { class: 'tm-key', style: `background:var(--s${n + 1})` }), h('b', {}, s.values[i] === null ? '–' : show(s.values[i])), series.length > 1 ? s.name : null)));
      tip.hidden = false;
      const cardBox = card.getBoundingClientRect(), px = e.clientX - cardBox.left;
      tip.style.left = Math.max(4, Math.min(cardBox.width - tip.offsetWidth - 4, px > cardBox.width / 2 ? px - tip.offsetWidth - 12 : px + 12)) + 'px';
      tip.style.top = (plot.getBoundingClientRect().top - cardBox.top + 6) + 'px';
    });
    return card;
  }

  window.noodleos.registerPlugin({
    name: 'Telemetry',
    icon: 'bx-line-chart',
    description: T('How this noodleOS is doing: memory, how busy it is, how fast it answers, its caches and what its files take. For an admin.'),
    desktop: {
      group: 'Tools',
      run(ui) {
        const { win, body } = open(ui, T('Telemetry'), 820, 640);
        body.classList.add('tm');
        let hours = 1;
        const ranges = h('div', { class: 'tm-ranges' }, [[1, T('1 hour')], [6, T('6 hours')], [24, T('24 hours')], [48, T('48 hours')]].map(([n, label]) =>
          h('button', { 'aria-pressed': String(n === hours), onclick: e => { hours = n; for (const b of ranges.children) b.setAttribute('aria-pressed', String(b === e.currentTarget)); load(); } }, label)));
        const tiles = h('div', { class: 'tm-tiles' }), charts = h('div', { class: 'tm-charts' }), storage = h('div', { class: 'tl-card' }), numbers = h('details', { class: 'tm-numbers' });
        body.append(ranges, tiles, charts, storage, numbers);
        const tile = (value, label) => h('div', { class: 'tl-card tm-tile' }, h('b', {}, value), h('span', {}, label));

        const draw = ({ samples }) => {
          if (!samples.length) { charts.replaceChildren(h('div', { class: 'tl-muted' }, T('Nothing has been measured yet: the first numbers come within a quarter of a minute.'))); return; }
          const times = samples.map(s => s.at), last = samples[samples.length - 1];
          const each = f => samples.map((s, i) => { const v = f(s, samples[i - 1]); return Number.isFinite(v) ? v : null; });
          const aMinute = (s, n) => n / s.span * 60;
          // Processor time is counted from when the server started: its use is the difference between two samples.
          const processor = each((s, before) => before && s.cpu >= before.cpu ? (s.cpu - before.cpu) / (s.at - before.at) * 100 : null);
          const plugins = [...new Set(samples.flatMap(s => Object.keys(s.memory.plugins ?? {})))].sort().slice(0, 5);
          const looked = last.cache.hits + last.cache.misses;
          tiles.replaceChildren(
            tile(last.memory.rss ? size(last.memory.rss) : '–', T('Memory')),
            tile(whole(aMinute(last, last.requests.served)), T('Requests a minute')),
            tile(whole(last.requests.mostInFlight), T('At once, at most')),
            tile(looked ? Math.round(last.cache.hits / looked * 100) + '%' : '–', T('Cache hits')),
            tile(`${last.people.sessions} / ${last.people.tabs}`, T('Sessions / open tabs')));
          charts.replaceChildren(
            chart(T('Memory'), times, [{ name: 'noodleOS', values: each(s => s.memory.rss / 1048576) }, ...plugins.map(name => ({ name, values: each(s => s.memory.plugins?.[name] / 1048576) }))], v => whole(v) + ' MB'),
            chart(T('Processor'), times, [{ name: T('Processor'), values: processor }], v => short(v) + '%'),
            chart(T('Requests a minute'), times, [{ name: T('Served'), values: each(s => aMinute(s, s.requests.served)) }, { name: T('Failed'), values: each(s => aMinute(s, s.requests.failed)) }], whole),
            chart(T('Requests at once, at most'), times, [{ name: T('At once'), values: each(s => s.requests.mostInFlight) }], whole),
            chart(T('Time to answer'), times, [{ name: T('On average'), values: each(s => s.requests.served ? s.requests.totalMs / s.requests.served : 0) }, { name: T('The slowest'), values: each(s => s.requests.slowestMs) }], v => whole(v) + ' ms'),
            chart(T('Cache in memory, lookups a minute'), times, [{ name: T('Found'), values: each(s => aMinute(s, s.cache.hits)) }, { name: T('Not found'), values: each(s => aMinute(s, s.cache.misses)) }], whole),
            chart(T('Thumbnails a minute'), times, [{ name: T('From the disk cache'), values: each(s => aMinute(s, s.counts['thumbnails.kept'] ?? 0)) }, { name: T('Made'), values: each(s => aMinute(s, s.counts['thumbnails.made'] ?? 0)) }], whole),
            chart(T('People'), times, [{ name: T('Sessions'), values: each(s => s.people.sessions) }, { name: T('Open tabs'), values: each(s => s.people.tabs) }], whole));
          // What's on disk: a bar a file, to the same measure.
          const files = Object.entries(last.storage.files), most = Math.max(1, ...files.map(([, bytes]) => bytes)), index = last.storage.index ?? {};
          const NAMES = { state: T('Settings, users and sessions'), index: T('Names and thumbnails'), telemetry: T('Telemetry') };
          storage.replaceChildren(h('h4', { style: 'margin:0 0 8px;font-size:13px' }, T('On disk')),
            h('div', { class: 'tm-bars' }, files.flatMap(([what, bytes]) => [h('span', {}, NAMES[what] ?? what), h('div', {}, h('div', { class: 'tm-bar', style: `width:${bytes / most * 100}%` })), h('b', {}, size(bytes))])),
            h('div', { class: 'tl-muted', style: 'margin-top:8px' }, T('{names} names of files, {folders} folders, {thumbnails} thumbnails ({bytes})',
              { names: whole(index.names ?? 0), folders: whole(index.folders ?? 0), thumbnails: whole(index.thumbnails ?? 0), bytes: size(index.thumbnailBytes ?? 0) })));
          // The same as numbers: the latest of everything drawn.
          const rows = [[T('Memory'), size(last.memory.rss ?? 0)], ...Object.entries(last.memory.plugins ?? {}).map(([name, bytes]) => [T('Memory') + ': ' + name, size(bytes)]),
            [T('Haskell heap in use'), last.memory.heap ? size(last.memory.heap) : '–'], [T('Processor'), processor[processor.length - 1] === null ? '–' : short(processor[processor.length - 1]) + '%'],
            [T('Requests a minute'), whole(aMinute(last, last.requests.served))], [T('Failed'), whole(last.requests.failed)], [T('Requests at once, at most'), whole(last.requests.mostInFlight)],
            [T('Time to answer') + ': ' + T('On average'), whole(last.requests.served ? last.requests.totalMs / last.requests.served : 0) + ' ms'], [T('Time to answer') + ': ' + T('The slowest'), whole(last.requests.slowestMs) + ' ms'],
            [T('Cache in memory') + ': ' + T('Found'), whole(last.cache.hits)], [T('Cache in memory') + ': ' + T('Not found'), whole(last.cache.misses)], [T('Cache in memory') + ': ' + T('Kept'), whole(last.cache.held)],
            ...Object.entries(last.counts).map(([name, n]) => [name, whole(n)]), [T('Sessions'), whole(last.people.sessions)], [T('Open tabs'), whole(last.people.tabs)]];
          numbers.replaceChildren(h('summary', {}, T('Numbers')), h('table', {}, rows.map(([what, value]) => h('tr', {}, h('td', {}, what), h('td', {}, value)))));
        };

        // Asked again every sample; what's drawn stays (dimmed) while it's fetched.
        const load = async () => {
          charts.classList.add('is-loading');
          try {
            const res = await ui.fetch(`/telemetry/history?hours=${hours}`);
            if (res.ok) draw(await res.json());
            else charts.replaceChildren(h('div', { class: 'tl-muted' }, T('Only an admin sees this.')));
          } catch { /* offline: what's drawn stays */ }
          charts.classList.remove('is-loading');
        };
        load();
        const again = setInterval(() => { if (!win.root.isConnected) clearInterval(again); else if (!document.hidden) load(); }, 15000);
        win.show();
      },
    },
  });
})();
