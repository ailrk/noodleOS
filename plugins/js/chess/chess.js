// Chess: a two-player chess board whose game syncs across tabs and devices.
//
//   - Take a seat ("Play white" / "Play black"). A seat belongs to this
//     browser, so it survives reloads; the same browser can take both seats
//     to play against itself.
//   - Click a piece, then a square (legal targets are marked). Only the
//     player seated on the side to move can move. To castle, click the king
//     and then the square it goes to, or the rook it castles with.
//   - Beside each side: the pieces it has taken, and how far ahead it is.
//   - Synced state: 'game' = { id, moves: ['e2e4', ...] (UCI), resigned },
//     and one key per seat. The board is always replayed from the moves, so
//     the state is self-contained and every device shows the same position.
//   - Output (json): the game after every change, e.g. into an Inspector:
//     { game: 'chess', san: ['e4', 'e5', ...], result, status }.
//
// The rules engine is plain functions over a position (bottom half of this
// file's first section) and is exposed as window.noodleosChessEngine.

(() => {
  // =========================================================================
  // Rules
  // =========================================================================
  // Squares 0..63: index = rank * 8 + file, a1 = 0, h8 = 63.
  // Pieces: 'PNBRQK' white, 'pnbrqk' black, null empty.

  const FILES = 'abcdefgh';
  const sqName = (i) => FILES[i & 7] + ((i >> 3) + 1);
  const sqIndex = (s) => FILES.indexOf(s[0]) + (Number(s[1]) - 1) * 8;
  const colorOf = (p) => p === p.toUpperCase() ? 'w' : 'b';
  const other = (c) => c === 'w' ? 'b' : 'w';

  const KNIGHT = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
  const KING   = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  const ROOK   = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const BISHOP = [[1, 1], [1, -1], [-1, 1], [-1, -1]];

  /** The square df files and dr ranks from sq, or -1 off the board. */
  const step = (sq, df, dr) => {
    const f = (sq & 7) + df, r = (sq >> 3) + dr;
    return f < 0 || f > 7 || r < 0 || r > 7 ? -1 : r * 8 + f;
  };

  const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

  /** A position: { board, turn, castling: 'KQkq' subset, ep: square | -1, half, full }. */
  function fromFen(fen) {
    const [placement, turn, castling, ep, half, full] = fen.trim().split(/\s+/);
    const board = new Array(64).fill(null);
    placement.split('/').forEach((row, i) => {
      let f = 0;
      for (const ch of row) {
        if (/\d/.test(ch)) f += Number(ch);
        else board[(7 - i) * 8 + f++] = ch;
      }
    });
    return { board, turn, castling: castling === '-' ? '' : castling, ep: ep === '-' ? -1 : sqIndex(ep),
             half: Number(half ?? 0), full: Number(full ?? 1) };
  }

  /** Is sq attacked by color `by`? */
  function attacked(board, sq, by) {
    const pawn = by === 'w' ? 'P' : 'p';
    for (const df of [-1, 1]) {
      const s = step(sq, df, by === 'w' ? -1 : 1);
      if (s >= 0 && board[s] === pawn) return true;
    }
    const is = (s, kinds) => s >= 0 && board[s] && colorOf(board[s]) === by && kinds.includes(board[s].toUpperCase());
    for (const [df, dr] of KNIGHT) if (is(step(sq, df, dr), 'N')) return true;
    for (const [df, dr] of KING) if (is(step(sq, df, dr), 'K')) return true;
    const ray = (dirs, kinds) => dirs.some(([df, dr]) => {
      let s = step(sq, df, dr);
      while (s >= 0 && !board[s]) s = step(s, df, dr);
      return is(s, kinds);
    });
    return ray(ROOK, 'RQ') || ray(BISHOP, 'BQ');
  }

  const kingSquare = (board, c) => board.indexOf(c === 'w' ? 'K' : 'k');
  const inCheck = (pos, c = pos.turn) => attacked(pos.board, kingSquare(pos.board, c), other(c));

  /** Moves ignoring whether they leave the king in check. A move: { from, to, promo? }. */
  function pseudoMoves(pos) {
    const { board, turn } = pos, out = [];
    const mine = (s) => board[s] && colorOf(board[s]) === turn;
    const theirs = (s) => board[s] && colorOf(board[s]) !== turn;
    for (let from = 0; from < 64; from++) {
      if (!mine(from)) continue;
      const kind = board[from].toUpperCase();
      if (kind === 'P') {
        const dr = turn === 'w' ? 1 : -1, startRank = turn === 'w' ? 1 : 6, lastRank = turn === 'w' ? 7 : 0;
        const push = (to) => {
          if ((to >> 3) === lastRank) for (const promo of 'qrbn') out.push({ from, to, promo });
          else out.push({ from, to });
        };
        const one = step(from, 0, dr);
        if (one >= 0 && !board[one]) {
          push(one);
          const two = step(from, 0, 2 * dr);
          if ((from >> 3) === startRank && !board[two]) out.push({ from, to: two });
        }
        for (const df of [-1, 1]) {
          const to = step(from, df, dr);
          if (to >= 0 && (theirs(to) || to === pos.ep)) push(to);
        }
      } else if (kind === 'N' || kind === 'K') {
        for (const [df, dr] of kind === 'N' ? KNIGHT : KING) {
          const to = step(from, df, dr);
          if (to >= 0 && !mine(to)) out.push({ from, to });
        }
      } else {
        const dirs = kind === 'R' ? ROOK : kind === 'B' ? BISHOP : [...ROOK, ...BISHOP];
        for (const [df, dr] of dirs) {
          let to = step(from, df, dr);
          while (to >= 0 && !mine(to)) {
            out.push({ from, to });
            if (board[to]) break;
            to = step(to, df, dr);
          }
        }
      }
    }
    // Castling: rights left, the squares between empty, and the king not in,
    // through, or into check.
    const rank = turn === 'w' ? 0 : 56, enemy = other(turn);
    const [kRight, qRight] = turn === 'w' ? ['K', 'Q'] : ['k', 'q'];
    if (board[rank + 4] === (turn === 'w' ? 'K' : 'k') && !attacked(board, rank + 4, enemy)) {
      if (pos.castling.includes(kRight) && !board[rank + 5] && !board[rank + 6]
          && !attacked(board, rank + 5, enemy) && !attacked(board, rank + 6, enemy)) out.push({ from: rank + 4, to: rank + 6 });
      if (pos.castling.includes(qRight) && !board[rank + 3] && !board[rank + 2] && !board[rank + 1]
          && !attacked(board, rank + 3, enemy) && !attacked(board, rank + 2, enemy)) out.push({ from: rank + 4, to: rank + 2 });
    }
    return out;
  }

  /** The position after a (pseudo-legal) move. */
  function play(pos, { from, to, promo }) {
    const board = pos.board.slice();
    const piece = board[from], kind = piece.toUpperCase(), turn = pos.turn;
    const capture = !!board[to] || (kind === 'P' && to === pos.ep);
    if (kind === 'P' && to === pos.ep) board[to + (turn === 'w' ? -8 : 8)] = null;   // en passant
    if (kind === 'K' && Math.abs(to - from) === 2) {                                   // castling: move the rook
      const [rf, rt] = to > from ? [from + 3, from + 1] : [from - 4, from - 1];
      board[rt] = board[rf]; board[rf] = null;
    }
    board[to] = promo ? (turn === 'w' ? promo.toUpperCase() : promo) : piece;
    board[from] = null;
    // Castling rights go when the king or a rook moves, or a rook is captured on its corner.
    const lost = { 0: 'Q', 7: 'K', 56: 'q', 63: 'k', 4: 'KQ', 60: 'kq' };
    let castling = pos.castling;
    for (const s of [from, to]) for (const r of lost[s] ?? '') castling = castling.replace(r, '');
    return {
      board, turn: other(turn), castling,
      ep: kind === 'P' && Math.abs(to - from) === 16 ? (from + to) / 2 : -1,
      half: kind === 'P' || capture ? 0 : pos.half + 1,
      full: pos.full + (turn === 'b' ? 1 : 0),
    };
  }

  const legalMoves = (pos) => pseudoMoves(pos).filter(m => !inCheck(play(pos, m), pos.turn));

  const uci = (m) => sqName(m.from) + sqName(m.to) + (m.promo ?? '');
  const parseUci = (s) => ({ from: sqIndex(s.slice(0, 2)), to: sqIndex(s.slice(2, 4)), ...(s[4] ? { promo: s[4] } : {}) });
  const sameMove = (a, b) => a.from === b.from && a.to === b.to && (a.promo ?? '') === (b.promo ?? '');

  /** Standard algebraic notation of a legal move, e.g. Nbd7, exd6, O-O, e8=Q+. */
  function san(pos, m, legal = legalMoves(pos)) {
    const piece = pos.board[m.from], kind = piece.toUpperCase();
    let s;
    if (kind === 'K' && Math.abs(m.to - m.from) === 2) s = m.to > m.from ? 'O-O' : 'O-O-O';
    else {
      const capture = !!pos.board[m.to] || (kind === 'P' && m.to === pos.ep);
      if (kind === 'P') s = (capture ? FILES[m.from & 7] + 'x' : '') + sqName(m.to) + (m.promo ? '=' + m.promo.toUpperCase() : '');
      else {
        const rivals = legal.filter(o => o.to === m.to && o.from !== m.from && pos.board[o.from] === piece);
        let dis = '';
        if (rivals.length) {
          if (rivals.every(o => (o.from & 7) !== (m.from & 7))) dis = FILES[m.from & 7];
          else if (rivals.every(o => (o.from >> 3) !== (m.from >> 3))) dis = String((m.from >> 3) + 1);
          else dis = sqName(m.from);
        }
        s = kind + dis + (capture ? 'x' : '') + sqName(m.to);
      }
    }
    const next = play(pos, m);
    if (inCheck(next)) s += legalMoves(next).length ? '+' : '#';
    return s;
  }

  const positionKey = (pos) => pos.board.map(p => p ?? '.').join('') + pos.turn + pos.castling + pos.ep;

  function insufficient(board) {
    const pieces = board.filter(p => p && p.toUpperCase() !== 'K');
    if (pieces.length === 0) return true;
    return pieces.length === 1 && 'NB'.includes(pieces[0].toUpperCase());
  }

  /**
   * Replay a game. Stops at the first illegal move (a corrupt or tampered
   * state) and reports it, so a bad move never shows on the board.
   */
  function replay(moves) {
    let pos = fromFen(START_FEN);
    const sans = [], seen = new Map([[positionKey(pos), 1]]);
    let last = null, bad = null;
    for (const u of moves) {
      const legal = legalMoves(pos), m = typeof u === 'string' && legal.find(l => sameMove(l, parseUci(u)));
      if (!m) { bad = u; break; }
      sans.push(san(pos, m, legal));
      pos = play(pos, m); last = m;
      const k = positionKey(pos);
      seen.set(k, (seen.get(k) ?? 0) + 1);
    }
    const legal = legalMoves(pos), check = inCheck(pos);
    let result = null, status;
    if (!legal.length && check) { result = pos.turn === 'w' ? '0-1' : '1-0'; status = 'checkmate'; }
    else if (!legal.length)     { result = '1/2-1/2'; status = 'stalemate'; }
    else if (pos.half >= 100)   { result = '1/2-1/2'; status = 'fifty-move rule'; }
    else if (seen.get(positionKey(pos)) >= 3) { result = '1/2-1/2'; status = 'threefold repetition'; }
    else if (insufficient(pos.board)) { result = '1/2-1/2'; status = 'insufficient material'; }
    else status = check ? 'check' : '';
    return { pos, legal, sans, last, check, result, status, bad };
  }

  function perft(pos, depth) {
    if (depth === 0) return 1;
    let n = 0;
    for (const m of legalMoves(pos)) n += perft(play(pos, m), depth - 1);
    return n;
  }

  /**
   * What each side has taken, from the board alone: of each kind, as many as
   * the other side started with and no longer has. (A pawn that was promoted
   * counts as taken, and the piece it became makes up for none: close enough
   * to tell who's ahead, which is what it's for.) `ahead`: by how many points.
   */
  const SET = { q: 1, r: 2, b: 2, n: 2, p: 8 }, WORTH = { q: 9, r: 5, b: 3, n: 3, p: 1 };
  function taken(board) {
    const left = (kind, c) => board.filter(p => p === (c === 'w' ? kind.toUpperCase() : kind)).length;
    const by = c => Object.keys(SET).flatMap(kind => Array(Math.max(0, SET[kind] - left(kind, other(c)))).fill(kind));
    const points = c => Object.keys(SET).reduce((sum, kind) => sum + left(kind, c) * WORTH[kind], 0);
    return { w: by('w'), b: by('b'), ahead: points('w') - points('b') };
  }

  const engine = { fromFen, legalMoves, play, san, replay, perft, uci, parseUci, taken, START_FEN };
  window.noodleosChessEngine = engine;
  if (!window.noodleos) return;   // loaded for the engine only (tests)

  // =========================================================================
  // Board window
  // =========================================================================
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
  const randomId = () => Math.random().toString(36).slice(2, 10);

  /** This browser, as a player: keeps its seats across reloads. */
  const ME = localStorage.getItem('noodleos-chess-player') ?? (() => {
    // A browser that played before the rename keeps the player it was.
    const id = localStorage.getItem('filehub-chess-player') ?? randomId();
    localStorage.setItem('noodleos-chess-player', id); return id;
  })();

  // Same glyph for both sides, coloured by CSS; U+FE0E keeps them as text, not emoji.
  const GLYPH = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
  const LIGHT = '#e4d6bd', DARK = '#a98a6a';

  const newGame = () => ({ id: randomId(), moves: [], resigned: null });

  window.noodleos.registerPlugin({
    name: 'Chess',
    description: 'Chess for two, at one board everyone in the room sees. Legal moves only, with castling, en passant, promotion and the draws.',
    desktop: { icon: 'bxs-chess', group: 'Games' },
    node: {
      output: { produces: 'json' },
      run(_inputs, output, ui) {
        const win = ui.window({ title: 'Chess', width: 620, height: 470 });
        win.body.style.cssText += 'display:flex;gap:10px;padding:10px;height:100%;box-sizing:border-box;font-size:12px;';

        const game  = shared(win, 'game', newGame());
        const seats = { w: shared(win, 'white', ''), b: shared(win, 'black', '') };
        let selected = -1, flipped = null, promoPending = null, emitted = '';

        const boardEl = h('div', { style: 'position:relative;flex:none;display:grid;grid-template:repeat(8,1fr)/repeat(8,1fr);aspect-ratio:1;height:100%;max-width:70%;border-radius:4px;overflow:hidden;user-select:none;' });
        const side = h('div', { style: 'flex:1;min-width:150px;display:flex;flex-direction:column;gap:8px;' });
        const statusEl = h('div', { class: 'chess-status', style: 'font-weight:600;font-size:13px;min-height:2.6em' });
        const seatsEl = h('div', { style: 'display:flex;flex-direction:column;gap:4px' });
        const movesEl = h('div', { class: 'chess-moves', style: 'flex:1;overflow:auto;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,"DejaVu Sans Mono",monospace;font-size:12px;line-height:1.6;border-top:1px solid color-mix(in srgb,currentColor 20%,transparent);padding-top:6px' });
        const btnRow = h('div', { style: 'display:flex;gap:6px;flex-wrap:wrap' });
        side.append(statusEl, seatsEl, movesEl, btnRow);
        win.body.append(boardEl, side);

        const squares = [];
        for (let i = 0; i < 64; i++) {
          const sq = h('div', { style: 'position:relative;display:flex;align-items:center;justify-content:center;cursor:pointer;line-height:1' });
          sq.addEventListener('click', () => clickSquare(sq.dataset.sq | 0));
          squares.push(sq); boardEl.append(sq);
        }
        new ResizeObserver(() => { boardEl.style.fontSize = (boardEl.clientWidth / 8 * 0.78) + 'px'; }).observe(boardEl);

        const mySides = () => ['w', 'b'].filter(c => seats[c].get() === ME);
        const isFlipped = () => flipped ?? (mySides().length === 1 && mySides()[0] === 'b');
        const state = () => {
          const g = game.get() ?? newGame();
          const r = replay(g.moves ?? []);
          if (g.resigned && !r.result) { r.result = g.resigned === 'w' ? '0-1' : '1-0'; r.status = (g.resigned === 'w' ? 'White' : 'Black') + ' resigned'; }
          return { g, r };
        };
        const canMove = (r) => !r.result && seats[r.pos.turn].get() === ME;

        function clickSquare(i) {
          const { g, r } = state();
          if (promoPending || !canMove(r)) return;
          const piece = r.pos.board[i];
          // The king, then its rook: castling that way, as many do it over a board.
          const castle = selected >= 0 && castleWith(r, selected, i);
          if (castle) { commit(g, castle); return; }
          if (piece && colorOf(piece) === r.pos.turn) { selected = selected === i ? -1 : i; render(); return; }
          if (selected < 0) return;
          const options = r.legal.filter(m => m.from === selected && m.to === i);
          if (!options.length) { selected = -1; render(); return; }
          if (options.length > 1) { promoPending = { from: selected, to: i }; render(); return; }   // a promotion: ask which piece
          commit(g, options[0]);
        }

        /** The castling move of the king on `from` with the rook on `rook`, if that's legal now. */
        const castleWith = (r, from, rook) => {
          const king = r.pos.board[from], piece = r.pos.board[rook];
          if (!king || king.toUpperCase() !== 'K' || !piece || piece.toUpperCase() !== 'R' || colorOf(piece) !== colorOf(king)) return null;
          return r.legal.find(m => m.from === from && Math.abs(m.to - from) === 2 && (m.to > from) === (rook > from)) ?? null;
        };

        function commit(g, m) {
          selected = -1; promoPending = null;
          game.set({ ...g, moves: [...(g.moves ?? []), uci(m)] });
          render();
        }

        function render() {
          const { g, r } = state();
          const flip = isFlipped();
          const targets = new Set(selected >= 0 ? r.legal.filter(m => m.from === selected).map(m => m.to) : []);
          // (And the rook a selected king may castle with.)
          if (selected >= 0) for (const rook of [selected + 3, selected - 4]) if (rook >= 0 && rook < 64 && castleWith(r, selected, rook)) targets.add(rook);
          const kingInCheck = r.check ? r.pos.board.indexOf(r.pos.turn === 'w' ? 'K' : 'k') : -1;
          squares.forEach((el, k) => {
            const sq = flip ? 63 - (k ^ 56) : (k ^ 56);   // display order: rank 8 at the top (rank 1 when flipped)
            el.dataset.sq = sq; el.dataset.name = sqName(sq);
            const p = r.pos.board[sq], light = ((sq & 7) + (sq >> 3)) % 2 === 1;
            let bg = light ? LIGHT : DARK;
            if (r.last && (sq === r.last.from || sq === r.last.to)) bg = light ? '#e8d77a' : '#c2ad4c';
            if (sq === selected) bg = '#7fb3d5';
            el.style.background = sq === kingInCheck ? `radial-gradient(circle, #e5484d 0%, #e5484d55 45%, ${bg} 75%)` : bg;
            el.textContent = p ? GLYPH[p.toLowerCase()] + '︎' : '';
            el.style.color = p ? (colorOf(p) === 'w' ? '#fbfaf7' : '#1e1b18') : '';
            el.style.textShadow = p ? (colorOf(p) === 'w' ? '0 0 1px #000,0 0 2px #000,0 1px 2px #0008' : '0 0 1px #fff8') : '';
            if (targets.has(sq)) el.append(h('span', { style: `position:absolute;width:${p ? '86%' : '28%'};height:${p ? '86%' : '28%'};border-radius:50%;${p ? 'border:3px solid #2229' : 'background:#2224'};pointer-events:none;box-sizing:border-box` }));
            // coordinates on the edge squares
            const fileEdge = flip ? 7 : 0, rankEdge = flip ? 7 : 0;
            const small = 'position:absolute;font-size:10px;font-family:sans-serif;text-shadow:none;pointer-events:none;color:' + (light ? DARK : LIGHT);
            if ((sq >> 3) === rankEdge) el.append(h('span', { style: small + ';right:2px;bottom:1px' }, FILES[sq & 7]));
            if ((sq & 7) === fileEdge) el.append(h('span', { style: small + ';left:2px;top:1px' }, String((sq >> 3) + 1)));
          });

          // promotion chooser
          boardEl.querySelector('.chess-promo')?.remove();
          if (promoPending) {
            const color = r.pos.turn;
            const box = h('div', { class: 'chess-promo', style: 'position:absolute;inset:0;background:#0007;display:flex;align-items:center;justify-content:center;gap:6px;font-size:inherit' });
            for (const pc of 'qrbn') {
              const b = h('div', { 'data-promo': pc, style: `cursor:pointer;background:${LIGHT};border-radius:6px;width:12.5%;aspect-ratio:1;display:flex;align-items:center;justify-content:center;color:${color === 'w' ? '#fbfaf7' : '#1e1b18'};text-shadow:${color === 'w' ? '0 0 2px #000' : 'none'}` }, GLYPH[pc] + '︎');
              b.addEventListener('click', (e) => { e.stopPropagation(); commit(g, { ...promoPending, promo: pc }); });
              box.append(b);
            }
            box.addEventListener('click', () => { promoPending = null; render(); });
            boardEl.append(box);
          }

          // status
          const turnName = r.pos.turn === 'w' ? 'White' : 'Black';
          if (r.result) {
            const who = r.result === '1-0' ? 'White wins' : r.result === '0-1' ? 'Black wins' : 'Draw';
            statusEl.textContent = `${who} · ${r.status}`;
          } else {
            const yours = canMove(r) ? ' · your move' : seats[r.pos.turn].get() ? '' : ' · seat open';
            statusEl.textContent = `${turnName} to move${r.status ? ' · ' + r.status : ''}${yours}`;
          }
          if (r.bad) statusEl.textContent += ` (ignored bad move ${r.bad})`;

          // seats, and under each what that side has taken
          const got = taken(r.pos.board);
          seatsEl.replaceChildren(...['w', 'b'].flatMap(c => {
            const owner = seats[c].get(), name = c === 'w' ? 'White' : 'Black';
            const label = owner === ME ? 'you' : owner ? 'taken' : 'open';
            const btn = h('button', { class: 'btn', style: 'padding:2px 8px', 'data-seat': c },
              owner === ME ? 'Leave' : owner ? 'Take over' : 'Play ' + name.toLowerCase());
            btn.addEventListener('click', () => {
              if (owner && owner !== ME && !confirm(`${name} is taken by another player. Take the seat over?`)) return;
              seats[c].set(owner === ME ? '' : ME); render();
            });
            const lead = c === 'w' ? got.ahead : -got.ahead;
            return [
              h('div', { style: 'display:flex;align-items:center;gap:6px' },
                h('span', { style: `width:12px;height:12px;border-radius:2px;flex:none;border:1px solid #888;background:${c === 'w' ? '#fbfaf7' : '#1e1b18'}` }),
                h('span', { style: 'flex:1' }, `${name}: ${label}`), btn),
              h('div', { class: 'chess-taken', 'data-side': c, title: `Taken by ${name.toLowerCase()}`, style: 'display:flex;align-items:center;flex-wrap:wrap;min-height:20px;margin:-2px 0 4px 18px;font-size:17px;line-height:1;letter-spacing:-3px' },
                ...got[c].map(kind => h('span', { style: `color:${c === 'w' ? '#1e1b18' : '#fbfaf7'};text-shadow:${c === 'w' ? '0 0 1px #fff,0 0 2px #fff' : '0 0 1px #000,0 0 2px #000'}` }, GLYPH[kind] + '\uFE0E')),
                lead > 0 ? h('span', { style: 'margin-left:8px;font-size:12px;letter-spacing:0;opacity:.75' }, '+' + lead) : ''),
            ];
          }));

          // moves
          const rows = [];
          for (let k = 0; k < r.sans.length; k += 2) rows.push(`${k / 2 + 1}. ${r.sans[k].padEnd(8)}${r.sans[k + 1] ?? ''}`);
          if (r.result) rows.push(r.result);
          movesEl.textContent = rows.join('\n');
          movesEl.style.whiteSpace = 'pre';
          movesEl.scrollTop = movesEl.scrollHeight;

          // buttons
          const seated = mySides().length > 0, playing = !r.result && (g.moves ?? []).length > 0;
          btnRow.replaceChildren(
            h('button', { class: 'btn', onclick: () => { flipped = !isFlipped(); render(); } }, 'Flip'),
            ...(seated && playing ? [h('button', { class: 'btn', onclick: () => {
              const c = mySides().includes(r.pos.turn) ? r.pos.turn : mySides()[0];
              if (confirm(`Resign as ${c === 'w' ? 'White' : 'Black'}?`)) game.set({ ...g, resigned: c });
            } }, 'Resign')] : []),
            ...(seated ? [h('button', { class: 'btn btn-accent', onclick: () => {
              if (playing && !confirm('Abandon this game and start a new one?')) return;
              selected = -1; game.set(newGame()); render();
            } }, 'New game')] : []),
          );

          // output: the game, whenever it changes
          const summary = JSON.stringify({ game: 'chess', id: g.id, san: r.sans, result: r.result, status: r.status });
          if (summary !== emitted) { emitted = summary; output.emit({ kind: 'json', value: JSON.parse(summary) }); }
        }

        // Moves and seats from other tabs and devices.
        game.subscribe(() => { selected = -1; promoPending = null; render(); });
        seats.w.subscribe(render); seats.b.subscribe(render);
        render();
        win.show();
      },
    },
  });
})();
