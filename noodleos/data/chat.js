// Chat bubbles: say something to whoever is in the same workspace, the way
// people in a comic do. Built into noodleOS where there are logins.
//
// It's an ambient plugin (js/hdesktop/ambient.ts): there with the desktop,
// not in a window. Ctrl+Enter (or its button in the taskbar) opens a line to
// type in; what's said pops up as a bubble beside whoever said it, for
// everyone showing that workspace, and is gone a few seconds later. Nothing
// is kept, here or on the server.
//
// A whisper: pick who should hear before sending. The server sends it to
// them alone (js/hdesktop/channel.ts); their bubble has a dashed outline.
(() => {
  const T = window.noodleos.t;
  const MOST = 280;                       // characters in one bubble
  const h = (tag, attrs = {}, ...children) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
    }
    el.append(...children.filter(c => c != null));
    return el;
  };

  const STYLE = `
    .chat-bubble {
      position: absolute; max-width: 260px; padding: 8px 12px;
      font: 600 13px/1.35 var(--font, system-ui, sans-serif); color: #1b1b1f; background: #fff;
      border: 2.5px solid #1b1b1f; border-radius: 18px; box-shadow: 3px 3px 0 rgba(0, 0, 0, .22);
      overflow-wrap: anywhere; transform-origin: var(--tail-x, 24px) calc(100% + 10px);
      animation: chat-pop .32s cubic-bezier(.34, 1.7, .64, 1);
      transition: opacity .35s ease, transform .35s ease, bottom .25s ease;
    }
    .chat-bubble.is-leaving { opacity: 0; transform: translateY(-8px) scale(.96); }
    .chat-bubble::before, .chat-bubble::after {          /* the tail: an outline, and its filling */
      content: ''; position: absolute; left: var(--tail-x, 24px); top: 100%;
      border: 9px solid transparent; border-top-color: #1b1b1f; border-bottom: 0; margin-left: -9px;
    }
    .chat-bubble::after { border-width: 6px; margin-left: -6px; border-top-color: #fff; margin-top: -1px; }
    .chat-bubble.is-above::before, .chat-bubble.is-above::after {   /* the speaker is above: the tail points up */
      top: auto; bottom: 100%; border-top: 0; border-bottom: 9px solid #1b1b1f;
    }
    .chat-bubble.is-above::after { border-bottom: 6px solid #fff; margin-bottom: -1px; }
    .chat-bubble.is-above { transform-origin: var(--tail-x, 24px) -10px; }
    .chat-bubble-who { display: block; margin-bottom: 1px; font-size: 10px; font-weight: 700; letter-spacing: .03em; text-transform: uppercase; opacity: .55; }
    .chat-bubble.is-whisper { border-style: dashed; font-style: italic; background: #f4f1ff; }
    .chat-bubble.is-whisper::after { border-top-color: #f4f1ff; }
    .chat-bubble.is-whisper.is-above::after { border-bottom-color: #f4f1ff; }
    @keyframes chat-pop { from { opacity: 0; transform: scale(.4); } }
    .chat-line {
      position: absolute; left: 50%; bottom: 64px; transform: translateX(-50%);
      width: min(520px, calc(100vw - 32px)); padding: 10px; pointer-events: auto;
      background: var(--background1); color: var(--frontground);
      border: 1px solid var(--border); border-radius: 16px; box-shadow: var(--shadow-lg);
      animation: chat-pop .22s cubic-bezier(.34, 1.4, .64, 1); transform-origin: 50% 100%;
    }
    .chat-line input {
      width: 100%; box-sizing: border-box; padding: 8px 12px; font: inherit; color: inherit;
      background: var(--background2); border: 1px solid var(--border); border-radius: 10px; outline: none;
    }
    .chat-line input:focus { border-color: var(--primary); }
    .chat-to { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 8px; font-size: 12px; color: var(--muted); }
    .chat-person {
      display: inline-flex; align-items: center; gap: 5px; padding: 2px 9px 2px 3px; font: inherit; color: var(--frontground);
      background: var(--background3); border: 1.5px solid transparent; border-radius: 999px; cursor: pointer;
    }
    .chat-person .presence-avatar { --presence-size: 18px; }
    .chat-person[aria-pressed="true"] { border-color: var(--primary); border-style: dashed; }
    .chat-hint { margin-left: auto; opacity: .8; }
    @media (prefers-reduced-motion: reduce) { .chat-bubble, .chat-line { animation: none; transition: none; } }
  `;

  window.noodleos.registerPlugin({
    name: 'Chat bubbles',
    description: T('Say something to whoever is in the same workspace: it pops up beside you, like in a comic. Ctrl+Enter to speak; pick people to whisper.'),
    ambient: {
      run(ui) {
        const layer = ui.layer();
        layer.append(h('style', {}, STYLE));
        const chat = ui.channel('chat');
        let line = null;                   // the line being typed in, while it's open
        const showing = new Map();         // user → their bubbles on screen, newest last

        // Where someone is on screen: their picture on the window they have in
        // front, else in the taskbar. Me: the button I speak with.
        const whereIs = (user) => {
          if (user === ui.me()?.user) return button;
          const seen = sel => [...document.querySelectorAll(sel)].find(el => el.dataset.user === user && el.offsetParent);
          return seen('.noodleos-window-presence .presence-avatar') ?? seen('.noodleos-taskbar-presence .presence-avatar') ?? button;
        };

        /**
         * Put every bubble where its speaker is: the newest nearest them, older
         * ones further out, and none over another's (two people side by side
         * in the taskbar would otherwise talk over each other).
         */
        const place = () => {
          const taken = [];              // where bubbles already are: { left, right, from, to } (from/to: distance from the speaker's side of the screen)
          for (const [user, bubbles] of showing) {
            if (bubbles.length === 0) continue;
            const at = whereIs(user).getBoundingClientRect();
            const above = at.top < window.innerHeight / 2;          // they're in the upper half: bubbles hang below them
            let edge = above ? at.bottom + 12 : window.innerHeight - at.top + 12;
            for (const bubble of [...bubbles].reverse()) {
              const width = bubble.offsetWidth, height = bubble.offsetHeight;
              const left = Math.max(8, Math.min(window.innerWidth - width - 8, at.left + at.width / 2 - 28));
              for (let moved = true; moved;) {
                moved = false;
                for (const t of taken) {
                  if (t.above === above && left < t.right + 8 && left + width > t.left - 8 && edge < t.to + 8 && edge + height > t.from - 8) { edge = t.to + 14; moved = true; }
                }
              }
              taken.push({ above, left, right: left + width, from: edge, to: edge + height });
              bubble.classList.toggle('is-above', above);
              bubble.style.left = left + 'px';
              bubble.style.top = above ? edge + 'px' : '';
              bubble.style.bottom = above ? '' : edge + 'px';
              bubble.style.setProperty('--tail-x', Math.max(14, Math.min(width - 14, at.left + at.width / 2 - left)) + 'px');
              edge += height + 14;
            }
          }
        };

        const drop = (user, bubble) => {
          bubble.classList.add('is-leaving');
          setTimeout(() => {
            bubble.remove();
            showing.set(user, (showing.get(user) ?? []).filter(b => b !== bubble));
            place();
          }, 350);
        };

        chat.on((body, from, whisper) => {
          const text = typeof body?.text === 'string' ? body.text.slice(0, MOST).trim() : '';
          // Heard by those showing the workspace it was said in.
          if (!text || from.workspace !== ui.workspace()) return;
          const mine = from.user === ui.me()?.user;
          const bubble = h('div', { class: 'chat-bubble' + (whisper ? ' is-whisper' : '') },
            h('span', { class: 'chat-bubble-who' }, whisper ? (mine ? T('You, whispering') : T('{name} whispers', { name: from.name })) : (mine ? T('You') : from.name)),
            text);
          layer.append(bubble);
          const theirs = [...(showing.get(from.user) ?? []), bubble];
          showing.set(from.user, theirs);
          for (const old of theirs.slice(0, -3)) drop(from.user, old);     // three at most from one person
          place();
          setTimeout(() => drop(from.user, bubble), Math.min(14000, 4000 + text.length * 70));
        });

        const close = () => { line?.remove(); line = null; };

        const open = () => {
          if (line) { line.querySelector('input').focus(); return; }
          const to = new Set();
          // Everyone here, once each (they may have several tabs open).
          const here = [...new Map(ui.people().filter(p => p.workspace === ui.workspace() && p.user !== ui.me()?.user).map(p => [p.user, p])).values()];
          const input = h('input', { type: 'text', maxlength: MOST, placeholder: T('Say something…'), 'aria-label': T('Say something…'), autocomplete: 'off' });
          const hint = h('span', { class: 'chat-hint' });
          const said = () => { hint.textContent = to.size ? T('A whisper: only they hear it') : T('Everyone in this workspace hears it'); };
          const people = here.map(p => {
            const face = h('span', { class: 'presence-avatar' }, (p.name.trim()[0] ?? '?').toUpperCase());
            if (p.avatar) { face.classList.add('has-picture'); face.style.backgroundImage = `url("${p.avatar}")`; }
            const chip = h('button', { type: 'button', class: 'chat-person', 'aria-pressed': 'false', title: T('Whisper to {name}', { name: p.name }) }, face, p.name);
            chip.addEventListener('click', () => {
              if (to.has(p.user)) to.delete(p.user); else to.add(p.user);
              chip.setAttribute('aria-pressed', String(to.has(p.user)));
              said(); input.focus();
            });
            return chip;
          });
          said();
          line = h('div', { class: 'chat-line' }, input,
            h('div', { class: 'chat-to' }, here.length ? T('Whisper to:') : T('Nobody else is in this workspace.'), ...people, hint));
          input.addEventListener('keydown', e => {
            e.stopPropagation();
            if (e.key === 'Escape') close();
            if (e.key !== 'Enter') return;
            const text = input.value.trim();
            if (text) chat.send({ text }, to.size ? { to: [...to] } : {});
            close();
          });
          layer.append(line);
          input.focus();
        };

        const button = ui.taskbarButton({ icon: 'bx-message-rounded-dots', label: T('Say something (Ctrl+Enter)'), run: () => (line ? close() : open()) });
        ui.hotkey('Ctrl+Enter', open);
        const away = e => { if (line && !line.contains(e.target) && !button.contains(e.target)) close(); };
        document.addEventListener('mousedown', away);
        window.addEventListener('resize', place);
        return () => { document.removeEventListener('mousedown', away); window.removeEventListener('resize', place); };
      },
    },
  });
})();
