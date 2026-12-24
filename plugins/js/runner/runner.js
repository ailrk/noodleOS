// Runner: an endless runner for several players, each on their own device.
//
//   Runner Controller ──┐
//   Runner Controller ──┼──▶ Runner Game ──▶ Inspector (results, optional)
//   Runner Controller ──┘
//
// Every controller cabled into the game adds a runner. Jump over crates, duck
// under drones; the speed keeps rising. Last one running wins.
//
// Playing from several devices: open the same workspace on each. Every device
// shows every window, so each player clicks "their" controller (it says
// "playing here") and plays with Space / ↑ / W and ↓ / S, or the buttons.
//
// How it stays in step without waiting on the network (sync is ~300ms plus a
// round trip, far too slow to send every jump to one host):
//
//   - Every device runs the game itself. Only what must agree is synced.
//   - The round (game state 'round'): seed + start time. The course comes
//     from the seed, so every device has the same crates at the same times.
//   - Inputs (controller state 'input'): the last action with its time. A
//     jump is computed from its start time, so one that arrives late still
//     shows at the right height.
//   - Deaths (game state 'out:<player>', one key per player so they never
//     clash): decided by the device the player plays on, which sees its own
//     inputs with no lag. A player with no recent input is decided by the
//     device that started the round (an idle runner hits the next crate).
//
// Clocks: times are wall clock (Date.now), so devices should have roughly
// synced clocks (NTP). A device whose tab is in the background pauses its
// game, and its players' deaths wait until it's back.

