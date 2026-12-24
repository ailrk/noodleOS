// Calendar: the month, today marked. Pick a day to see how far off it is and
// which week of the year it's in, and to write a note on it. The notes are
// the window's: the same on your devices, and a room's calendar is everyone's.
(() => {
  const { T, h, open } = window.noodleos.toolkit;
  const DAY = 86400000;
  /** The week of the year a day is in (ISO: weeks start on Monday, the first has the year's first Thursday). */
  const weekOf = (date) => {
    const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
    d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
    return Math.ceil(((d - Date.UTC(d.getUTCFullYear(), 0, 1)) / DAY + 1) / 7);
  };
  window.noodleos.registerPlugin({
    name: 'Calendar',
    icon: 'bx-calendar',
    description: T('The month at a glance, with today marked. Pick a day to see how far away it is, and to write a note on it.'),
    desktop: { group: 'Tools' },
    node: {
      run(_inputs, _output, ui) {
        const { win, body } = open(ui, T('Calendar'), 300, 440);
        const notes = win.state('notes', {});      // a day ("2026-12-24") → what's written on it
        const keyOf = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        const note = h('textarea', { placeholder: T('A note on this day'), 'aria-label': T('A note on this day'), style: 'height:64px' });
        note.oninput = () => { const all = { ...notes.get() }; if (note.value.trim()) all[keyOf(picked)] = note.value; else delete all[keyOf(picked)]; notes.set(all); draw(); };
        const today = new Date(); today.setHours(0, 0, 0, 0);
        let shown = new Date(today.getFullYear(), today.getMonth(), 1), picked = today;
        const title = h('strong', { class: 'tl-grow', style: 'font-size:15px' }), grid = h('div', { style: 'display:grid;grid-template-columns:repeat(7,1fr);gap:2px;text-align:center' }), about = h('div', { class: 'tl-card' });
        const draw = () => {
          title.textContent = shown.toLocaleDateString([], { month: 'long', year: 'numeric' });
          const first = (shown.getDay() + 6) % 7, days = new Date(shown.getFullYear(), shown.getMonth() + 1, 0).getDate();
          const names = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 1 + i).toLocaleDateString([], { weekday: 'short' }));   // 1 January 2024 was a Monday
          grid.replaceChildren(...names.map(n => h('span', { class: 'tl-muted', style: 'font-size:11px;padding:4px 0' }, n)),
            ...Array.from({ length: first }, () => h('span')),
            ...Array.from({ length: days }, (_, i) => {
              const day = new Date(shown.getFullYear(), shown.getMonth(), i + 1), isToday = +day === +today, isPicked = +day === +picked;
              return h('button', { style: `padding:6px 0;border:0;border-radius:8px;cursor:pointer;font:inherit;color:${isToday ? 'var(--on-primary)' : 'inherit'};background:${isToday ? 'var(--primary)' : isPicked ? 'var(--background3)' : 'none'};${isPicked && !isToday ? 'box-shadow:inset 0 0 0 1.5px var(--primary);' : ''}`,
                'data-day': keyOf(day), 'data-noted': String(!!notes.get()[keyOf(day)]),
                onclick: () => { picked = day; draw(); } }, String(i + 1), notes.get()[keyOf(day)] ? h('span', { style: 'display:block;width:4px;height:4px;margin:1px auto -5px;border-radius:50%;background:currentColor;opacity:.7' }) : '');
            }));
          if (document.activeElement !== note) note.value = notes.get()[keyOf(picked)] ?? '';
          const away = Math.round((picked - today) / DAY);
          about.replaceChildren(h('div', { style: 'font-weight:600' }, picked.toLocaleDateString([], { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })),
            h('div', { class: 'tl-muted' }, (away === 0 ? T('Today') : away > 0 ? T('In {n} days', { n: away }) : T('{n} days ago', { n: -away })) + ' · ' + T('Week {n}', { n: weekOf(picked) })));
        };
        const move = by => { shown = new Date(shown.getFullYear(), shown.getMonth() + by, 1); draw(); };
        body.append(
          h('div', { class: 'tl-row' }, title,
            h('button', { class: 'btn btn-icon btn-sm', 'aria-label': T('Previous month'), onclick: () => move(-1) }, h('i', { class: 'bx bx-chevron-left' })),
            h('button', { class: 'btn btn-sm', onclick: () => { shown = new Date(today.getFullYear(), today.getMonth(), 1); picked = today; draw(); } }, T('Today')),
            h('button', { class: 'btn btn-icon btn-sm', 'aria-label': T('Next month'), onclick: () => move(1) }, h('i', { class: 'bx bx-chevron-right' }))),
          grid, h('div', { class: 'tl-grow' }), about, note);
        notes.subscribe(draw);
        draw();
        win.show();
      },
    },
  });
})();
