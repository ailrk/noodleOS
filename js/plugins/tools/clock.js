// Clock: the time here and in a few other places, a stopwatch, and a timer
// that says when it's done (and rings).
(() => {
  const { T, h, tabs, open } = window.noodleos.toolkit;
  const PLACES = [['UTC', 'UTC'], ['New York', 'America/New_York'], ['London', 'Europe/London'], ['Berlin', 'Europe/Berlin'], ['Shanghai', 'Asia/Shanghai'], ['Tokyo', 'Asia/Tokyo'], ['Sydney', 'Australia/Sydney']];
  const two = n => String(Math.floor(n)).padStart(2, '0');
  const span = ms => `${two(ms / 3600000)}:${two(ms / 60000 % 60)}:${two(ms / 1000 % 60)}`;
  const ring = () => {
    try {
      const audio = new AudioContext();
      [0, 0.35, 0.7].forEach(at => { const o = audio.createOscillator(), g = audio.createGain(); o.frequency.value = 880; g.gain.setValueAtTime(0.15, audio.currentTime + at); g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + at + 0.3); o.connect(g).connect(audio.destination); o.start(audio.currentTime + at); o.stop(audio.currentTime + at + 0.3); });
    } catch { /* no sound: the notice says it */ }
  };
  window.noodleos.registerPlugin({
    name: 'Clock',
    icon: 'bx-time-five',
    description: T('The time here and around the world, a stopwatch, and a timer that tells you when it is done.'),
    desktop: {
      group: 'Tools',
      run(ui) {
        const { win, body } = open(ui, T('Clock'), 300, 380);
        const ticking = new Set();              // what's redrawn while the window is open
        const every = f => { ticking.add(f); f(); return f; };
        // Stopwatch and timer keep going when their tab isn't the one shown.
        const watch = { since: 0, before: 0, laps: [] }, timer = { until: 0, left: 5 * 60000, rung: true };
        const clock = () => {
          const now = h('div', { class: 'tl-big', style: 'font-size:44px;text-align:center' }), day = h('div', { class: 'tl-muted', style: 'text-align:center' });
          const rows = PLACES.map(([name, zone]) => { const at = h('span', { class: 'tl-mono' }); return [h('div', { class: 'tl-row' }, h('span', { class: 'tl-grow' }, name), at), at, zone]; });
          every(() => {
            const d = new Date();
            now.textContent = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
            day.textContent = d.toLocaleDateString([], { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
            for (const [, at, zone] of rows) at.textContent = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', timeZone: zone });
          });
          return h('div', { style: 'display:flex;flex-direction:column;gap:8px' }, now, day, h('div', { class: 'tl-card', style: 'display:flex;flex-direction:column;gap:5px' }, ...rows.map(r => r[0])));
        };
        const stopwatch = () => {
          const face = h('div', { class: 'tl-big', style: 'font-size:40px;text-align:center' }), laps = h('div', { class: 'tl-grow tl-mono tl-muted', style: 'overflow:auto;text-align:center' });
          const go = h('button', { class: 'btn btn-accent' }), lap = h('button', { class: 'btn' }, T('Lap')), reset = h('button', { class: 'btn' }, T('Reset'));
          const run = () => watch.before + (watch.since ? Date.now() - watch.since : 0);
          const draw = () => { const ms = run(); face.textContent = `${span(ms)}.${two(ms % 1000 / 10)}`; go.textContent = watch.since ? T('Stop') : T('Start'); laps.replaceChildren(...watch.laps.map((l, i) => h('div', {}, `${i + 1}.  ${span(l)}.${two(l % 1000 / 10)}`))); };
          go.onclick = () => { if (watch.since) { watch.before = run(); watch.since = 0; } else watch.since = Date.now(); draw(); };
          lap.onclick = () => { if (run()) { watch.laps.unshift(run()); draw(); } };
          reset.onclick = () => { watch.since = 0; watch.before = 0; watch.laps = []; draw(); };
          every(draw);
          return h('div', { style: 'display:flex;flex-direction:column;gap:10px;height:100%' }, face, h('div', { class: 'tl-row', style: 'justify-content:center' }, go, lap, reset), laps);
        };
        const countdown = () => {
          const face = h('div', { class: 'tl-big', style: 'font-size:40px;text-align:center' });
          const minutes = h('input', { type: 'number', min: 0, max: 999, value: Math.floor(timer.left / 60000), style: 'width:70px', 'aria-label': T('Minutes') });
          const seconds = h('input', { type: 'number', min: 0, max: 59, value: Math.floor(timer.left / 1000 % 60), style: 'width:60px', 'aria-label': T('Seconds') });
          const go = h('button', { class: 'btn btn-accent' });
          const left = () => timer.until ? Math.max(0, timer.until - Date.now()) : timer.left;
          const draw = () => { face.textContent = span(left() + (timer.until ? 999 : 0)); go.textContent = timer.until ? T('Pause') : T('Start'); minutes.disabled = seconds.disabled = !!timer.until; };
          const set = () => { timer.left = (Number(minutes.value) * 60 + Number(seconds.value)) * 1000; draw(); };
          minutes.oninput = seconds.oninput = set;
          go.onclick = () => { if (timer.until) { timer.left = left(); timer.until = 0; } else if (timer.left > 0) { timer.until = Date.now() + timer.left; timer.rung = false; } draw(); };
          every(draw);
          return h('div', { style: 'display:flex;flex-direction:column;gap:10px' }, face,
            h('div', { class: 'tl-row', style: 'justify-content:center' }, minutes, h('span', { class: 'tl-muted' }, T('min')), seconds, h('span', { class: 'tl-muted' }, T('s')), go),
            h('div', { class: 'tl-row', style: 'justify-content:center' }, ...[1, 5, 10, 25].map(m => h('button', { class: 'btn btn-sm', onclick: () => { if (!timer.until) { minutes.value = m; seconds.value = 0; set(); } } }, `${m} ${T('min')}`))));
        };
        const [bar, panel] = tabs([[T('Clock'), () => { ticking.clear(); return clock(); }], [T('Stopwatch'), () => { ticking.clear(); return stopwatch(); }], [T('Timer'), () => { ticking.clear(); return countdown(); }]]);
        body.append(bar, panel);
        const beat = setInterval(() => {
          if (!win.root.isConnected) { clearInterval(beat); return; }
          if (timer.until && Date.now() >= timer.until && !timer.rung) { timer.rung = true; timer.until = 0; timer.left = 0; ring(); ui.notify(T('Time is up!')); }
          for (const f of ticking) f();
        }, 100);
        win.show();
      },
    },
  });
})();
