// Calendar: the month, today marked. Pick a day to see how far off it is and
// which week of the year it's in, and to write a note on it. The notes are
// the window's: the same on your devices, and a room's calendar is everyone's.
//
// It shows calendar files too (.ics, what other calendars export): open one,
// or cable it in, and its events are on their days. Read from the file each
// time, never written to. Of an event: its day and time, what and where, and
// that it repeats every so many days, weeks, months or years (on given
// weekdays, until a date or so many times). Other ways of repeating ("the
// second Tuesday") are shown on their first day only, and a time said to be
// in a named zone is taken as this device's.
(() => {
  const { T, h, open } = window.noodleos.toolkit;
  const DAY = 86400000;
  /** The week of the year a day is in (ISO: weeks start on Monday, the first has the year's first Thursday). */
  const weekOf = (date) => {
    const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
    d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
    return Math.ceil(((d - Date.UTC(d.getUTCFullYear(), 0, 1)) / DAY + 1) / 7);
  };
  const dayOf = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const said = v => v.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');
  /** "20261224", "20261224T160000" or "…Z" as when that is, and whether it's a whole day. */
  const whenOf = v => {
    const m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(Z)?)?/.exec(v);
    if (!m) return null;
    const [y, mo, d, hh, mm] = m.slice(1, 6).map(Number);
    if (m[4] === undefined) return { start: new Date(y, mo - 1, d), allDay: true };
    return { start: m[7] ? new Date(Date.UTC(y, mo - 1, d, hh, mm)) : new Date(y, mo - 1, d, hh, mm), allDay: false };
  };
  /** A calendar file's events: { title, where, start, allDay, every: { freq, interval, count, until, days } }. */
  function parseIcs(text) {
    const events = [];
    let event = null, inside = 0;       // (`inside`: in an alarm or the like within the event, whose lines aren't the event's)
    for (const line of text.replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n')) {
      if (line === 'BEGIN:VEVENT') { event = {}; inside = 0; continue; }
      if (!event) continue;
      if (line.startsWith('BEGIN:')) { inside++; continue; }
      if (line.startsWith('END:') && inside) { inside--; continue; }
      if (line === 'END:VEVENT') { if (event.start) events.push(event); event = null; continue; }
      const m = inside ? null : /^([A-Z-]+)(?:;[^:]*)?:(.*)$/.exec(line);
      if (!m) continue;
      if (m[1] === 'SUMMARY') event.title = said(m[2]);
      else if (m[1] === 'LOCATION') event.where = said(m[2]);
      else if (m[1] === 'DTSTART') Object.assign(event, whenOf(m[2]));
      else if (m[1] === 'RRULE') {
        const rule = Object.fromEntries(m[2].split(';').map(part => part.split('=')));
        event.every = { freq: rule.FREQ, interval: Number(rule.INTERVAL) || 1, count: Number(rule.COUNT) || null, until: rule.UNTIL ? dayOf(whenOf(rule.UNTIL).start) : null,
          days: rule.BYDAY ? rule.BYDAY.split(',') : null, known: !Object.keys(rule).some(k => !['FREQ', 'INTERVAL', 'COUNT', 'UNTIL', 'BYDAY', 'WKST'].includes(k)) && !/\d/.test(rule.BYDAY ?? '') };
      }
    }
    return events;
  }
  const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
  /** Whether an event is on a day (the day at midnight, here). */
  function happensOn(event, day) {
    const first = dayOf(event.start), every = event.every, n = Math.round((day - first) / DAY);
    if (n < 0) return false;
    if (!every || !every.known) return n === 0;
    const falls = (d, k) => {
      const months = (d.getFullYear() - first.getFullYear()) * 12 + d.getMonth() - first.getMonth();
      switch (every.freq) {
        case 'DAILY':   return k % every.interval === 0;
        case 'WEEKLY':  return every.days
          ? every.days.includes(WEEKDAYS[d.getDay()]) && Math.floor((k + (first.getDay() + 6) % 7) / 7) % every.interval === 0
          : k % (7 * every.interval) === 0;
        case 'MONTHLY': return !every.days && d.getDate() === first.getDate() && months % every.interval === 0;
        case 'YEARLY':  return !every.days && d.getDate() === first.getDate() && d.getMonth() === first.getMonth() && (months / 12) % every.interval === 0;
        default:        return k === 0;
      }
    };
    if (every.until && day > every.until) return false;
    if (every.count) {
      // (So many times: the day of the last is found once, by going through them.)
      if (!event.last) { let left = every.count, d = new Date(first), k = 0; for (; left && k < 40000; k++, d = new Date(first.getFullYear(), first.getMonth(), first.getDate() + k)) if (falls(d, k)) { left--; event.last = d; } }
      if (day > event.last) return false;
    }
    return falls(day, n);
  }
  window.noodleosCalendar = { parseIcs, happensOn };
  let asked = null;       // (a calendar file opened from the list: for the window about to open)
  const fromFile = (file, ui) => { asked = { target: file.targetId, path: file.filePath, name: file.fileName }; ui.spawn('Calendar'); };
  window.noodleos.registerPlugin({
    name: 'Calendar',
    icon: 'bx-calendar',
    description: T('The month at a glance, with today marked. Pick a day to see how far away it is, and to write a note on it. Shows the events of calendar files (.ics) too.'),
    viewer: [{ mime: 'text/calendar', ext: ['ics', 'ical'], script: fromFile }],
    desktop: { group: 'Tools' },
    node: {
      inputs: [{ name: 'calendar', accepts: ['file'] }],
      run(inputs, _output, ui) {
        const { win, body } = open(ui, T('Calendar'), 300, 480);
        const notes = win.state('notes', {});      // a day ("2026-12-24") → what's written on it
        const files = win.state('files', []);      // the calendar files shown: { target, path, name }
        let events = [], read = '';
        const F = window.noodleos.files;
        async function load() {
          const wanted = files.get(), key = JSON.stringify(wanted);
          if (key === read) return;
          read = key;
          const all = await Promise.all(wanted.map(f => F.read(f.target, f.path).then(bytes => parseIcs(new TextDecoder().decode(bytes)), () => { ui.notify(T('"{name}" couldn\'t be read.', { name: f.name }), 'error'); return []; })));
          events = all.flat().sort((a, b) => (a.allDay ? 0 : a.start.getHours() * 60 + a.start.getMinutes()) - (b.allDay ? 0 : b.start.getHours() * 60 + b.start.getMinutes()));
          draw();
        }
        const show = file => {
          if (!files.get().some(f => f.target === file.target && f.path === file.path)) files.set([...files.get(), file]);
          load().then(() => { const next = events.map(e => e.start).filter(d => d >= today).sort((a, b) => a - b)[0] ?? events[0]?.start; if (next) { picked = dayOf(next); shown = new Date(next.getFullYear(), next.getMonth(), 1); draw(); } });
        };
        const shownFiles = h('div', { class: 'tl-row', style: 'gap:4px; flex-wrap:wrap' });
        const keyOf = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        const note = h('textarea', { placeholder: T('A note on this day'), 'aria-label': T('A note on this day'), style: 'height:64px' });
        note.oninput = () => { const all = { ...notes.get() }; if (note.value.trim()) all[keyOf(picked)] = note.value; else delete all[keyOf(picked)]; notes.set(all); draw(); };
        const today = new Date(); today.setHours(0, 0, 0, 0);
        let shown = new Date(today.getFullYear(), today.getMonth(), 1), picked = today;
        const title = h('strong', { class: 'tl-grow', style: 'font-size:15px' }), grid = h('div', { style: 'display:grid;grid-template-columns:repeat(7,1fr);gap:2px;text-align:center' }), about = h('div', { class: 'tl-card', style: 'max-height:110px; overflow:auto' });
        const draw = () => {
          title.textContent = shown.toLocaleDateString([], { month: 'long', year: 'numeric' });
          const first = (shown.getDay() + 6) % 7, days = new Date(shown.getFullYear(), shown.getMonth() + 1, 0).getDate();
          const names = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 1 + i).toLocaleDateString([], { weekday: 'short' }));   // 1 January 2024 was a Monday
          grid.replaceChildren(...names.map(n => h('span', { class: 'tl-muted', style: 'font-size:11px;padding:4px 0' }, n)),
            ...Array.from({ length: first }, () => h('span')),
            ...Array.from({ length: days }, (_, i) => {
              const day = new Date(shown.getFullYear(), shown.getMonth(), i + 1), isToday = +day === +today, isPicked = +day === +picked;
              const marked = !!notes.get()[keyOf(day)] || events.some(e => happensOn(e, day));
              return h('button', { style: `padding:6px 0;border:0;border-radius:8px;cursor:pointer;font:inherit;color:${isToday ? 'var(--on-primary)' : 'inherit'};background:${isToday ? 'var(--primary)' : isPicked ? 'var(--background3)' : 'none'};${isPicked && !isToday ? 'box-shadow:inset 0 0 0 1.5px var(--primary);' : ''}`,
                'data-day': keyOf(day), 'data-noted': String(!!notes.get()[keyOf(day)]), 'data-events': String(events.filter(e => happensOn(e, day)).length),
                onclick: () => { picked = day; draw(); } }, String(i + 1), marked ? h('span', { style: 'display:block;width:4px;height:4px;margin:1px auto -5px;border-radius:50%;background:currentColor;opacity:.7' }) : '');
            }));
          if (document.activeElement !== note) note.value = notes.get()[keyOf(picked)] ?? '';
          const away = Math.round((picked - today) / DAY);
          about.replaceChildren(h('div', { style: 'font-weight:600' }, picked.toLocaleDateString([], { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })),
            h('div', { class: 'tl-muted' }, (away === 0 ? T('Today') : away > 0 ? T('In {n} days', { n: away }) : T('{n} days ago', { n: -away })) + ' · ' + T('Week {n}', { n: weekOf(picked) })),
            ...events.filter(e => happensOn(e, picked)).map(e => h('div', { 'data-event': e.title ?? '', style: 'margin-top:4px' },
              h('b', {}, e.allDay ? '' : e.start.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + '  '), e.title ?? T('(no title)'), e.where ? h('span', { class: 'tl-muted' }, ' · ' + e.where) : '')));
          shownFiles.replaceChildren(...files.get().map(f => h('button', { class: 'btn btn-sm', title: T('Stop showing this calendar'), onclick: () => files.set(files.get().filter(x => x !== f)) }, h('i', { class: 'bx bx-calendar-event' }), ' ', f.name, ' ×')));
        };
        const move = by => { shown = new Date(shown.getFullYear(), shown.getMonth() + by, 1); draw(); };
        body.append(
          h('div', { class: 'tl-row' }, title,
            h('button', { class: 'btn btn-icon btn-sm', 'aria-label': T('Previous month'), onclick: () => move(-1) }, h('i', { class: 'bx bx-chevron-left' })),
            h('button', { class: 'btn btn-sm', onclick: () => { shown = new Date(today.getFullYear(), today.getMonth(), 1); picked = today; draw(); } }, T('Today')),
            h('button', { class: 'btn btn-icon btn-sm', 'aria-label': T('Next month'), onclick: () => move(1) }, h('i', { class: 'bx bx-chevron-right' }))),
          grid, h('div', { class: 'tl-grow' }), shownFiles, about, note);
        notes.subscribe(draw); files.subscribe(load);
        inputs.on('calendar', async data => { if (data.value.target && /\.(ics|ical)$/i.test(data.value.name)) show({ target: data.value.target, path: data.value.path, name: data.value.name }); return null; });
        draw();
        win.show();
        if (asked) { show(asked); asked = null; } else load();
      },
    },
  });
})();
