// Desk clock: the time and the date on Home, large, in a corner, behind the
// windows' reach (it can't be clicked: what's under it can). It starts with
// the desktop; switch it off in Settings → Plugins. Each browser's own.
(() => {
  const T = window.noodleos.t ?? (s => s), { h } = window.noodleos;
  window.noodleos.registerPlugin({
    name: 'Desk clock',
    icon: 'bx-time-five',
    description: T('The time and the date on Home, large, in a corner.'),
    ambient: {
      run(ui) {
        const time = h('div', { style: 'font-size:64px; font-weight:300; line-height:1; font-variant-numeric:tabular-nums' });
        const date = h('div', { style: 'font-size:16px; margin-top:6px; opacity:.85' });
        const clock = h('div', { class: 'desk-clock', style: 'position:absolute; right:32px; bottom:72px; text-align:right; pointer-events:none; color:var(--text, inherit); text-shadow:0 1px 8px var(--background1, #0003)' }, time, date);
        ui.layer().append(clock);
        const tick = () => {
          const now = new Date(), home = document.querySelector('.target-tab.current-target')?.dataset.targetType === 'home';
          clock.style.display = home ? '' : 'none';
          time.textContent = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
          date.textContent = now.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
        };
        tick();
        const ticking = setInterval(tick, 1000);
        return () => { clearInterval(ticking); clock.remove(); };
      },
    },
  });
})();
