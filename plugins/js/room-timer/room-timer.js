// Room timer: one countdown everyone in the room sees. Whoever starts, pauses
// or resets it does so for all. What's shared is when it ends, not a ticking
// number: each device counts down to that by its own clock, so they agree as
// far as their clocks do (with network time, to the second).
(() => {
  const { T, h, open } = window.noodleos.toolkit;
  const face = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
  window.noodleos.registerPlugin({
    name: 'Room timer',
    icon: 'bx-timer',
    description: T('A countdown the whole room sees: start, pause and reset it for everyone.'),
    desktop: { group: 'Tools' },
    node: {
      output: { produces: 'signal' },
      run(_inputs, output, ui) {
        const { win, body } = open(ui, T('Room timer'), 300, 260);
        // { length, ends } while it runs (ends: when, by the clock), { length, left } while it doesn't.
        const timer = win.state('timer', { length: 25 * 60000, left: 25 * 60000 });
        const clock = h('div', { class: 'tl-big timer-face', style: 'font-size:54px;text-align:center' });
        const minutes = h('input', { type: 'number', min: 1, max: 600, style: 'width:70px', 'aria-label': T('Minutes') });
        const toggle = h('button', { class: 'btn btn-accent tl-grow' });
        let rung = 0;
        const left = () => { const t = timer.get(); return t.ends ? t.ends - Date.now() : t.left; };
        const show = () => {
          const t = timer.get(), ms = left();
          clock.textContent = face(ms);
          clock.style.color = t.ends && ms <= 0 ? 'var(--danger)' : '';
          toggle.textContent = t.ends && ms > 0 ? T('Pause') : T('Start');
          if (document.activeElement !== minutes) minutes.value = Math.round(t.length / 60000);
          // Over: said once on each device, and passed on to whatever is cabled to it.
          if (t.ends && ms <= 0 && rung !== t.ends) {
            rung = t.ends;
            ui.notify(T("Time's up."));
            output.emit({ kind: 'signal', value: { ended: t.ends } });
            try { const a = new AudioContext(), o = a.createOscillator(), g = a.createGain(); o.connect(g); g.connect(a.destination); o.frequency.value = 880; g.gain.setValueAtTime(0.2, a.currentTime); g.gain.exponentialRampToValueAtTime(0.001, a.currentTime + 0.8); o.start(); o.stop(a.currentTime + 0.8); } catch { /* no sound here */ }
          }
        };
        toggle.onclick = () => {
          const t = timer.get(), ms = left();
          if (t.ends && ms > 0) timer.set({ length: t.length, left: ms });
          else timer.set({ length: t.length, ends: Date.now() + (ms > 0 ? ms : t.length) });
          show();
        };
        const reset = length => { timer.set({ length, left: length }); show(); };
        minutes.onchange = () => reset(Math.max(1, Math.min(600, Number(minutes.value) || 1)) * 60000);
        const tick = setInterval(() => { if (!win.root?.isConnected && !clock.isConnected) { clearInterval(tick); return; } show(); }, 250);
        timer.subscribe(show);
        body.append(clock, h('div', { class: 'tl-row' }, toggle, h('button', { class: 'btn', onclick: () => reset(timer.get().length) }, T('Reset'))),
          h('div', { class: 'tl-row' }, ...[5, 10, 25].map(m => h('button', { class: 'btn btn-sm', 'data-minutes': m, onclick: () => reset(m * 60000) }, T('{m} min', { m }))), h('span', { class: 'tl-grow' }), minutes));
        show();
        win.show();
      },
    },
  });
})();
