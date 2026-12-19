// What the desktop tools that come with noodleOS share (the files beside
// this one): a way to make elements, their common look, copying to the
// clipboard. It's there for other plugins too, as `window.noodleos.toolkit`.
(() => {
  const T = window.noodleos.t ?? (s => s);
  /** An element: h('button', { class: 'btn', onclick: f }, 'Go'). Attributes that are false or null are left out. */
  const h = (tag, attrs = {}, ...children) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'style') el.style.cssText = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
    }
    el.append(...children.flat().filter(c => c != null && c !== false));
    return el;
  };
  document.head.append(h('style', {}, `
    .tl { box-sizing: border-box; height: 100%; display: flex; flex-direction: column; gap: 10px; padding: 12px; font-size: 13px; color: var(--frontground); overflow: auto; }
    .tl-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .tl-grow { flex: 1; min-width: 0; min-height: 0; }
    .tl-muted { color: var(--muted); }
    .tl-big { font-size: 28px; font-weight: 600; font-variant-numeric: tabular-nums; letter-spacing: -0.01em; }
    .tl-mono { font-family: ui-monospace, Menlo, Consolas, monospace; }
    .tl textarea, .tl input[type=text], .tl input[type=number], .tl select { font: inherit; color: inherit; background: var(--background2); border: 1px solid var(--border); border-radius: 8px; padding: 6px 9px; box-sizing: border-box; }
    .tl textarea { width: 100%; resize: none; font-family: ui-monospace, Menlo, Consolas, monospace; font-size: 12px; }
    .tl textarea:focus, .tl input:focus, .tl select:focus { outline: none; border-color: var(--primary); }
    .tl-card { padding: 10px 12px; border-radius: 10px; background: var(--background2); border: 1px solid var(--border); }
    .tl-tabs { display: flex; gap: 2px; padding: 3px; border-radius: 10px; background: var(--background3); }
    .tl-tabs button { flex: 1; padding: 5px 10px; border: 0; border-radius: 8px; background: none; color: var(--muted); font: inherit; cursor: pointer; }
    .tl-tabs button[aria-selected=true] { background: var(--background1); color: var(--frontground); font-weight: 600; box-shadow: var(--shadow-sm); }
  `));
  /** Put text on the clipboard, and say so on the button that did. */
  const copy = async (text, button) => {
    try { await navigator.clipboard.writeText(text); } catch { return; }
    if (!button) return;
    const was = button.innerHTML;
    button.innerHTML = '<i class="bx bx-check"></i>';
    setTimeout(() => { button.innerHTML = was; }, 900);
  };
  const copyButton = (get) => { const b = h('button', { class: 'btn btn-icon btn-sm', title: T('Copy'), 'aria-label': T('Copy') }, h('i', { class: 'bx bx-copy' })); b.addEventListener('click', () => copy(get(), b)); return b; };
  /** Tabs over panels: [[label, () => element], …]. The first is shown. */
  const tabs = (list) => {
    const bar = h('div', { class: 'tl-tabs', role: 'tablist' }), panel = h('div', { class: 'tl-grow', style: 'display:flex;flex-direction:column;gap:10px' });
    list.forEach(([label, make], n) => bar.append(h('button', { role: 'tab', 'aria-selected': String(n === 0), onclick: e => {
      for (const b of bar.children) b.setAttribute('aria-selected', String(b === e.currentTarget));
      panel.replaceChildren(make());
    } }, label)));
    panel.append(list[0][1]());
    return [bar, panel];
  };
  /** A tool's window, with the tools' look. */
  const open = (ui, title, width, height) => {
    const win = ui.window({ title, width, height });
    win.body.style.padding = '0';
    const body = h('div', { class: 'tl' });
    win.body.append(body);
    return { win, body };
  };
  window.noodleos.toolkit = { T, h, copy, copyButton, tabs, open };
})();
