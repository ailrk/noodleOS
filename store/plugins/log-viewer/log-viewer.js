// Log viewer: a log file that keeps growing, followed. New lines appear as
// they're written (the file is asked for its end every two seconds), errors
// and warnings are coloured, and the box narrows it to the lines with what
// you type (or matching /a pattern/). Opens .log files; "Follow as a log" in
// any text file's menu. The last 5000 lines are kept.
(() => {
  const { T, h, open } = window.noodleos.toolkit;
  const F = window.noodleos.files;
  const MOST = 5000;
  /** How grave a line says it is: 'error', 'warn', 'debug', or '' (anything else). */
  const levelOf = line => /\b(ERROR|ERR|FATAL|CRIT(ICAL)?|PANIC|EMERG|ALERT)\b|\bException\b|^Traceback/i.test(line) ? 'error' : /\bWARN(ING)?\b/i.test(line) ? 'warn' : /\b(DEBUG|TRACE)\b/i.test(line) ? 'debug' : '';
  /** What narrows to the lines wanted: "/…/" is a pattern, anything else is looked for as it is, whatever the letters' case. */
  const wanted = text => { const m = /^\/(.+)\/([a-z]*)$/.exec(text); try { if (m) { const re = new RegExp(m[1], m[2].replace('g', '')); return line => re.test(line); } } catch { /* not a pattern: as words */ } const low = text.toLowerCase(); return line => line.toLowerCase().includes(low); };
  window.noodleosLog = { levelOf, wanted };
  const COLOUR = { error: 'color:#d93025', warn: 'color:#c77700', debug: 'opacity:.55' };

  function follow(file, ui) {
    const { win, body } = open(ui, file.fileName, 780, 520);
    const narrow = h('input', { type: 'search', class: 'tl-grow', placeholder: T('Narrow: words, or /a pattern/'), 'aria-label': T('Narrow') });
    const following = h('input', { type: 'checkbox', checked: true }), only = h('select', { 'aria-label': T('Which lines') }, h('option', { value: '' }, T('Every line')), h('option', { value: 'warn' }, T('Warnings and errors')), h('option', { value: 'error' }, T('Errors')));
    const list = h('div', { class: 'tl-grow tl-card tl-mono log-lines', style: 'overflow:auto; padding:4px 0; font-size:12px; white-space:pre; min-height:0' }), says = h('span', { class: 'tl-muted log-says' });
    let lines = [], have = 0, rest = '', stopped = false;
    function show() {
      const fits = wanted(narrow.value), level = only.value;
      const seen = lines.filter(l => (!narrow.value || fits(l)) && (!level || levelOf(l) === 'error' || (level === 'warn' && levelOf(l) === 'warn')));
      list.replaceChildren(...seen.slice(-MOST).map(l => h('div', { 'data-level': levelOf(l), style: `padding:0 10px; ${COLOUR[levelOf(l)] ?? ''}` }, l || ' ')));
      says.textContent = T('{n} of {all} lines', { n: seen.length, all: lines.length }); says.dataset.lines = String(seen.length);
      if (following.checked) list.scrollTop = list.scrollHeight;
    }
    async function more() {
      if (stopped) return;
      try {
        // Only what's past what was read, where the storage gives a part of a file; else all of it again.
        const res = await fetch(F.url(file.targetId, file.filePath), { headers: have ? { Range: `bytes=${have}-` } : {}, cache: 'no-store' });
        if (res.status === 416) { /* nothing new */ }
        else if (res.ok) {
          const bytes = new Uint8Array(await res.arrayBuffer()), part = res.status === 206;
          // (Shorter than it was: the log was started over.)
          if (!part && bytes.length < have) { lines = []; rest = ''; have = 0; }
          const fresh = part ? bytes : bytes.subarray(have);
          if (fresh.length) {
            have += fresh.length;
            const text = rest + new TextDecoder().decode(fresh), cut = text.split(/\r?\n/);
            rest = cut.pop();
            lines = [...lines, ...cut].slice(-MOST);
            show();
          }
        }
      } catch { /* away for a moment: asked again */ }
      setTimeout(more, 2000);
    }
    const before = win.onClose; win.onClose = () => { stopped = true; before?.(); };
    narrow.addEventListener('input', show); only.onchange = show;
    body.append(h('div', { class: 'tl-row', style: 'flex-wrap:nowrap' }, narrow, only, h('label', { class: 'tl-row', style: 'gap:4px; flex:none' }, following, T('Follow'))), list, says);
    win.show();
    more();
  }
  window.noodleos.registerPlugin({
    name: 'Log viewer',
    icon: 'bx-list-ul',
    description: T('Follows a log file as it grows: new lines as they come, errors and warnings coloured, narrowed to what you type.'),
    viewer: [{ mime: 'text/x-log', ext: ['log'], script: follow }],
    contextMenu: [{ mime: 'text', label: T('Follow as a log'), script: follow }],
  });
})();
