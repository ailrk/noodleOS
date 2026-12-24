// QR for a share link: a file's public link as a QR code, to point a phone
// at. The link is the file's share link (the one it has, or a new one you're
// asked about first). The code is drawn here: nothing is sent to a QR service.
//
// The encoder (bytes, error correction M, versions 1 to 10: up to 213 bytes)
// is plain functions, and is also there as `window.noodleosQr` for tests.
(() => {
  // ---------------------------------------------------------------------
  // QR code (ISO/IEC 18004), byte mode
  // ---------------------------------------------------------------------
  // For each version at level M: error-correction codewords a block, then [how many blocks, data codewords in each].
  const BLOCKS = [null, [10, [1, 16]], [16, [1, 28]], [26, [1, 44]], [18, [2, 32]], [24, [2, 43]], [16, [4, 27]], [18, [4, 31]], [22, [2, 38], [2, 39]], [22, [3, 36], [2, 37]], [26, [4, 43], [1, 44]]];
  const ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
  const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
  for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  const times = (a, b) => a && b ? EXP[LOG[a] + LOG[b]] : 0;
  /** The error-correction codewords of a block: the remainder of its data by the generator of that many roots. */
  function correction(data, count) {
    let gen = [1];
    for (let i = 0; i < count; i++) { const next = new Array(gen.length + 1).fill(0); gen.forEach((g, j) => { next[j] ^= g; next[j + 1] ^= times(g, EXP[i]); }); gen = next; }
    const rest = new Array(count).fill(0);
    for (const d of data) { const factor = d ^ rest.shift(); rest.push(0); for (let j = 0; j < count; j++) rest[j] ^= times(gen[j + 1], factor); }
    return rest;
  }
  const dataCodewords = v => BLOCKS[v].slice(1).reduce((n, [count, size]) => n + count * size, 0);

  /** The code of some text: rows of booleans (true: dark), without the quiet border. Throws if it's too long. */
  function encode(text) {
    const bytes = [...new TextEncoder().encode(text)];
    const v = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].find(v => bytes.length <= dataCodewords(v) - (v < 10 ? 2 : 3));
    if (!v) throw new Error('too long for a QR code here');
    // The bits: byte mode, how many, the bytes, an end, and padding to the version's size.
    const bits = [];
    const put = (value, width) => { for (let i = width - 1; i >= 0; i--) bits.push((value >> i) & 1); };
    put(4, 4); put(bytes.length, v < 10 ? 8 : 16); bytes.forEach(b => put(b, 8));
    const room = dataCodewords(v) * 8;
    put(0, Math.min(4, room - bits.length));
    while (bits.length % 8) bits.push(0);
    for (let pad = 0xEC; bits.length < room; pad ^= 0xEC ^ 0x11) put(pad, 8);
    const words = [];
    for (let i = 0; i < bits.length; i += 8) words.push(bits.slice(i, i + 8).reduce((n, b) => n << 1 | b, 0));
    // Into blocks, each with its correction; then a codeword from each block in turn.
    const [extra, ...groups] = BLOCKS[v], blocks = [];
    let at = 0;
    for (const [count, size] of groups) for (let n = 0; n < count; n++) { const data = words.slice(at, at + size); at += size; blocks.push({ data, more: correction(data, extra) }); }
    const stream = [];
    for (let i = 0; i < Math.max(...blocks.map(b => b.data.length)); i++) for (const b of blocks) if (i < b.data.length) stream.push(b.data[i]);
    for (let i = 0; i < extra; i++) for (const b of blocks) stream.push(b.more[i]);

    const size = 17 + 4 * v;
    const dark = Array.from({ length: size }, () => new Array(size).fill(false)), fixed = Array.from({ length: size }, () => new Array(size).fill(false));
    const set = (x, y, on) => { if (x >= 0 && y >= 0 && x < size && y < size) { dark[y][x] = !!on; fixed[y][x] = true; } };
    // The three corners (with the light line around them), the timing lines, the small squares.
    for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]])
      for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const d = Math.max(Math.abs(dx), Math.abs(dy)); set(cx + dx, cy + dy, d !== 2 && d !== 4); }
    for (let i = 8; i < size - 8; i++) { set(i, 6, i % 2 === 0); set(6, i, i % 2 === 0); }
    for (const cy of ALIGN[v]) for (const cx of ALIGN[v]) {
      if ((cx === 6 && cy === 6) || (cx === 6 && cy === size - 7) || (cx === size - 7 && cy === 6)) continue;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
    // Where the format goes (written once the mask is chosen), and the version, from 7 up.
    const format = mask => {
      let rest = mask;                                  // (level M is 00, so the five bits are the mask's)
      for (let i = 0; i < 10; i++) rest = (rest << 1) ^ ((rest >> 9) * 0x537);
      const word = ((mask << 10) | rest) ^ 0x5412, bit = i => (word >> i) & 1;
      for (let i = 0; i <= 5; i++) set(8, i, bit(i));
      set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
      for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
      for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
      for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
      set(8, size - 8, true);
    };
    format(0);
    if (v >= 7) {
      let rest = v;
      for (let i = 0; i < 12; i++) rest = (rest << 1) ^ ((rest >> 11) * 0x1F25);
      const word = (v << 12) | rest;
      for (let i = 0; i < 18; i++) { const on = (word >> i) & 1, a = size - 11 + i % 3, b = Math.floor(i / 3); set(a, b, on); set(b, a, on); }
    }
    // The codewords, in the zigzag from the bottom right, two columns at a time.
    let n = 0;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let step = 0; step < size; step++) for (let j = 0; j < 2; j++) {
        const x = right - j, up = ((right + 1) & 2) === 0, y = up ? size - 1 - step : step;
        if (!fixed[y][x] && n < stream.length * 8) { dark[y][x] = ((stream[n >> 3] >> (7 - (n & 7))) & 1) === 1; n++; }
      }
    }
    // The mask that leaves the code easiest to read: each is tried, and scored as the standard says.
    const MASKS = [(x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x, y) => x % 3 === 0, (x, y) => (x + y) % 3 === 0, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
      (x, y) => (x * y) % 2 + (x * y) % 3 === 0, (x, y) => ((x * y) % 2 + (x * y) % 3) % 2 === 0, (x, y) => ((x + y) % 2 + (x * y) % 3) % 2 === 0];
    const masked = mask => { for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fixed[y][x] && MASKS[mask](x, y)) dark[y][x] = !dark[y][x]; };
    const penalty = () => {
      let sum = 0, on = 0;
      const lines = [...dark, ...dark[0].map((_, x) => dark.map(row => row[x]))];
      for (const line of lines) {
        for (let i = 0, run = 1; i < size; i++, run++) if (i + 1 === size || line[i + 1] !== line[i]) { if (run >= 5) sum += run - 2; run = 0; }
        const text = line.map(d => d ? '1' : '0').join('');
        for (const found of ['10111010000', '00001011101']) for (let i = text.indexOf(found); i >= 0; i = text.indexOf(found, i + 1)) sum += 40;
      }
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        if (dark[y][x]) on++;
        if (x + 1 < size && y + 1 < size && dark[y][x] === dark[y][x + 1] && dark[y][x] === dark[y + 1][x] && dark[y][x] === dark[y + 1][x + 1]) sum += 3;
      }
      return sum + Math.floor(Math.abs(on * 100 / (size * size) - 50) / 5) * 10;
    };
    let best = 0, least = Infinity;
    for (let mask = 0; mask < 8; mask++) { masked(mask); format(mask); const p = penalty(); if (p < least) { least = p; best = mask; } masked(mask); }
    masked(best); format(best);
    return dark;
  }
  /** The code as an SVG picture, with the light border a reader needs. */
  function svg(rows, px = 6) {
    const side = rows.length + 8;
    const path = rows.flatMap((row, y) => row.map((on, x) => on ? `M${x + 4},${y + 4}h1v1h-1z` : '')).join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${side} ${side}" width="${side * px}" height="${side * px}" shape-rendering="crispEdges"><rect width="${side}" height="${side}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
  }
  (typeof window !== 'undefined' ? window : globalThis).noodleosQr = { encode, svg };
  if (typeof window === 'undefined' || !window.noodleos?.toolkit) return;   // loaded for the encoder only (tests)

  // ---------------------------------------------------------------------
  // The menu entry
  // ---------------------------------------------------------------------
  const { T, h, open, copyButton } = window.noodleos.toolkit;
  async function run(file, ui) {
    const asked = encodeURIComponent(file.filePath);
    let res = await ui.fetch(`/share/for-file?file=${asked}`);
    if (!res.ok) {
      if (!confirm(T('"{name}" has no share link. Make a public one?', { name: file.fileName }))) return;
      res = await ui.fetch(`/share/auto?file=${asked}`, { method: 'POST' });
      if (!res.ok) { ui.notify(T("A share link couldn't be made."), 'error'); return; }
    }
    const link = `${location.origin}/s/${await res.text()}/file?file=${asked}`;
    const { win, body } = open(ui, T('QR code') + ': ' + file.fileName, 360, 440);
    const picture = h('div', { class: 'qr-code', 'data-link': link, style: 'display:grid;place-items:center;background:#fff;border-radius:10px;padding:6px' });
    try { picture.innerHTML = svg(encode(link), 5); picture.firstChild.style.cssText = 'width:100%;height:auto;max-width:300px'; }
    catch { picture.textContent = T('This link is too long for a QR code.'); picture.style.color = '#222'; }
    body.append(picture, h('div', { class: 'tl-row', style: 'flex-wrap:nowrap' }, h('code', { class: 'tl-mono tl-grow', style: 'font-size:11px;overflow-wrap:anywhere;user-select:all' }, link), copyButton(() => link)),
      /^https?:\/\/(localhost|127\.|\[::1\])/.test(link) ? h('div', { class: 'tl-muted' }, T("This address is this computer's own: a phone can't reach it. Open noodleOS by the address others use.")) : '');
    win.show();
  }
  window.noodleos.registerPlugin({
    name: 'QR for a share link',
    icon: 'bx-qr',
    description: T("A file's share link as a QR code, to open on a phone. Drawn in the browser; nothing goes to a QR service."),
    contextMenu: ['application', 'text', 'image', 'video', 'audio', 'font', 'model'].map(mime => ({ mime, label: T('QR code'), script: run })),
  });
})();
