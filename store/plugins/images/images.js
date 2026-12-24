// Images: tools for pictures, each a window in the Images box on Home.
//
//   Crop and rotate     a part of a picture, turned, flipped, straightened
//   Resize and convert  another size, another kind of file (PNG, JPEG, WebP)
//   Adjust              its light, contrast, warmth and colour, sharper or softer
//   Photo Filter        a look, picked from a few
//   Annotate            arrows, boxes and words on it, and parts blurred out
//   Strip metadata      a copy that says nothing of the camera or the place
//   Pixelate and dither mosaic, two colours, dots, fewer colours
//   Colour-blindness    as it's seen with each common kind
//   Palette             its main colours
//   Compare             two pictures, one over the other, or what differs
//   Batch               many pictures resized, converted and marked at once
//   Contact sheet       many pictures on one
//   Photos to PDF       many pictures as the pages of one PDF
//   GIF maker           many pictures as the frames of one that moves
//
// A window that works on one picture takes it from a cable (a picture's own
// window, a File picker, another of these) or from "Open in…" in a picture's
// menu, and passes what it makes on: Crop into Adjust into Resize is a chain.
// "Save a copy" writes beside the picture it came from; nothing here writes
// over a file. What a window is set to is kept with it, on every device.
//
// One file, in two parts: what's done to pictures (plain functions over
// pixels, there as `noodleosImages` for other plugins and for tests), then
// the windows.
(() => {
  // =======================================================================
  // What's done to pictures
  // =======================================================================
  const sheet = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
  const pen = canvas => canvas.getContext('2d', { willReadFrequently: true });
  /** A picture (anything a canvas draws) as a canvas of its own. */
  const copy = source => { const c = sheet(source.width, source.height); pen(c).drawImage(source, 0, 0); return c; };
  const clamp = v => v < 0 ? 0 : v > 255 ? 255 : v;
  /** A canvas with every pixel changed: `each(data, i)` at each pixel's place in its bytes. */
  const mapped = (source, each) => { const c = copy(source), p = pen(c), image = p.getImageData(0, 0, c.width, c.height); for (let i = 0; i < image.data.length; i += 4) each(image.data, i); p.putImageData(image, 0, 0); return c; };

  /**
   * A part of a picture, after it's been turned. `turns`: quarter turns to the right; `flip`: left to right;
   * `tilt`: degrees more, to straighten it; `box`: [x, y, w, h] of what's kept, each from 0 to 1 of the turned picture.
   */
  function crop(source, { turns = 0, flip = false, tilt = 0, box = [0, 0, 1, 1] } = {}) {
    const quarter = ((turns % 4) + 4) % 4, side = quarter % 2, w = side ? source.height : source.width, h = side ? source.width : source.height;
    const turned = sheet(w, h), p = pen(turned);
    p.translate(w / 2, h / 2); p.rotate((quarter * 90 + tilt) * Math.PI / 180); if (flip) p.scale(-1, 1);
    // (Tilted, it's made a little larger, so that no corner is left empty.)
    if (tilt) { const a = Math.abs(tilt) * Math.PI / 180, grow = Math.cos(a) + Math.sin(a) * Math.max(w / h, h / w); p.scale(grow, grow); }
    p.drawImage(source, -source.width / 2, -source.height / 2);
    const [x, y, bw, bh] = box, out = sheet(bw * w, bh * h);
    pen(out).drawImage(turned, -Math.round(x * w), -Math.round(y * h));
    return out;
  }

  /** A picture at another size: in steps of a half going down, which keeps it from looking jagged. */
  function resize(source, w, h) {
    let from = source;
    while (from.width / 2 > w && from.height / 2 > h) { const half = sheet(from.width / 2, from.height / 2); pen(half).drawImage(from, 0, 0, half.width, half.height); from = half; }
    const out = sheet(w, h), p = pen(out);
    p.imageSmoothingQuality = 'high';
    p.drawImage(from, 0, 0, out.width, out.height);
    return out;
  }
  /** The size that fits within `most` on its longer side (no larger than it is). */
  const within = (w, h, most) => { const scale = Math.min(1, most / Math.max(w, h)); return [Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale))]; };

  /** A canvas as a file's bytes. `type`: image/png, image/jpeg or image/webp; `quality`: 0 to 1, for the last two. */
  const encoded = (canvas, type = 'image/png', quality = 0.9) => new Promise((done, failed) => canvas.toBlob(b => b ? done(b) : failed(new Error('this picture is too large to write')), type, quality));

  /**
   * Its light and colour changed. Each from -100 to 100, 0 leaving it as it is: `exposure`, `contrast`,
   * `highlights`, `shadows`, `warmth`, `saturation`; and `sharpen`, `blur` from 0 to 100.
   */
  function adjust(source, set = {}) {
    const { exposure = 0, contrast = 0, highlights = 0, shadows = 0, warmth = 0, saturation = 0, sharpen = 0, blur = 0 } = set;
    const gain = 2 ** (exposure / 50), steep = contrast >= 0 ? 1 + contrast / 50 : 1 + contrast / 100, more = 1 + saturation / 100;
    // (A table for what's done to each of a pixel's three numbers alone: looked up, not worked out, a million times.)
    const table = new Uint8ClampedArray(256);
    for (let v = 0; v < 256; v++) {
      let x = v / 255 * gain;
      x = (x - 0.5) * steep + 0.5;
      if (highlights) x += highlights / 250 * Math.max(0, x - 0.5) ** 2 * 4 * (highlights > 0 ? 0.5 : 1);
      if (shadows) x += shadows / 250 * Math.max(0, 0.5 - x) ** 2 * 4;
      table[v] = clamp(x * 255);
    }
    let out = mapped(source, (d, i) => {
      let r = table[d[i]] + warmth * 0.35, g = table[d[i + 1]], b = table[d[i + 2]] - warmth * 0.35;
      if (saturation) { const grey = 0.299 * r + 0.587 * g + 0.114 * b; r = grey + (r - grey) * more; g = grey + (g - grey) * more; b = grey + (b - grey) * more; }
      d[i] = clamp(r); d[i + 1] = clamp(g); d[i + 2] = clamp(b);
    });
    if (blur || sharpen) {
      const soft = sheet(out.width, out.height), p = pen(soft);
      p.filter = `blur(${Math.max(0.3, (blur || 30) / 100 * Math.max(out.width, out.height) / 120)}px)`;
      p.drawImage(out, 0, 0);
      if (blur) out = soft;
      if (sharpen) {
        // Sharper: each pixel pushed away from what it is when blurred.
        const edge = pen(soft).getImageData(0, 0, out.width, out.height).data, k = sharpen / 60;
        out = mapped(out, (d, i) => { for (let c = 0; c < 3; c++) d[i + c] = clamp(d[i + c] + (d[i + c] - edge[i + c]) * k); });
      }
    }
    return out;
  }

  /** How many pixels there are of each brightness, 0 to 255: [red, green, blue, all three as one]. */
  function histogram(source) {
    const small = resize(source, ...within(source.width, source.height, 320)), d = pen(small).getImageData(0, 0, small.width, small.height).data;
    const counts = [0, 1, 2, 3].map(() => new Uint32Array(256));
    for (let i = 0; i < d.length; i += 4) { counts[0][d[i]]++; counts[1][d[i + 1]]++; counts[2][d[i + 2]]++; counts[3][Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2])]++; }
    return counts;
  }

  // The looks of Photo Filter, each as a canvas filter.
  const LOOKS = { 'Original': 'none', 'Black & white': 'grayscale(1) contrast(1.1)', 'Sepia': 'sepia(.85) contrast(1.05)', 'Warm': 'sepia(.35) saturate(1.5) hue-rotate(-12deg)',
    'Cool': 'saturate(1.15) hue-rotate(18deg) brightness(1.03)', 'Vivid': 'saturate(1.9) contrast(1.15)', 'Faded': 'contrast(.8) brightness(1.12) saturate(.7)', 'Dream': 'blur(2px) saturate(1.4) brightness(1.08)' };
  const looked = (source, look) => { const c = sheet(source.width, source.height), p = pen(c); p.filter = LOOKS[look] ?? 'none'; p.drawImage(source, 0, 0); return c; };

  /** Coarser. `how`: 'mosaic' (blocks of `size` pixels), 'two colours' (black and white, dithered), 'dots' (halftone, `size` apart), 'fewer colours' (`size` levels of each). */
  function coarse(source, how, size = 8) {
    if (how === 'mosaic') {
      const small = sheet(source.width / size, source.height / size), out = sheet(source.width, source.height), p = pen(out);
      pen(small).drawImage(source, 0, 0, small.width, small.height);
      p.imageSmoothingEnabled = false; p.drawImage(small, 0, 0, out.width, out.height);
      return out;
    }
    if (how === 'fewer colours') { const levels = Math.max(2, size), step = 255 / (levels - 1); return mapped(source, (d, i) => { for (let c = 0; c < 3; c++) d[i + c] = Math.round(d[i + c] / step) * step; }); }
    const out = copy(source), p = pen(out), w = out.width, h = out.height, image = p.getImageData(0, 0, w, h), d = image.data;
    const grey = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) grey[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
    if (how === 'dots') {
      p.fillStyle = '#fff'; p.fillRect(0, 0, w, h); p.fillStyle = '#000';
      for (let y = size / 2; y < h; y += size) for (let x = size / 2; x < w; x += size) { const dark = 1 - grey[Math.floor(y) * w + Math.floor(x)] / 255; p.beginPath(); p.arc(x, y, size * 0.72 * Math.sqrt(dark), 0, 7); p.fill(); }
      return out;
    }
    // Two colours: each pixel black or white, and what that got wrong passed on to those beside and below it (Floyd and Steinberg's way).
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, now = grey[i] < 128 ? 0 : 255, wrong = grey[i] - now;
      d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = now;
      if (x + 1 < w) grey[i + 1] += wrong * 7 / 16;
      if (y + 1 < h) { if (x > 0) grey[i + w - 1] += wrong * 3 / 16; grey[i + w] += wrong * 5 / 16; if (x + 1 < w) grey[i + w + 1] += wrong / 16; }
    }
    p.putImageData(image, 0, 0);
    return out;
  }

  // What each kind of colour-blindness makes of red, green and blue (Machado, Oliveira and Fernandes' figures, at their fullest).
  const SIGHT = {
    'Protanopia (no red)': [0.152, 1.053, -0.205, 0.115, 0.786, 0.099, -0.004, -0.048, 1.052],
    'Deuteranopia (no green)': [0.367, 0.861, -0.228, 0.280, 0.673, 0.047, -0.012, 0.043, 0.969],
    'Tritanopia (no blue)': [1.256, -0.077, -0.179, -0.078, 0.931, 0.148, 0.005, 0.691, 0.304],
    'Achromatopsia (no colour)': [0.299, 0.587, 0.114, 0.299, 0.587, 0.114, 0.299, 0.587, 0.114],
  };
  const seenAs = (source, kind) => { const m = SIGHT[kind]; return m ? mapped(source, (d, i) => { const r = d[i], g = d[i + 1], b = d[i + 2]; d[i] = clamp(m[0] * r + m[1] * g + m[2] * b); d[i + 1] = clamp(m[3] * r + m[4] * g + m[5] * b); d[i + 2] = clamp(m[6] * r + m[7] * g + m[8] * b); }) : copy(source); };

  /** A picture's main colours, most of it first: [{ hex, share }]. The pixels are sorted into `count` groups of like colour, each group's middle moved to its pixels' average a few times over. */
  function palette(source, count = 6) {
    const small = resize(source, ...within(source.width, source.height, 96)), d = pen(small).getImageData(0, 0, small.width, small.height).data, n = d.length / 4;
    // (Begun from pixels spread through the picture: the same ones every time, so the same picture gives the same colours.)
    let middles = Array.from({ length: count }, (_, k) => { const i = Math.floor((k + 0.5) * n / count) * 4; return [d[i], d[i + 1], d[i + 2]]; });
    let sizes = [];
    for (let round = 0; round < 10; round++) {
      const sums = middles.map(() => [0, 0, 0, 0]);
      for (let i = 0; i < d.length; i += 4) {
        let best = 0, least = Infinity;
        middles.forEach((m, k) => { const far = (d[i] - m[0]) ** 2 + (d[i + 1] - m[1]) ** 2 + (d[i + 2] - m[2]) ** 2; if (far < least) { least = far; best = k; } });
        sums[best][0] += d[i]; sums[best][1] += d[i + 1]; sums[best][2] += d[i + 2]; sums[best][3]++;
      }
      middles = sums.map((s, k) => s[3] ? [s[0] / s[3], s[1] / s[3], s[2] / s[3]] : middles[k]);
      sizes = sums.map(s => s[3]);
    }
    const hex = m => '#' + m.map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
    // (Groups that came to the same colour are one.)
    const found = new Map();
    middles.forEach((m, k) => { if (sizes[k]) found.set(hex(m), (found.get(hex(m)) ?? 0) + sizes[k] / n); });
    return [...found].map(([colour, share]) => ({ hex: colour, share })).sort((a, b) => b.share - a.share);
  }

  /** Where two pictures differ, as a picture (the brighter, the more), and how much of it does: { canvas, share }. The second is fitted to the first. */
  function difference(a, b) {
    const other = pen(resize(b, a.width, a.height)).getImageData(0, 0, a.width, a.height).data;
    let off = 0;
    const canvas = mapped(a, (d, i) => { const by = Math.max(Math.abs(d[i] - other[i]), Math.abs(d[i + 1] - other[i + 1]), Math.abs(d[i + 2] - other[i + 2])); if (by > 8) off++; d[i] = d[i + 1] = d[i + 2] = clamp(by * 3); d[i + 3] = 255; });
    return { canvas, share: off / (a.width * a.height) };
  }

  /** Does a JPEG's or a PNG's bytes say anything of how it was made (EXIF, a place, comments)? */
  function telling(bytes) {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (bytes.length > 4 && v.getUint16(0) === 0xFFD8) {
      for (let at = 2; at + 4 < bytes.length && v.getUint8(at) === 0xFF;) { const marker = v.getUint8(at + 1); if (marker === 0xE1 || marker === 0xED || marker === 0xFE) return true; if (marker === 0xDA) break; at += 2 + v.getUint16(at + 2); }
      return false;
    }
    if (bytes.length > 8 && v.getUint32(0) === 0x89504E47) {
      for (let at = 8; at + 8 < bytes.length;) { const kind = String.fromCharCode(...bytes.subarray(at + 4, at + 8)); if (['eXIf', 'tEXt', 'iTXt', 'zTXt', 'tIME'].includes(kind)) return true; at += 12 + v.getUint32(at); }
    }
    return false;
  }

  /** Pictures on one sheet, `columns` across, each fitted into a cell `cell` pixels wide; `names`: written under each. */
  function contactSheet(pictures, { columns = 4, cell = 240, gap = 12, names = null, paper = '#ffffff' } = {}) {
    const rows = Math.ceil(pictures.length / columns), label = names ? 22 : 0, tall = Math.round(cell * 0.75);
    const out = sheet(columns * cell + (columns + 1) * gap, rows * (tall + label) + (rows + 1) * gap), p = pen(out);
    p.fillStyle = paper; p.fillRect(0, 0, out.width, out.height);
    p.fillStyle = '#333'; p.font = '13px system-ui, sans-serif'; p.textAlign = 'center';
    pictures.forEach((picture, n) => {
      const x = gap + (n % columns) * (cell + gap), y = gap + Math.floor(n / columns) * (tall + label + gap), scale = Math.min(cell / picture.width, tall / picture.height), w = picture.width * scale, h = picture.height * scale;
      p.drawImage(picture, x + (cell - w) / 2, y + (tall - h) / 2, w, h);
      if (names) p.fillText(names[n].length > 30 ? names[n].slice(0, 28) + '…' : names[n], x + cell / 2, y + tall + 16, cell);
    });
    return out;
  }

  /**
   * A PDF of pictures, a page each, the page the picture's own shape. `pages`: [{ jpeg (a JPEG file's bytes), width, height }].
   * (A PDF holds a JPEG as it is: nothing is drawn again.)
   */
  function pdf(pages) {
    const parts = [], places = [], text = s => new TextEncoder().encode(s);
    let size = 0;
    const put = bytes => { parts.push(bytes); size += bytes.length; };
    const thing = (n, body, stream) => { places[n] = size; put(text(`${n} 0 obj\n${body}\n`)); if (stream) { put(text('stream\n')); put(stream); put(text('\nendstream\n')); } put(text('endobj\n')); };
    put(text('%PDF-1.4\n%âãÏÓ\n'));
    thing(1, '<< /Type /Catalog /Pages 2 0 R >>');
    thing(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, n) => `${3 + n * 3} 0 R`).join(' ')}] >>`);
    pages.forEach((page, n) => {
      // A page is as wide as A4 at most (595 points), and as tall as its picture makes it.
      const at = 3 + n * 3, w = Math.min(595, page.width), h = Math.round(w * page.height / page.width), draw = text(`q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`);
      thing(at, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 ${at + 1} 0 R >> >> /Contents ${at + 2} 0 R >>`);
      thing(at + 1, `<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpeg.length} >>`, page.jpeg);
      thing(at + 2, `<< /Length ${draw.length} >>`, draw);
    });
    const table = size, count = 3 + pages.length * 3;
    put(text(`xref\n0 ${count}\n0000000000 65535 f \n` + places.slice(1).map(at => String(at).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`));
    const out = new Uint8Array(size);
    let at = 0;
    for (const part of parts) { out.set(part, at); at += part.length; }
    return out;
  }

  /**
   * A GIF that moves: `frames` (canvases of one size), each shown `delay` hundredths of a second, over and over.
   * A GIF has 256 colours a frame: each frame's are its commonest (told apart to 5 bits of red, green and blue),
   * and every pixel is given the nearest of them.
   */
  function gif(frames, delay = 50) {
    const w = frames[0].width, h = frames[0].height, out = [];
    const bytes = (...list) => out.push(...list), word = n => bytes(n & 255, n >> 8);
    bytes(...'GIF89a'.split('').map(c => c.charCodeAt(0))); word(w); word(h); bytes(0x70, 0, 0);
    bytes(0x21, 0xFF, 11, ...'NETSCAPE2.0'.split('').map(c => c.charCodeAt(0)), 3, 1, 0, 0, 0);         // over and over
    for (const frame of frames) {
      const d = pen(frame).getImageData(0, 0, w, h).data, seen = new Map();
      for (let i = 0; i < d.length; i += 4) { const key = (d[i] >> 3) << 10 | (d[i + 1] >> 3) << 5 | d[i + 2] >> 3; seen.set(key, (seen.get(key) ?? 0) + 1); }
      const colours = [...seen].sort((a, b) => b[1] - a[1]).slice(0, 256).map(([key]) => [(key >> 10) << 3 | 4, (key >> 5 & 31) << 3 | 4, (key & 31) << 3 | 4]);
      const place = new Map(colours.map((c, n) => [(c[0] >> 3) << 10 | (c[1] >> 3) << 5 | c[2] >> 3, n]));
      const nearest = key => {
        if (!place.has(key)) { const r = (key >> 10) << 3, g = (key >> 5 & 31) << 3, b = (key & 31) << 3; let best = 0, least = Infinity; colours.forEach((c, n) => { const far = (c[0] - r) ** 2 + (c[1] - g) ** 2 + (c[2] - b) ** 2; if (far < least) { least = far; best = n; } }); place.set(key, best); }
        return place.get(key);
      };
      const pixels = new Uint8Array(w * h);
      for (let i = 0; i < pixels.length; i++) pixels[i] = nearest((d[i * 4] >> 3) << 10 | (d[i * 4 + 1] >> 3) << 5 | d[i * 4 + 2] >> 3);
      bytes(0x21, 0xF9, 4, 0); word(delay); bytes(0, 0);
      bytes(0x2C); word(0); word(0); word(w); word(h); bytes(0x87);                                  // its own 256 colours
      for (let n = 0; n < 256; n++) bytes(...(colours[n] ?? [0, 0, 0]));
      // The pixels, packed (LZW): runs seen before are sent as one code, the codes growing from 9 bits to 12, then begun again.
      const packed = [], CLEAR = 256, END = 257;
      let holding = 0, held = 0, width = 9, next = 258, table = new Map(), run = '';
      const send = code => { holding |= code << held; held += width; while (held >= 8) { packed.push(holding & 255); holding >>= 8; held -= 8; } };
      send(CLEAR);
      for (const pixel of pixels) {
        const longer = run + ',' + pixel;
        if (run === '') run = String(pixel);
        else if (table.has(longer)) run = longer;
        else {
          send(run.includes(',') ? table.get(run) : Number(run));
          table.set(longer, next++);
          if (next > (1 << width) && width < 12) width++;
          if (next >= 4095) { send(CLEAR); table = new Map(); next = 258; width = 9; }
          run = String(pixel);
        }
      }
      send(run.includes(',') ? table.get(run) : Number(run)); send(END);
      if (held) packed.push(holding & 255);
      bytes(8);
      for (let at = 0; at < packed.length; at += 255) { const piece = packed.slice(at, at + 255); bytes(piece.length, ...piece); }
      bytes(0);
    }
    bytes(0x3B);
    return Uint8Array.from(out);
  }

  const images = { sheet, copy, crop, resize, within, encoded, adjust, histogram, looks: LOOKS, looked, coarse, sights: SIGHT, seenAs, palette, difference, telling, contactSheet, pdf, gif };
  window.noodleosImages = images;
  if (!window.noodleos?.toolkit) return;      // (there for its functions only)

  // =======================================================================
  // The windows
  // =======================================================================
  const { T, h, open } = window.noodleos.toolkit, F = window.noodleos.files;
  const natural = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true });
  const ENDING = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
  const stemOf = name => { const dot = name.lastIndexOf('.'); return dot > 0 ? name.slice(0, dot) : name; };
  /** A picture file as something to draw: read whole, and turned the way its camera held it. */
  const loaded = async url => createImageBitmap(await (await fetch(url)).blob());
  /** A name not taken in a folder: "a.png", else "a (1).png"… */
  async function free(target, dir, name) {
    const taken = new Set((await F.list(target, dir)).map(f => f.name)), dot = name.lastIndexOf('.'), stem = dot > 0 ? name.slice(0, dot) : name, ending = dot > 0 ? name.slice(dot) : '';
    for (let n = 0; ; n++) { const tried = n ? `${stem} (${n})${ending}` : name; if (!taken.has(tried)) return tried; }
  }
  /** Write a made picture beside the file it came from (or into the folder shown; or to the downloads, where there's neither). Gives its name. */
  async function kept(ui, origin, name, blob) {
    const here = origin?.target && origin.path ? { targetId: origin.target, path: F.parent(origin.path) } : ui.folder();
    if (!here) { h('a', { href: URL.createObjectURL(blob), download: name }).click(); ui.notify(T('Saved "{name}" to your downloads.', { name })); return name; }
    const made = await free(here.targetId, here.path, name);
    await F.write(here.targetId, F.join(here.path, made), blob);
    ui.notify(T('Saved "{name}".', { name: made }));
    ui.refresh();
    return made;
  }
  let asked = null;        // the file a menu entry asked the next window opened to work on
  const openIn = name => (file, ui) => { asked = { path: file.filePath, name: file.fileName, mime: file.mimeType, target: file.targetId, url: file.url }; ui.spawn(name); };
  const slide = (label, key, min, max, step = 1) => ({ label, key, min, max, step });

  /**
   * A window that works on one picture. `make({ get, set, ui })` gives:
   *   controls         what's under the picture: sliders (`slide`) and elements
   *   render(p, s)     the picture made of `p` with the settings `s`
   *   shown?(p, s)     what the window shows, where that isn't what it makes (Crop shows the whole, with a frame on it)
   *   stage?(canvas)   to hear the pointer on the picture shown
   *   suffix(s), type?(s), quality?(s)    how the copy is named and written
   */
  const tool = (name, icon, description, defaults, size, make, menu) => window.noodleos.registerPlugin({
    name, icon, description,
    desktop: { group: 'Images' },
    contextMenu: menu ? [{ mime: 'image', label: T(menu), script: openIn(name) }] : [],
    node: {
      inputs: [{ name: 'picture', accepts: ['file'] }],
      output: { produces: 'file' },
      run(inputs, output, ui) {
        const { win, body } = open(ui, T(name), size[0], size[1]);
        const settings = win.state('set', defaults), from = win.state('from', null);
        const get = () => ({ ...defaults, ...settings.get() }), set = change => { settings.set({ ...get(), ...change }); changed(); };
        const made = make({ get, set, ui });
        const shown = h('canvas', { class: 'images-shown', style: 'max-width:100%; max-height:100%; border-radius:6px; touch-action:none' });
        const hint = h('div', { class: 'tl-muted', style: 'text-align:center; padding:0 24px' }, T('Cable a picture here, or choose "{menu}" in a picture\'s menu.', { menu: T(menu ?? name) }));
        const stage = h('div', { class: 'tl-grow tl-card', style: 'display:grid; place-items:center; overflow:hidden; padding:8px; min-height:0' }, hint);
        const says = h('span', { class: 'tl-muted tl-grow images-says' });
        const save = h('button', { class: 'btn btn-sm btn-accent', disabled: true }, h('i', { class: 'bx bx-save' }), ' ', T('Save a copy'));
        let source = null, small = null, origin = null, called = 'picture', sent = '', drawing = 0, passing = 0;
        const sliders = [];
        const controls = made.controls.map(c => {
          if (c instanceof Node) return c;
          const range = h('input', { type: 'range', min: c.min, max: c.max, step: c.step, 'data-key': c.key, 'aria-label': T(c.label), style: 'flex:1; min-width:0' }), value = h('span', { class: 'tl-muted', style: 'width:38px; text-align:right; font-variant-numeric:tabular-nums' });
          range.oninput = () => set({ [c.key]: Number(range.value) });
          sliders.push({ range, value, key: c.key });
          return h('label', { class: 'tl-row', style: 'flex-wrap:nowrap; gap:8px' }, h('span', { class: 'tl-muted', style: 'width:84px' }, T(c.label)), range, value);
        });
        const naming = () => { const s = get(), type = made.type?.(s) ?? 'image/png'; return { type, quality: made.quality?.(s) ?? 0.92, name: `${stemOf(called)} (${made.suffix(s)}).${ENDING[type]}` }; };
        /** What it's set to, shown: at once on a small copy of the picture, and a moment later made in full and passed on. */
        function changed() {
          for (const s of sliders) { if (document.activeElement !== s.range) s.range.value = get()[s.key]; s.value.textContent = get()[s.key]; }
          made.sync?.(get());
          if (!source) return;
          clearTimeout(drawing);
          drawing = setTimeout(async () => {
            const picture = await (made.shown ?? made.render)(small, get());
            shown.width = picture.width; shown.height = picture.height;
            shown.getContext('2d').drawImage(picture, 0, 0);
          }, 30);
          clearTimeout(passing);
          passing = setTimeout(async () => {
            const { type, quality, name: itsName } = naming(), full = await made.render(source, get()), blob = await encoded(full, type, quality);
            says.textContent = `${full.width} × ${full.height} · ${F.size(blob.size)}`; says.dataset.width = full.width; says.dataset.height = full.height; says.dataset.bytes = blob.size;
            if (sent) URL.revokeObjectURL(sent);
            sent = URL.createObjectURL(blob);
            output.emit({ kind: 'file', value: { name: itsName, mime: type, url: sent, origin } });
          }, 350);
        }
        async function take(file) {
          try {
            // Where a copy goes: beside the file this picture is, or (made by a window before this one) the file that one came from.
            // (And what it's called: after the picture as it arrived, so a chain's copy says all that was done, "a (cropped) (sepia)".)
            origin = file.origin ?? (file.target && file.path ? { target: file.target, path: file.path } : null);
            called = file.name;
            source = await loaded(file.url);
            small = resize(source, ...within(source.width, source.height, 900));
            stage.replaceChildren(shown);
            save.disabled = false;
            if (file.target && file.path) from.set({ path: file.path, name: file.name, target: file.target, mime: file.mime });
            changed();
          } catch (e) { ui.notify(T("{name}: that picture couldn't be read ({why})", { name: T(name), why: e.message }), 'error'); }
        }
        save.onclick = async () => {
          save.disabled = true;
          try { const { type, quality, name: itsName } = naming(); await kept(ui, origin, itsName, await encoded(await made.render(source, get()), type, quality)); }
          catch (e) { ui.notify(T("That couldn't be saved: {why}", { why: e.message }), 'error'); }
          save.disabled = false;
        };
        made.stage?.(shown);
        inputs.on('picture', async data => { if (!data.value.mime?.startsWith('image')) { ui.notify(T('{name} takes pictures only.', { name: T(name) }), 'error'); return null; } await take(data.value); return null; });
        settings.subscribe(changed);
        body.append(stage, ...controls, h('div', { class: 'tl-row' }, says, h('button', { class: 'btn btn-sm', onclick: () => { settings.set(defaults); changed(); } }, T('Reset')), save));
        changed();
        win.show();
        // The picture a menu entry asked for; or the one it had when it was last open.
        const want = asked ?? (from.get() && { ...from.get(), url: F.url(from.get().target, from.get().path) });
        asked = null;
        if (want) take(want);
      },
    },
  });
  const choice = (label, options, get, set) => {
    const select = h('select', { 'aria-label': T(label) }, ...options.map(o => h('option', { value: o }, T(o))));
    select.onchange = () => set(select.value);
    return { row: h('label', { class: 'tl-row', style: 'flex-wrap:nowrap; gap:8px' }, h('span', { class: 'tl-muted', style: 'width:84px' }, T(label)), select), sync: () => { select.value = get(); } };
  };

  // ---- Crop and rotate ----------------------------------------------------
  const SHAPES = { 'Any shape': 0, '1 : 1': 1, '4 : 3': 4 / 3, '3 : 2': 3 / 2, '16 : 9': 16 / 9, '3 : 4': 3 / 4, '2 : 3': 2 / 3 };
  tool('Crop and rotate', 'bx-crop', 'Keep a part of a picture: drag a frame on it, in a shape you choose. Turn it by quarters, flip it, straighten a horizon.',
    { box: [0, 0, 1, 1], turns: 0, flip: false, tilt: 0, shape: 'Any shape' }, [560, 560], ({ get, set }) => {
      const shape = choice('Shape', Object.keys(SHAPES), () => get().shape, v => set({ shape: v, box: [0, 0, 1, 1] }));
      const turn = (icon, label, change) => h('button', { class: 'btn btn-sm', title: T(label), 'aria-label': T(label), onclick: () => set(change()) }, h('i', { class: 'bx ' + icon }));
      return {
        controls: [shape.row, slide('Straighten', 'tilt', -15, 15, 0.5),
          h('div', { class: 'tl-row' }, turn('bx-rotate-left', 'Turn left', () => ({ turns: get().turns + 3, box: [0, 0, 1, 1] })), turn('bx-rotate-right', 'Turn right', () => ({ turns: get().turns + 1, box: [0, 0, 1, 1] })),
            turn('bx-reflect-vertical', 'Flip', () => ({ flip: !get().flip })), h('span', { class: 'tl-muted' }, T('Drag on the picture to frame what to keep.')))],
        sync: shape.sync,
        render: (p, s) => crop(p, s),
        // The whole picture as it's turned, with what's outside the frame dimmed.
        shown(p, s) {
          const whole = crop(p, { ...s, box: [0, 0, 1, 1] }), q = whole.getContext('2d'), [x, y, w, t] = s.box;
          q.fillStyle = 'rgba(0, 0, 0, 0.55)';
          q.beginPath(); q.rect(0, 0, whole.width, whole.height); q.rect(x * whole.width, y * whole.height, w * whole.width, t * whole.height); q.fill('evenodd');
          q.strokeStyle = '#fff'; q.lineWidth = 2; q.strokeRect(x * whole.width, y * whole.height, w * whole.width, t * whole.height);
          return whole;
        },
        stage(canvas) {
          let start = null;
          const at = e => { const r = canvas.getBoundingClientRect(); return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))]; };
          const frame = e => {
            const [x, y] = at(e), wide = SHAPES[get().shape] * canvas.height / canvas.width;
            let w = Math.abs(x - start[0]), t = Math.abs(y - start[1]);
            // (In a shape: as tall as that shape makes what's been dragged across, within the picture.)
            if (wide) { t = w / wide; if (t > 1) { t = 1; w = wide; } }
            const left = x < start[0] ? Math.max(0, start[0] - w) : start[0], top = y < start[1] ? Math.max(0, start[1] - t) : start[1];
            set({ box: [left, top, Math.min(w, 1 - left), Math.min(t, 1 - top)] });
          };
          canvas.style.cursor = 'crosshair';
          canvas.addEventListener('pointerdown', e => { canvas.setPointerCapture(e.pointerId); start = at(e); });
          canvas.addEventListener('pointermove', e => { if (start) frame(e); });
          canvas.addEventListener('pointerup', e => { if (start) { frame(e); if (get().box[2] < 0.02 || get().box[3] < 0.02) set({ box: [0, 0, 1, 1] }); start = null; } });
        },
        suffix: () => 'cropped',
      };
    }, 'Crop and rotate');

  // ---- Resize and convert -------------------------------------------------
  const KINDS = { PNG: 'image/png', JPEG: 'image/jpeg', WebP: 'image/webp' };
  tool('Resize and convert', 'bx-expand-alt', 'Make a picture smaller or larger, and write it as another kind of file: PNG, JPEG or WebP, as heavy or as light as you set. It says what the copy will weigh.',
    { percent: 100, kind: 'JPEG', quality: 85 }, [480, 520], ({ get, set }) => {
      const kind = choice('Kind', Object.keys(KINDS), () => get().kind, v => set({ kind: v }));
      return { controls: [slide('Size, %', 'percent', 5, 200, 1), kind.row, slide('Quality', 'quality', 10, 100, 1)], sync: kind.sync,
        render: (p, s) => resize(p, p.width * s.percent / 100, p.height * s.percent / 100),
        suffix: s => s.percent === 100 ? s.kind.toLowerCase() : `${s.percent}%`, type: s => KINDS[s.kind], quality: s => s.quality / 100 };
    }, 'Resize and convert');

  // ---- Adjust -------------------------------------------------------------
  tool('Adjust', 'bx-slider-alt', 'A picture\'s light and colour: brighter or darker, harder or softer, its bright and dark parts each by themselves, warmer or cooler, more or less coloured, sharper or blurred. Its histogram shows what\'s lost at either end.',
    { exposure: 0, contrast: 0, highlights: 0, shadows: 0, warmth: 0, saturation: 0, sharpen: 0, blur: 0 }, [520, 680], () => {
      const graph = h('canvas', { class: 'images-histogram', width: 256, height: 48, style: 'width:100%; height:48px; border-radius:6px; background:var(--background2)' });
      return {
        controls: [graph, slide('Exposure', 'exposure', -100, 100), slide('Contrast', 'contrast', -100, 100), slide('Highlights', 'highlights', -100, 100), slide('Shadows', 'shadows', -100, 100),
          slide('Warmth', 'warmth', -100, 100), slide('Colour', 'saturation', -100, 100), slide('Sharpen', 'sharpen', 0, 100), slide('Blur', 'blur', 0, 100)],
        render(p, s) {
          const out = adjust(p, s);
          if (p.width <= 900) {
            // (Under the small copy: how much of the picture is at each brightness. A pile at either end is what's gone to black or white.)
            const counts = histogram(out)[3], most = Math.max(...counts.slice(2, 254), 1), q = graph.getContext('2d');
            q.clearRect(0, 0, 256, 48); q.fillStyle = '#8a9399';
            for (let v = 0; v < 256; v++) { const tall = Math.min(48, counts[v] / most * 46); q.fillRect(v, 48 - tall, 1, tall); }
          }
          return out;
        },
        suffix: () => 'adjusted',
      };
    }, 'Adjust');

  // ---- Photo Filter -------------------------------------------------------
  tool('Photo Filter', 'bx-image-alt', 'Give a picture a look: black and white, sepia, warm, cool, vivid, faded, dreamy.', { look: 'Original' }, [480, 480], ({ get, set }) => {
    const buttons = Object.keys(LOOKS).map(name => h('button', { class: 'btn btn-sm', 'data-look': name, onclick: () => set({ look: name }) }, T(name)));
    return { controls: [h('div', { class: 'tl-row' }, ...buttons)], sync: s => buttons.forEach(b => b.classList.toggle('btn-accent', b.dataset.look === s.look)),
      render: (p, s) => looked(p, s.look), suffix: s => s.look.toLowerCase() };
  });

  // ---- Pixelate and dither ------------------------------------------------
  tool('Pixelate and dither', 'bx-grid-small', 'A picture made coarser: a mosaic of blocks, two colours only, dots like newsprint, or a few levels of each colour.', { how: 'mosaic', size: 12 }, [480, 520], ({ get, set }) => {
    const how = choice('Way', ['mosaic', 'two colours', 'dots', 'fewer colours'], () => get().how, v => set({ how: v }));
    return { controls: [how.row, slide('Coarseness', 'size', 2, 48)], sync: how.sync, render: (p, s) => coarse(p, s.how, s.how === 'fewer colours' ? Math.max(2, Math.round(10 - s.size / 6)) : s.size), suffix: s => s.how };
  });

  // ---- Colour-blindness ---------------------------------------------------
  tool('Colour-blindness', 'bx-low-vision', 'A picture as it\'s seen with each common kind of colour-blindness: to check that a chart, a map or a design can still be read.', { kind: Object.keys(SIGHT)[1] }, [480, 500], ({ get, set }) => {
    const kind = choice('Seen with', Object.keys(SIGHT), () => get().kind, v => set({ kind: v }));
    return { controls: [kind.row], sync: kind.sync, render: (p, s) => seenAs(p, s.kind), suffix: s => s.kind.split(' ')[0].toLowerCase() };
  });

  // ---- Strip metadata -----------------------------------------------------
  tool('Strip metadata', 'bx-shield-quarter', 'A copy of a picture that says nothing of the camera it was taken with, when, or where: drawn again from its pixels, and written without the rest. For before it\'s shared.', { kind: 'JPEG' }, [460, 460], ({ get, set }) => {
    const kind = choice('Kind', ['JPEG', 'PNG'], () => get().kind, v => set({ kind: v }));
    return { controls: [kind.row, h('div', { class: 'tl-muted' }, T('The copy holds the pixels only: no camera, no date, no place.'))], sync: kind.sync, render: p => copy(p), suffix: () => 'no metadata', type: s => KINDS[s.kind], quality: () => 0.95 };
  }, 'Strip metadata');

  // ---- Annotate -----------------------------------------------------------
  const INKS = ['#e5484d', '#e8871e', '#22a06b', '#3b82f6', '#111111', '#ffffff'];
  tool('Annotate', 'bx-edit', 'Mark a picture up: arrows, boxes and words on it, and parts blurred out so they can\'t be read. Drag on the picture; the last mark can be taken back.', { marks: [], kind: 'arrow', ink: INKS[0] }, [600, 600], ({ get, set }) => {
    const kinds = [['arrow', 'bx-right-top-arrow-circle', 'Arrow'], ['box', 'bx-rectangle', 'Box'], ['text', 'bx-text', 'Words'], ['blur', 'bx-hide', 'Blur out']];
    const buttons = kinds.map(([kind, icon, label]) => h('button', { class: 'btn btn-sm', 'data-kind': kind, title: T(label), onclick: () => set({ kind }) }, h('i', { class: 'bx ' + icon }), ' ', T(label)));
    const inks = INKS.map(ink => h('button', { 'aria-label': ink, 'data-ink': ink, style: `width:20px; height:20px; padding:0; border-radius:50%; cursor:pointer; background:${ink}; border:2px solid transparent; outline:1px solid var(--border)`, onclick: () => set({ ink }) }));
    let drawn = null;        // the mark being dragged out
    /** The marks drawn on a picture: where each is, is in parts of its width and height, so they fall in the same place at any size. */
    const marked = (p, marks) => {
      const out = copy(p), q = out.getContext('2d'), w = out.width, t = out.height, thick = Math.max(2, Math.round(Math.max(w, t) / 220));
      for (const m of marks) {
        const [x1, y1, x2, y2] = [m.a[0] * w, m.a[1] * t, m.b[0] * w, m.b[1] * t], left = Math.min(x1, x2), top = Math.min(y1, y2), wide = Math.abs(x2 - x1), tall = Math.abs(y2 - y1);
        q.strokeStyle = q.fillStyle = m.ink; q.lineWidth = thick; q.lineCap = q.lineJoin = 'round';
        if (m.kind === 'box') q.strokeRect(left, top, wide, tall);
        else if (m.kind === 'blur') { if (wide >= 2 && tall >= 2) { const part = sheet(wide, tall); part.getContext('2d').drawImage(p, left / w * p.width, top / t * p.height, wide / w * p.width, tall / t * p.height, 0, 0, part.width, part.height); q.drawImage(coarse(part, 'mosaic', Math.max(6, Math.round(Math.max(w, t) / 60))), left, top); } }
        else if (m.kind === 'text') { q.font = `600 ${Math.max(14, Math.round(t / 22))}px system-ui, sans-serif`; q.textBaseline = 'top'; q.lineWidth = thick * 2; q.strokeStyle = m.ink === '#ffffff' ? '#000' : '#fff'; q.strokeText(m.text, x1, y1); q.fillText(m.text, x1, y1); }
        else {
          const angle = Math.atan2(y2 - y1, x2 - x1), head = thick * 5;
          q.beginPath(); q.moveTo(x1, y1); q.lineTo(x2, y2); q.stroke();
          q.beginPath(); q.moveTo(x2, y2); q.lineTo(x2 - head * Math.cos(angle - 0.45), y2 - head * Math.sin(angle - 0.45)); q.lineTo(x2 - head * Math.cos(angle + 0.45), y2 - head * Math.sin(angle + 0.45)); q.closePath(); q.fill();
        }
      }
      return out;
    };
    return {
      controls: [h('div', { class: 'tl-row' }, ...buttons), h('div', { class: 'tl-row', style: 'gap:6px' }, ...inks, h('span', { class: 'tl-grow' }),
        h('button', { class: 'btn btn-sm', onclick: () => set({ marks: get().marks.slice(0, -1) }) }, h('i', { class: 'bx bx-undo' }), ' ', T('Take back')))],
      sync(s) { buttons.forEach(b => b.classList.toggle('btn-accent', b.dataset.kind === s.kind)); inks.forEach(b => { b.style.borderColor = b.dataset.ink === s.ink ? 'var(--primary)' : 'transparent'; }); },
      render: (p, s) => marked(p, s.marks),
      shown: (p, s) => marked(p, drawn ? [...s.marks, drawn] : s.marks),
      stage(canvas) {
        const at = e => { const r = canvas.getBoundingClientRect(); return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))]; };
        canvas.style.cursor = 'crosshair';
        canvas.addEventListener('pointerdown', e => {
          const s = get();
          if (s.kind === 'text') { const text = prompt(T('The words:')); if (text?.trim()) set({ marks: [...s.marks, { kind: 'text', a: at(e), b: at(e), ink: s.ink, text: text.trim() }] }); return; }
          canvas.setPointerCapture(e.pointerId);
          drawn = { kind: s.kind, a: at(e), b: at(e), ink: s.ink };
        });
        canvas.addEventListener('pointermove', e => { if (drawn) { drawn.b = at(e); set({}); } });
        canvas.addEventListener('pointerup', () => { if (drawn) { const mark = drawn; drawn = null; set({ marks: [...get().marks, mark] }); } });
      },
      suffix: () => 'marked',
    };
  }, 'Annotate');

  // ---- Palette ------------------------------------------------------------
  window.noodleos.registerPlugin({
    name: 'Palette',
    icon: 'bx-palette',
    description: 'A picture\'s main colours, most of it first, each with its code to copy. Its output is the colours, for a window that takes them.',
    desktop: { group: 'Images' },
    contextMenu: [{ mime: 'image', label: T('Palette'), script: openIn('Palette') }],
    node: {
      inputs: [{ name: 'picture', accepts: ['file'] }],
      output: { produces: 'json', type: 'images.palette' },
      run(inputs, output, ui) {
        const { win, body } = open(ui, T('Palette'), 320, 380);
        const count = win.state('count', 6), from = win.state('from', null);
        const rows = h('div', { class: 'tl-grow', style: 'display:flex; flex-direction:column; gap:6px; overflow:auto' }, h('div', { class: 'tl-muted' }, T('Cable a picture here, or choose "Palette" in a picture\'s menu.')));
        let source = null;
        const show = () => {
          if (!source) return;
          const colours = palette(source, count.get());
          rows.replaceChildren(...colours.map(c => h('div', { class: 'tl-row', 'data-colour': c.hex, style: 'flex-wrap:nowrap; gap:10px; cursor:pointer', title: T('Copy'), onclick: () => { navigator.clipboard?.writeText(c.hex); ui.notify(T('Copied {hex}', { hex: c.hex })); } },
            h('span', { style: `flex:none; width:44px; height:30px; border-radius:6px; border:1px solid var(--border); background:${c.hex}` }), h('code', { class: 'tl-mono tl-grow' }, c.hex), h('span', { class: 'tl-muted' }, Math.round(c.share * 100) + '%'))));
          output.emit({ kind: 'json', value: colours });
        };
        const take = async file => { try { source = await loaded(file.url); if (file.target && file.path) from.set({ path: file.path, name: file.name, target: file.target }); show(); } catch (e) { ui.notify(T("Palette: that picture couldn't be read ({why})", { why: e.message }), 'error'); } };
        const many = h('input', { type: 'range', min: 2, max: 12, value: count.get(), 'aria-label': T('How many'), style: 'flex:1' });
        many.oninput = () => { count.set(Number(many.value)); show(); };
        count.subscribe(() => { many.value = count.get(); show(); });
        inputs.on('picture', async data => { if (data.value.mime?.startsWith('image')) await take(data.value); return null; });
        body.append(rows, h('label', { class: 'tl-row', style: 'flex-wrap:nowrap' }, h('span', { class: 'tl-muted' }, T('How many')), many));
        win.show();
        const want = asked ?? (from.get() && { ...from.get(), url: F.url(from.get().target, from.get().path) });
        asked = null;
        if (want) take(want);
      },
    },
  });

  // ---- Compare ------------------------------------------------------------
  window.noodleos.registerPlugin({
    name: 'Compare',
    icon: 'bx-git-compare',
    description: 'Two pictures, one over the other: a line you slide between them, or what differs lit up, and how much of the picture that is. Cable a picture into each input.',
    desktop: { group: 'Images' },
    node: {
      inputs: [{ name: 'first', accepts: ['file'] }, { name: 'second', accepts: ['file'] }],
      run(inputs, _output, ui) {
        const { win, body } = open(ui, T('Compare'), 560, 520);
        const view = win.state('view', { at: 50, differ: false });
        const shown = h('canvas', { class: 'images-shown', style: 'max-width:100%; max-height:100%; border-radius:6px' });
        const stage = h('div', { class: 'tl-grow tl-card', style: 'display:grid; place-items:center; overflow:hidden; padding:8px; min-height:0' }, h('div', { class: 'tl-muted' }, T('Cable a picture into each of the two inputs.')));
        const says = h('span', { class: 'tl-muted tl-grow images-says' });
        const pictures = [null, null];
        const show = () => {
          const [a, b] = pictures;
          if (!a || !b) return;
          if (!shown.isConnected) stage.replaceChildren(shown);
          const first = resize(a, ...within(a.width, a.height, 900)), q = shown.getContext('2d');
          shown.width = first.width; shown.height = first.height;
          const found = difference(first, b);
          says.textContent = found.share ? T('{n}% of it differs', { n: (found.share * 100).toFixed(1) }) : T('They are the same.');
          says.dataset.differs = found.share.toFixed(4);
          if (view.get().differ) { q.drawImage(found.canvas, 0, 0); return; }
          // The first to the left of the line, the second to its right.
          const line = Math.round(first.width * view.get().at / 100);
          q.drawImage(resize(b, first.width, first.height), 0, 0);
          q.drawImage(first, 0, 0, line, first.height, 0, 0, line, first.height);
          q.fillStyle = '#fff'; q.fillRect(line - 1, 0, 2, first.height);
        };
        const at = h('input', { type: 'range', min: 0, max: 100, value: view.get().at, 'aria-label': T('Where the line is'), style: 'flex:1' });
        at.oninput = () => { view.set({ ...view.get(), at: Number(at.value) }); show(); };
        const differ = h('button', { class: 'btn btn-sm', onclick: () => { view.set({ ...view.get(), differ: !view.get().differ }); show(); } }, T('What differs'));
        view.subscribe(() => { at.value = view.get().at; differ.classList.toggle('btn-accent', view.get().differ); show(); });
        ['first', 'second'].forEach((name, n) => inputs.on(name, async data => { if (data.value.mime?.startsWith('image')) { try { pictures[n] = await loaded(data.value.url); show(); } catch (e) { ui.notify(e.message, 'error'); } } return null; }));
        body.append(stage, h('div', { class: 'tl-row', style: 'flex-wrap:nowrap' }, at, differ), h('div', { class: 'tl-row' }, says));
        win.show();
      },
    },
  });

  // ---- Many pictures at once ----------------------------------------------
  /** The pictures a window of many is to work on: those selected in the folder, or all of the folder's. */
  async function gathered(folder, ui) {
    const chosen = new Set(ui.selectedFiles()), all = (await F.list(folder.targetId, folder.path)).filter(f => !f.dir && f.mime.startsWith('image')).sort(natural);
    const picked = all.filter(f => chosen.has(f.path));
    return picked.length ? picked : all;
  }
  /**
   * A window that makes something of many pictures. It's opened on the folder the file view shows ("Images: …" in an
   * empty spot's menu, or its icon while a folder is shown). `options`: its sliders and choices, by name;
   * `go({ files, read, set, folder, tell })` does it, and gives what to say when it's done.
   */
  const many = (name, icon, description, menu, defaults, controls, go) => {
    let opened = null;
    window.noodleos.registerPlugin({
      name, icon, description,
      contextMenu: [{ mime: '', label: T(menu), script: (folder, ui) => { opened = folder.targetId ? { targetId: folder.targetId, path: folder.filePath, name: folder.fileName } : null; run(ui); } }],
      desktop: { group: 'Images', run: ui => { opened = ui.folder(); run(ui); } },
    });
    async function run(ui) {
      const folder = opened;
      if (!folder) { ui.notify(T('{name}: open a folder of pictures in the file view first.', { name: T(name) }), 'error'); return; }
      const { win, body } = open(ui, T(name), 380, 150 + controls.length * 40);
      const set = { ...defaults }, files = await gathered(folder, ui);
      const says = h('div', { class: 'tl-muted many-says', style: 'min-height:38px' }, files.length ? T('{n} pictures of "{folder}".', { n: files.length, folder: folder.name || T('the top') }) : T('No pictures in this folder.'));
      const start = h('button', { class: 'btn btn-accent', disabled: !files.length }, T('Make it'));
      const rows = controls.map(c => {
        const input = c.options ? h('select', { 'data-key': c.key, 'aria-label': T(c.label) }, ...c.options.map(o => h('option', { value: o }, T(String(o)))))
          : h('input', { type: c.text !== undefined ? 'text' : 'number', min: c.min, max: c.max, 'data-key': c.key, 'aria-label': T(c.label), placeholder: c.text ?? '', style: c.text !== undefined ? 'flex:1' : 'width:90px' });
        input.value = set[c.key];
        input.onchange = () => { set[c.key] = c.options || c.text !== undefined ? input.value : Number(input.value); };
        return h('label', { class: 'tl-row', style: 'flex-wrap:nowrap; gap:8px' }, h('span', { class: 'tl-muted', style: 'width:120px' }, T(c.label)), input);
      });
      start.onclick = async () => {
        start.disabled = true;
        try {
          says.textContent = await go({ files, set, folder, ui, read: f => loaded(F.url(folder.targetId, f.path)), tell: words => { says.textContent = words; } });
          says.dataset.done = 'true';
          ui.refresh();
        } catch (e) { says.textContent = T("It couldn't be made: {why}", { why: e.message }); says.style.color = 'var(--danger)'; }
        start.disabled = false;
      };
      body.append(...rows, h('div', { class: 'tl-grow' }), says, h('div', { class: 'tl-row' }, h('span', { class: 'tl-grow' }), start));
      win.show();
    }
  };
  /** Write a made file into the folder, under a name that isn't taken. */
  const written = async (folder, name, bytes) => { const made = await free(folder.targetId, folder.path, name); await F.write(folder.targetId, F.join(folder.path, made), bytes); return made; };

  many('Batch', 'bx-layer', 'Many pictures at once: each made to fit a size, written as one kind of file (which leaves out what the camera wrote of itself), with words across its corner if you want. The copies go into a folder of their own; the pictures are left as they are.',
    'Images: batch…', { most: 1600, kind: 'JPEG', quality: 85, mark: '', into: 'resized' },
    [{ label: 'Longest side, px', key: 'most', min: 16, max: 20000 }, { label: 'Kind', key: 'kind', options: Object.keys(KINDS) }, { label: 'Quality', key: 'quality', min: 10, max: 100 },
      { label: 'Words on each', key: 'mark', text: 'none' }, { label: 'Into the folder', key: 'into', text: 'resized' }],
    async ({ files, set, folder, read, tell }) => {
      const into = (set.into || 'resized').replace(/[\/\\]/g, ' ').trim(), dir = F.join(folder.path, into);
      await F.folder(folder.targetId, dir);
      let done = 0, before = 0, after = 0;
      for (const f of files) {
        tell(T('{n} of {all}: {name}', { n: done + 1, all: files.length, name: f.name }));
        const picture = await read(f), out = resize(picture, ...within(picture.width, picture.height, set.most));
        if (set.mark) {
          const q = out.getContext('2d'), size = Math.max(12, Math.round(out.width / 40));
          q.font = `600 ${size}px system-ui, sans-serif`; q.textAlign = 'right'; q.textBaseline = 'bottom'; q.lineWidth = size / 6; q.strokeStyle = 'rgba(0, 0, 0, 0.6)'; q.fillStyle = 'rgba(255, 255, 255, 0.9)';
          q.strokeText(set.mark, out.width - size / 2, out.height - size / 2); q.fillText(set.mark, out.width - size / 2, out.height - size / 2);
        }
        const blob = await encoded(out, KINDS[set.kind], set.quality / 100);
        await F.write(folder.targetId, F.join(dir, `${stemOf(f.name)}.${ENDING[KINDS[set.kind]]}`), blob);
        before += f.size ?? 0; after += blob.size; done++;
      }
      return T('{n} pictures in "{into}": {after}, from {before}.', { n: done, into, after: F.size(after), before: F.size(before) });
    });

  many('Contact sheet', 'bx-grid-alt', 'Many pictures on one sheet, in rows, each with its name under it: to see a folder at a glance, or to print.',
    'Images: contact sheet', { columns: 4, cell: 240, names: 'yes' },
    [{ label: 'Across', key: 'columns', min: 1, max: 12 }, { label: 'Each, px wide', key: 'cell', min: 60, max: 800 }, { label: 'Names under them', key: 'names', options: ['yes', 'no'] }],
    async ({ files, set, folder, read, tell }) => {
      const pictures = [];
      for (const f of files) { tell(T('Reading {name}…', { name: f.name })); const p = await read(f); pictures.push(resize(p, ...within(p.width, p.height, set.cell * 2))); }
      const made = await written(folder, 'contact sheet.jpg', await encoded(contactSheet(pictures, { columns: set.columns, cell: set.cell, names: set.names === 'yes' ? files.map(f => f.name) : null }), 'image/jpeg', 0.9));
      return T('Made "{name}" of {n} pictures.', { name: made, n: files.length });
    });

  many('Photos to PDF', 'bxs-file-pdf', 'Many pictures as the pages of one PDF, a page each, in the order of their names: scans and receipts made into a document.',
    'Images: to a PDF', { most: 2000, quality: 85, name: 'pictures' },
    [{ label: 'Longest side, px', key: 'most', min: 200, max: 6000 }, { label: 'Quality', key: 'quality', min: 10, max: 100 }, { label: 'Its name', key: 'name', text: 'pictures' }],
    async ({ files, set, folder, read, tell }) => {
      const pages = [];
      for (const f of files) {
        tell(T('Page {n} of {all}…', { n: pages.length + 1, all: files.length }));
        const p = await read(f), page = resize(p, ...within(p.width, p.height, set.most)), white = sheet(page.width, page.height), q = white.getContext('2d');
        q.fillStyle = '#fff'; q.fillRect(0, 0, white.width, white.height); q.drawImage(page, 0, 0);          // (a JPEG has no see-through: what was, is white)
        pages.push({ jpeg: new Uint8Array(await (await encoded(white, 'image/jpeg', set.quality / 100)).arrayBuffer()), width: white.width, height: white.height });
      }
      const made = await written(folder, `${(set.name || 'pictures').replace(/[\/\\]/g, ' ')}.pdf`, pdf(pages));
      return T('Made "{name}" of {n} pages.', { name: made, n: pages.length });
    });

  many('GIF maker', 'bx-movie-play', 'Many pictures as the frames of one that moves, in the order of their names, over and over. Each is fitted to the first one\'s shape.',
    'Images: to a GIF', { most: 480, seconds: 0.5, name: 'animation' },
    [{ label: 'Longest side, px', key: 'most', min: 16, max: 1200 }, { label: 'Seconds a frame', key: 'seconds', min: 0.02, max: 10 }, { label: 'Its name', key: 'name', text: 'animation' }],
    async ({ files, set, folder, read, tell }) => {
      const frames = [];
      let size = null;
      for (const f of files) {
        tell(T('Frame {n} of {all}…', { n: frames.length + 1, all: files.length }));
        const p = await read(f);
        size ??= within(p.width, p.height, set.most);
        // Fitted into the first one's shape, on white, in its middle.
        const frame = sheet(size[0], size[1]), q = frame.getContext('2d'), scale = Math.min(size[0] / p.width, size[1] / p.height);
        q.fillStyle = '#fff'; q.fillRect(0, 0, size[0], size[1]);
        q.drawImage(p, (size[0] - p.width * scale) / 2, (size[1] - p.height * scale) / 2, p.width * scale, p.height * scale);
        frames.push(frame);
      }
      tell(T('Writing it…'));
      const made = await written(folder, `${(set.name || 'animation').replace(/[\/\\]/g, ' ')}.gif`, gif(frames, Math.max(2, Math.round(set.seconds * 100))));
      return T('Made "{name}" of {n} frames.', { name: made, n: frames.length });
    });
})();