(() => {
  const h = (tag, attrs = {}, ...children) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'style') el.style.cssText = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v);
    }
    for (const c of children) el.append(c);
    return el;
  };
  const shared = (win, key, initial) => {
    if (typeof win.state === 'function') return win.state(key, initial);
    let value = initial;
    return { get: () => value, set: v => { value = v; }, subscribe: () => () => {} };
  };
  const onClose = (win, f) => { const prev = win.onClose; win.onClose = () => { f(); prev?.(); }; };
  const randomId = () => Math.random().toString(36).slice(2, 10);

  /** This page: who decides which players' deaths (see the header). */
  const TAB = randomId();

  const COLORS = ['#e8871e', '#3b82f6', '#22a06b', '#d6409f', '#a855f7', '#c9a00c', '#0ea5a5', '#e5484d'];
  const colorOf = (id) => COLORS[[...id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % COLORS.length];

  // -------------------------------------------------------------------------
  // Controller
  //
  // Messages (json): { type: 'runner', id, name, color, owner, action, at }
  //   action = 'hello' (heartbeat) | 'jump' | 'duck' | 'stand'
  //   owner  = the page the player plays on; at = when (Date.now)
  // -------------------------------------------------------------------------
  window.noodleos.registerPlugin({
    name: 'Runner Controller',
    desktop: { group: 'Games' },
    node: {
      output: { produces: 'json' },
      run(_inputs, output, ui) {
        const win = ui.window({ title: 'Runner Controller', width: 250, height: 215 });
        win.body.style.cssText += 'display:flex;flex-direction:column;gap:8px;padding:10px;height:100%;box-sizing:border-box;font-size:12px;';
        const id = win.id;
        const color = colorOf(id);
        const name  = shared(win, 'name', 'Player ' + id.slice(-3));
        const owner = shared(win, 'owner', '');
        const input = shared(win, 'input', null);   // { seq, action, at }
        let lastSeq = input.get()?.seq ?? 0;         // don't replay what happened before we opened

        const send = (action, at, own) =>
          output.emit({ kind: 'json', value: { type: 'runner', id, name: name.get(), color, owner: own, action, at } });

        /** An input on this device: send it here now, and to the other devices through the state. */
        const act = (action) => {
          const at = Date.now();
          if (owner.get() !== TAB) { owner.set(TAB); showOwner(); }
          lastSeq = Math.max(lastSeq, input.get()?.seq ?? 0) + 1;
          input.set({ seq: lastSeq, action, at });
          send(action, at, TAB);
        };
        /** An input on another device: pass it to this device's graph. */
        input.subscribe(v => {
          if (!v || v.seq <= lastSeq) return;
          lastSeq = v.seq;
          send(v.action, v.at, owner.get());
        });

        const nameEl = h('input', { style: `font:inherit;color:inherit;background:transparent;border:1px solid ${color};border-radius:4px;padding:3px 6px;` });
        nameEl.value = name.get();
        nameEl.addEventListener('input', () => name.set(nameEl.value));
        name.subscribe(v => { if (v !== nameEl.value) nameEl.value = v; });

        const big = 'flex:1;font-size:14px;font-weight:600;padding:10px 0;user-select:none;';
        const jumpBtn = h('button', { class: 'btn btn-accent', style: big }, '⤒ Jump');
        const duckBtn = h('button', { class: 'btn', style: big }, '⤓ Duck');
        jumpBtn.addEventListener('pointerdown', e => { e.preventDefault(); act('jump'); });
        duckBtn.addEventListener('pointerdown', e => { e.preventDefault(); duckBtn.setPointerCapture(e.pointerId); act('duck'); });
        duckBtn.addEventListener('pointerup', () => act('stand'));
        duckBtn.addEventListener('pointercancel', () => act('stand'));

        const ownerEl = h('div', { style: 'font-weight:600' });
        const hint = h('div', { style: 'opacity:.6' }, 'Click here, then Space / ↑ to jump, ↓ to duck');
        const showOwner = () => {
          const o = owner.get();
          ownerEl.textContent = o === TAB ? '● playing here' : o ? '○ played on another device' : '○ nobody yet: press a key to play here';
          ownerEl.style.color = o === TAB ? color : '';
        };
        owner.subscribe(showOwner);
        showOwner();

        win.body.append(
          h('div', { style: 'display:flex;gap:6px;align-items:center' },
            h('span', { style: `width:12px;height:12px;border-radius:3px;background:${color};flex:none` }), nameEl),
          h('div', { style: 'display:flex;gap:6px' }, jumpBtn, duckBtn),
          ownerEl, hint);

        // Keys while this window has focus (not while typing the name).
        const JUMP = ['Space', 'ArrowUp', 'KeyW'], DUCK = ['ArrowDown', 'KeyS'];
        let ducking = false;
        win.root.addEventListener('keydown', e => {
          if (e.target instanceof HTMLInputElement) return;
          if (JUMP.includes(e.code)) { e.preventDefault(); if (!e.repeat) act('jump'); }
          else if (DUCK.includes(e.code)) { e.preventDefault(); if (!ducking) { ducking = true; act('duck'); } }
        });
        win.root.addEventListener('keyup', e => {
          if (DUCK.includes(e.code) && ducking) { ducking = false; act('stand'); }
        });
        win.root.addEventListener('focusin', () => { hint.style.opacity = '1'; });
        win.root.addEventListener('focusout', () => { hint.style.opacity = '.6'; });

        // Every device's copy says hello to its own graph: that's how the game knows who's cabled in.
        const beat = setInterval(() => send('hello', Date.now(), owner.get()), 1000);
        onClose(win, () => clearInterval(beat));
        win.show();
        send('hello', Date.now(), owner.get());
      },
    },
  });

  // -------------------------------------------------------------------------
  // Game: a pure function of the round, the inputs and the deaths.
  // -------------------------------------------------------------------------
  const GRAVITY = 2000, JUMP_V = 640;
  const AIR = 2 * JUMP_V / GRAVITY;                        // s in the air per jump
  const STAND = { w: 18, h: 28 }, DUCK = { w: 26, h: 14 };
  const START_SPEED = 260, MAX_SPEED = 720, ACCEL = 10;   // px/s, px/s²
  const T_MAX = (MAX_SPEED - START_SPEED) / ACCEL;         // s until top speed
  const COUNTDOWN = 3000;                                  // ms
  const TIMEOUT = 3500;                                    // ms without a heartbeat: unplugged
  const HANDOVER = 5;                                      // s without input: the host decides
  const X0 = 40, LANE = 30;                                // first runner's x, gap between runners

  const speedAt = (t) => Math.min(MAX_SPEED, START_SPEED + ACCEL * t);
  const distAt = (t) => t <= T_MAX
    ? START_SPEED * t + ACCEL * t * t / 2
    : START_SPEED * T_MAX + ACCEL * T_MAX * T_MAX / 2 + MAX_SPEED * (t - T_MAX);
  const timeAtDist = (d) => {
    const dMax = distAt(T_MAX);
    return d <= dMax ? (-START_SPEED + Math.sqrt(START_SPEED ** 2 + 2 * ACCEL * d)) / ACCEL : T_MAX + (d - dMax) / MAX_SPEED;
  };
  /** Height at game time t after a jump at jumpAt. */
  const heightAt = (t, jumpAt) => {
    const dt = t - jumpAt;
    return dt <= 0 || dt >= AIR ? 0 : JUMP_V * dt - GRAVITY * dt * dt / 2;
  };

  function mulberry32(seed) {
    return () => {
      seed |= 0; seed = seed + 0x6D2B79F5 | 0;
      let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  /** The course of a round: obstacles at distances, the same on every device for a seed. */
  function makeCourse(seed) {
    const rng = mulberry32(seed);
    const list = [];
    let d = 700;
    return (upTo) => {
      while (d < upTo) {
        const t = timeAtDist(d);
        const [r1, r2, r3, r4] = [rng(), rng(), rng(), rng()];   // always four draws: same sequence everywhere
        if (t > 6 && r1 < 0.35) list.push({ kind: 'drone', d, y: DUCK.h + 6, w: 26, h: 14 });
        else list.push({ kind: 'crate', d, y: 0, w: t > 12 && r2 < 0.3 ? 36 : 20, h: 20 + r3 * 14 });
        d += Math.max(0.8 * speedAt(t), START_SPEED * (0.9 + 0.9 * r4));   // gaps stay jumpable
      }
      return list;
    };
  }

  window.noodleos.registerPlugin({
    name: 'Runner Game',
    desktop: { group: 'Games' },
    node: {
      inputs: [{ name: 'players', accepts: ['json'] }],
      output: { produces: 'json' },
      run(inputs, output, ui) {
        const win = ui.window({ title: 'Runner Game', width: 560, height: 260 });
        win.body.style.cssText += 'display:flex;flex-direction:column;height:100%;box-sizing:border-box;padding:0;';
        const canvas = h('canvas', { style: 'flex:1;width:100%;min-height:0;display:block' });
        const bar = h('div', { style: 'display:flex;gap:8px;align-items:center;padding:6px 8px;font-size:12px' });
        const startBtn = h('button', { class: 'btn btn-accent' }, 'Start');
        const status = h('span', { style: 'opacity:.75' });
        bar.append(startBtn, status);
        win.body.append(canvas, bar);
        const ctx = canvas.getContext('2d');

        // Synced
        const round = shared(win, 'round', null);    // { id, seed, startAt, host, players: [id] }
        const outs = new Map();                       // player id → synced { round, t }
        const outOf = (pid) => { if (!outs.has(pid)) outs.set(pid, shared(win, 'out:' + pid, null)); return outs.get(pid); };

        // Local: who's cabled in, and what we know of their inputs this round
        /** id → { id, name, color, seen, owner, jumpAt, ducking, lastInput } (times in game seconds) */
        const players = new Map();
        let course = null, courseSeed = null, emittedFor = null, overSince = 0;

        const gameTime = (r, ms) => (ms - r.startAt) / 1000;
        const isOut = (r, pid) => outOf(pid).get()?.round === r.id;
        const phaseOf = (r, now) => !r ? 'lobby'
          : now < r.startAt ? 'countdown'
          : r.players.every(pid => isOut(r, pid)) ? 'over' : 'running';

        inputs.on('players', async (data) => {
          const m = data?.value;
          if (data?.kind !== 'json' || m?.type !== 'runner' || typeof m.id !== 'string') return null;
          let p = players.get(m.id);
          if (!p) { p = { id: m.id, jumpAt: -1e9, ducking: false, lastInput: -1e9, owner: '' }; players.set(m.id, p); }
          p.name = String(m.name ?? 'Player').slice(0, 16);
          p.color = m.color ?? '#888';
          p.seen = Date.now();
          if (m.action === 'hello') return null;

          const r = round.get(), now = Date.now(), phase = phaseOf(r, now);
          if (m.action === 'jump' && (phase === 'lobby' || (phase === 'over' && now - overSince > 1200))) { start(); return null; }
          if (phase !== 'running' || !r.players.includes(m.id) || m.at < r.startAt) return null;
          const t = gameTime(r, m.at);
          p.owner = m.owner; p.lastInput = Math.max(p.lastInput, t);
          if (m.action === 'jump' && heightAt(t, p.jumpAt) === 0) p.jumpAt = t;
          else if (m.action === 'duck') p.ducking = true;
          else if (m.action === 'stand') p.ducking = false;
          return null;
        });

        function start() {
          if (players.size === 0) return;
          round.set({ id: randomId(), seed: Math.floor(Math.random() * 2 ** 31), startAt: Date.now() + COUNTDOWN,
                      host: TAB, players: [...players.keys()].sort() });
        }
        startBtn.addEventListener('click', start);

        /** A new round (here or from another device): forget the last round's inputs. */
        function enterRound(r) {
          courseSeed = r.seed; course = makeCourse(r.seed);
          for (const p of players.values()) Object.assign(p, { jumpAt: -1e9, ducking: false, lastInput: -1e9, owner: '' });
        }

        /** Who decides whether this player died: their device while they play, else the host. */
        const judge = (r, p, t) => p && p.owner && t - p.lastInput < HANDOVER ? p.owner : r.host;

        const boxOf = (p, t) => p?.ducking && heightAt(t, p.jumpAt) === 0 ? DUCK : STAND;
        function collides(p, x, t, obstacles, dist) {
          const b = boxOf(p, t), y = heightAt(t, p?.jumpAt ?? -1e9), pad = 3;
          return obstacles.some(o => {
            const ox = X0 + o.d - dist;
            return x + pad < ox + o.w && x + b.w - pad > ox && y + pad < o.y + o.h && y + b.h - pad > o.y;
          });
        }

        function step(r, now) {
          const t = gameTime(r, now), dist = distAt(t);
          const obstacles = course(dist + 2000).filter(o => o.d - dist > -100 && o.d - dist < 2000);
          r.players.forEach((pid, i) => {
            if (isOut(r, pid) || judge(r, players.get(pid), t) !== TAB) return;
            const p = players.get(pid);
            const unplugged = !p || now - p.seen > TIMEOUT;
            if (unplugged || collides(p, X0 + i * LANE, t, obstacles, dist)) outOf(pid).set({ round: r.id, t: +t.toFixed(2) });
          });
          return { t, dist, obstacles };
        }

        function results(r) {
          return r.players.map(pid => ({ name: players.get(pid)?.name ?? pid, seconds: outOf(pid).get()?.t ?? 0 }))
            .sort((a, b) => b.seconds - a.seconds)
            .map((x, i) => ({ rank: i + 1, ...x }));
        }

        function draw(r, phase, view, now) {
          const dpr = window.devicePixelRatio || 1;
          const W = canvas.clientWidth, H = canvas.clientHeight;
          if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
            canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
          }
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.clearRect(0, 0, W, H);
          const fg = getComputedStyle(win.body).color;
          const ground = H - 24;
          const Y = (y, hgt) => ground - y - hgt;
          const dist = view?.dist ?? 0, t = view?.t ?? 0;

          ctx.strokeStyle = fg; ctx.globalAlpha = 0.5; ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(0, ground + 0.5); ctx.lineTo(W, ground + 0.5); ctx.stroke();
          for (let x = -(dist % 37); x < W; x += 37) ctx.fillRect(x, ground + 6, 3, 1);
          ctx.globalAlpha = 1;

          for (const o of view?.obstacles ?? []) {
            const x = X0 + o.d - dist;
            if (x > W + 40) continue;
            if (o.kind === 'crate') {
              ctx.strokeStyle = fg; ctx.lineWidth = 2;
              ctx.strokeRect(x + 1, Y(o.y, o.h) + 1, o.w - 2, o.h - 2);
              ctx.beginPath(); ctx.moveTo(x + 3, Y(o.y, o.h) + 3); ctx.lineTo(x + o.w - 3, ground - 3);
              ctx.moveTo(x + o.w - 3, Y(o.y, o.h) + 3); ctx.lineTo(x + 3, ground - 3); ctx.stroke();
            } else {
              const cx = x + o.w / 2, cy = Y(o.y, o.h) + o.h / 2;
              ctx.fillStyle = fg;
              ctx.beginPath(); ctx.moveTo(cx, cy - 6); ctx.lineTo(cx + 9, cy); ctx.lineTo(cx, cy + 6); ctx.lineTo(cx - 9, cy); ctx.fill();
              const spin = (dist / 6) % 2 < 1 ? 13 : 6;
              ctx.fillRect(cx - spin, cy - 9, spin * 2, 2);
            }
          }

          // Runners: those in the round, or (in the lobby) everyone cabled in.
          const ids = r && phase !== 'lobby' ? r.players : [...players.keys()];
          ids.forEach((pid, i) => {
            const p = players.get(pid), out = r && isOut(r, pid) ? outOf(pid).get() : null;
            const at = out ? out.t : t, b = boxOf(p, at), y = heightAt(at, p?.jumpAt ?? -1e9), x = X0 + i * LANE;
            ctx.globalAlpha = out ? 0.3 : 1;
            ctx.fillStyle = p?.color ?? '#888';
            ctx.beginPath(); ctx.roundRect(x, Y(y, b.h), b.w, b.h, 5); ctx.fill();
            ctx.fillStyle = '#fff';
            ctx.beginPath(); ctx.arc(x + b.w - 6, Y(y, b.h) + 6, 2.5, 0, Math.PI * 2); ctx.fill();
            if (p?.owner === TAB && !out && phase === 'running') { ctx.fillStyle = p.color; ctx.fillRect(x + b.w / 2 - 2, Y(y, b.h) - 7, 4, 4); }  // you
            ctx.globalAlpha = 1;
          });

          ctx.font = '12px sans-serif'; ctx.textBaseline = 'top';
          let row = 8;
          const listed = new Set(ids);
          for (const pid of [...ids, ...[...players.keys()].filter(k => !listed.has(k))]) {
            const p = players.get(pid), out = r && isOut(r, pid) ? outOf(pid).get() : null;
            const waiting = phase !== 'lobby' && !listed.has(pid);
            ctx.fillStyle = p?.color ?? '#888'; ctx.fillRect(W - 150, row + 2, 8, 8);
            ctx.fillStyle = fg; ctx.globalAlpha = out || waiting ? 0.5 : 1;
            const time = waiting ? 'next round' : phase === 'lobby' || phase === 'countdown' ? '' : (out ? out.t : t).toFixed(1) + 's';
            ctx.fillText(`${p?.name ?? '…'}  ${time}`, W - 136, row);
            ctx.globalAlpha = 1; row += 16;
          }

          ctx.textAlign = 'center'; ctx.fillStyle = fg;
          if (phase === 'lobby') {
            ctx.font = '600 16px sans-serif';
            ctx.fillText(players.size ? `${players.size} player${players.size > 1 ? 's' : ''}: jump or press Start` : 'Cable a Runner Controller into this game', W / 2, H / 2 - 30);
          } else if (phase === 'countdown') {
            ctx.font = '600 32px sans-serif';
            ctx.fillText(String(Math.ceil((r.startAt - now) / 1000)), W / 2, H / 2 - 40);
          } else if (phase === 'over') {
            const res = results(r);
            ctx.font = '600 16px sans-serif';
            ctx.fillText(res[0] ? `${res[0].name} wins (${res[0].seconds}s)` : 'Game over', W / 2, H / 2 - 50);
            ctx.font = '12px sans-serif';
            ctx.fillText('jump or press Start to play again', W / 2, H / 2 - 28);
          }
          ctx.textAlign = 'left';
        }

        let raf = 0, closed = false;
        const frame = () => {
          if (closed) return;
          const now = Date.now(), r = round.get();
          // Drop controllers that stopped saying hello (unplugged or closed).
          for (const p of [...players.values()]) if (now - p.seen > TIMEOUT && !(r && r.players.includes(p.id) && phaseOf(r, now) === 'running')) players.delete(p.id);
          if (r && r.seed !== courseSeed) enterRound(r);
          let phase = phaseOf(r, now);
          const view = phase === 'running' ? step(r, now) : null;
          phase = phaseOf(r, now);
          if (phase === 'over' && emittedFor !== r.id) {
            emittedFor = r.id; overSince = now;
            output.emit({ kind: 'json', value: { game: 'runner', round: r.id, results: results(r) } });
          }
          draw(r, phase, view ?? (r && phase === 'over' ? { t: 0, dist: 0, obstacles: [] } : null), now);
          status.textContent = phase === 'running' ? `speed ${Math.round(speedAt(view.t))}` : `${players.size} connected`;
          startBtn.textContent = phase === 'over' ? 'Play again' : 'Start';
          startBtn.disabled = phase === 'running' || phase === 'countdown' || players.size === 0;
          raf = requestAnimationFrame(frame);
        };
        raf = requestAnimationFrame(frame);
        onClose(win, () => { closed = true; cancelAnimationFrame(raf); });
        win.show();
      },
    },
  });
})();
