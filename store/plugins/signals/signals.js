// Things said as sound, and heard back from it.
//
//   Touch-tone pad / reader     the two-tone keys of a telephone (DTMF)
//   Morse keyer / reader        dots and dashes of a 600 Hz tone
//   Modem sender / receiver     any text as two tones (1200 and 2200 Hz, 100
//                               bits a second, a start and a stop bit a byte)
//   Slow-scan sender / receiver a picture as a tone that rises with each
//                               pixel's brightness, line after line, in the
//                               manner of amateur radio's slow-scan TV (not
//                               one of its standard modes: 64 × 48, ten
//                               seconds a picture)
//
// A sender's output is a sound's signal: into a Speaker to hear it, into a
// reader to have it back, through Signal filters to see how much it stands.
// Over the air too: a Speaker here, a Microphone on another machine.
//
// over samples (the first half of this file), there without the page as
// `noodleosSignalCodes`, for tests.
(() => {
  // =======================================================================
  // The codes
  // =======================================================================
  const TAU = 2 * Math.PI;
  /** How much of one frequency there is in `n` samples from `from`: about its amplitude, squared. */
  const tone = (x, from, n, freq, rate) => {
    const k = 2 * Math.cos(TAU * freq / rate);
    let a = 0, b = 0;
    for (let i = from; i < from + n; i++) { const t = x[i] + k * a - b; b = a; a = t; }
    return (a * a + b * b - k * a * b) / (n * n / 4);
  };
  /** Samples taken in as they come, handed on in blocks of `size`. */
  const blocks = (size, each) => {
    const block = new Float32Array(size);
    let have = 0;
    return samples => { for (let i = 0; i < samples.length; i++) { block[have++] = samples[i]; if (have === size) { each(block); have = 0; } } };
  };
  /** A sound being written: tones and silences one after the other, each tone rising and falling in a few ms (no clicks). */
  const writer = rate => {
    const parts = [];
    let phase = 0;
    return {
      /** `freqs`: one frequency or several sounded together; `level`: of each. */
      tone(freqs, seconds, level = 0.5) {
        const list = [freqs].flat(), n = Math.round(seconds * rate), out = new Float32Array(n), ramp = Math.min(n / 2, rate * 0.004);
        for (let i = 0; i < n; i++) { let v = 0; for (const f of list) v += Math.sin(TAU * f * (phase + i) / rate); out[i] = v * level * Math.min(1, i / ramp, (n - 1 - i) / ramp); }
        phase += n; parts.push(out);
      },
      quiet(seconds) { const n = Math.round(seconds * rate); phase += n; parts.push(new Float32Array(n)); },
      raw(samples) { parts.push(samples); },
      done() { const all = new Float32Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { all.set(p, at); at += p.length; } return all; },
    };
  };

  // ---- touch-tones --------------------------------------------------------
  const ROWS = [697, 770, 852, 941], COLS = [1209, 1336, 1477, 1633], KEYS = '123A456B789C*0#D';
  const dtmf = {
    keys: KEYS,
    encode(text, rate = 22050) {
      const w = writer(rate);
      w.quiet(0.05);
      for (const key of text.toUpperCase()) { const k = KEYS.indexOf(key); if (k < 0) continue; w.tone([ROWS[k >> 2], COLS[k & 3]], 0.09, 0.4); w.quiet(0.07); }
      return w.done();
    },
    /** A reader: give it samples as they come; `heard(key)` for each key pressed. */
    decoder(rate, heard) {
      let last = null, seen = 0, told = null;
      return blocks(Math.round(rate * 0.02), block => {
        const of = list => { const p = list.map(f => tone(block, 0, block.length, f, rate)), best = p.indexOf(Math.max(...p)); return p[best] > 0.01 && p.every((v, i) => i === best || v * 4 < p[best]) ? best : -1; };
        const row = of(ROWS), col = of(COLS), key = row >= 0 && col >= 0 ? KEYS[row * 4 + col] : null;
        seen = key === last ? seen + 1 : 1; last = key;
        // A key is one once it's been there for two blocks, and again only after a silence.
        if (seen === 2 && key && key !== told) { told = key; heard(key); }
        if (seen >= 2 && !key) told = null;
      });
    },
  };

  // ---- Morse --------------------------------------------------------------
  const MORSE = { A: '.-', B: '-...', C: '-.-.', D: '-..', E: '.', F: '..-.', G: '--.', H: '....', I: '..', J: '.---', K: '-.-', L: '.-..', M: '--', N: '-.', O: '---', P: '.--.', Q: '--.-', R: '.-.', S: '...', T: '-',
    U: '..-', V: '...-', W: '.--', X: '-..-', Y: '-.--', Z: '--..', 0: '-----', 1: '.----', 2: '..---', 3: '...--', 4: '....-', 5: '.....', 6: '-....', 7: '--...', 8: '---..', 9: '----.',
    '.': '.-.-.-', ',': '--..--', '?': '..--..', '/': '-..-.', '=': '-...-', '+': '.-.-.', '-': '-....-', '@': '.--.-.' };
  const LETTER = Object.fromEntries(Object.entries(MORSE).map(([letter, code]) => [code, letter]));
  const morse = {
    /** `unit`: a dot's length in seconds (0.06 is twenty words a minute). */
    encode(text, rate = 22050, unit = 0.06, freq = 600) {
      const w = writer(rate);
      w.quiet(unit * 3);
      for (const word of text.toUpperCase().trim().split(/\s+/)) {
        for (const letter of word) {
          if (!MORSE[letter]) continue;
          for (const mark of MORSE[letter]) { w.tone(freq, unit * (mark === '-' ? 3 : 1)); w.quiet(unit); }
          w.quiet(unit * 2);
        }
        w.quiet(unit * 4);
      }
      w.quiet(unit * 4);
      return w.done();
    },
    /** A reader: `heard(text)` for each letter (and a space between words) once it's over. */
    decoder(rate, heard, freq = 600) {
      const step = 0.005;
      let on = false, run = 0, unit = 0.06, spaced = true, loudest = 0;
      let letterMarks = [];      // the marks of the letter being heard, by their length: told apart once it's over, when most is known of the speed
      // The lengths of the last few marks and of the gaps between them. Where there are short and long among the
      // marks, the short are the dots; a dot and the gap after it are both one unit long, and since a mark is heard
      // a little shorter than it is and a gap as much longer, the unit is taken from the two together.
      const marks = [], gaps = [];
      const learn = () => {
        const least = Math.min(...marks), most = Math.max(...marks);
        const dot = most > least * 2 ? least : least < unit * 0.7 ? least : Math.min(least, unit);
        const gap = gaps.length ? Math.min(...gaps) : dot;
        unit = (dot + Math.min(gap, dot * 2)) / 2;
      };
      const letter = () => { if (letterMarks.length) { heard(LETTER[letterMarks.map(l => l > unit * 2 ? '-' : '.').join('')] ?? '?'); letterMarks = []; spaced = false; } };
      return blocks(Math.round(rate * step), block => {
        const power = tone(block, 0, block.length, freq, rate);
        loudest = Math.max(power, loudest * 0.9995);
        const now = power > Math.max(0.002, loudest * 0.15);
        if (now === on) {
          run += step;
          // A silence long enough ends the letter, and a longer one the word: said once, as it's reached.
          if (!on && run >= unit * 2 && run - step < unit * 2) letter();
          if (!on && run >= unit * 5 && run - step < unit * 5 && !spaced) { heard(' '); spaced = true; }
          return;
        }
        if (on) { marks.push(run); if (marks.length > 12) marks.shift(); learn(); letterMarks.push(run); }
        else if (run < unit * 2 && marks.length) { gaps.push(run); if (gaps.length > 12) gaps.shift(); }
        on = now; run = step;
      });
    },
  };

  // ---- modem --------------------------------------------------------------
  const BAUD = 100, MARK = 2200, SPACE = 1200;
  const modem = {
    encode(text, rate = 22050) {
      const bits = [];
      for (const byte of new TextEncoder().encode(text)) { bits.push(0); for (let i = 0; i < 8; i++) bits.push((byte >> i) & 1); bits.push(1); }
      const lead = Math.round(rate * 0.3), tail = Math.round(rate * 0.15), per = rate / BAUD, out = new Float32Array(lead + Math.round(bits.length * per) + tail);
      let phase = 0;
      for (let i = 0; i < out.length; i++) {
        const bit = i < lead ? 1 : bits[Math.floor((i - lead) / per)] ?? 1;
        phase += TAU * (bit ? MARK : SPACE) / rate;
        out[i] = Math.sin(phase) * 0.5;
      }
      return out;
    },
    /** A receiver: `heard(text)` as the bytes that arrive make characters. */
    decoder(rate, heard) {
      const quarter = Math.floor(rate / BAUD / 4), symbols = [], text = new TextDecoder('utf-8', { fatal: false });
      let at = 0;
      return blocks(quarter, block => {
        const mark = tone(block, 0, quarter, MARK, rate), space = tone(block, 0, quarter, SPACE, rate);
        symbols.push(mark + space < 0.004 ? -1 : mark > space ? 1 : 0);
        // A byte: a mark, then a space that starts it (four quarters), eight bits (four quarters each: read at their middle), a mark.
        while (at + 1 < symbols.length) {
          if (!(symbols[at] === 1 && symbols[at + 1] === 0)) { at++; continue; }
          const start = at + 1;
          if (start + 40 > symbols.length) break;
          const bit = k => symbols[start + 4 * k + 1] + symbols[start + 4 * k + 2] >= 1 ? 1 : 0;
          let byte = 0;
          for (let k = 0; k < 8; k++) byte |= bit(k + 1) << k;
          if (bit(0) === 0 && bit(9) === 1) { const said = text.decode(Uint8Array.of(byte), { stream: true }); if (said) heard(said); at = start + 36; }
          else at = start;
        }
        if (at > 4000) { symbols.splice(0, at); at = 0; }
      });
    },
  };

  // ---- slow-scan ----------------------------------------------------------
  // A line: a low tone that says "here a line starts", a moment at black, then
  // its reds, its greens and its blues, each pixel a millisecond of a tone that
  // is higher the brighter it is. A long low tone starts the picture.
  const WIDE = 64, TALL = 48, LOW = 1200, BLACK = 1500, WHITE = 2300, PIXEL = 0.001, LINE_SYNC = 0.006, PICTURE_SYNC = 0.03, PORCH = 0.0015;
  const slowscan = {
    width: WIDE, height: TALL,
    /** `data`: a picture's samples, red, green and blue a pixel from -1 to 1, `w` by `h` of them (fitted to 64 × 48). */
    encode(data, w, h, rate = 22050) {
      const out = [];
      let phase = 0;
      const sound = (freq, seconds) => { for (let n = Math.round(seconds * rate); n > 0; n--) { phase += TAU * freq / rate; out.push(Math.sin(phase) * 0.5); } };
      sound(1900, 0.2);
      for (let y = 0; y < TALL; y++) {
        sound(LOW, y === 0 ? PICTURE_SYNC : LINE_SYNC);
        sound(BLACK, PORCH);
        for (let c = 0; c < 3; c++) for (let x = 0; x < WIDE; x++) {
          const v = data[(Math.floor(y * h / TALL) * w + Math.floor(x * w / WIDE)) * 3 + c];
          sound(BLACK + (WHITE - BLACK) * Math.min(1, Math.max(0, (v + 1) / 2)), PIXEL);
        }
      }
      sound(1900, 0.1);
      return Float32Array.from(out);
    },
    /** A receiver: `line(y, samples)` for each line as it's over (64 pixels: red, green, blue, from -1 to 1). */
    decoder(rate, line) {
      // The tone's frequency, as it goes: from how long it takes to cross nothing and back (half a wave), placed
      // between two samples to a fraction of one. It's known half a wave late: the pixels are read that much later.
      const pixel = PIXEL * rate, late = rate / 1900 / 2;
      let n = 0, before = 0, crossed = -1, freq = 1900, low = 0, y = -1, from = 0, sums = null, counts = null;
      return samples => {
        for (const x of samples) {
          if ((before < 0) !== (x < 0)) {
            const at = n - 1 + before / (before - x);
            if (crossed >= 0 && at - crossed > 2) freq = rate / (2 * (at - crossed));
            crossed = at;
          }
          before = x;
          if (freq < 1350) low++;
          else {
            // The low tone just ended: a line starts here (a long one: the picture's first).
            if (low >= LINE_SYNC * rate * 0.6) { y = low >= PICTURE_SYNC * rate * 0.6 ? 0 : y + 1; from = n + PORCH * rate; sums = new Float32Array(WIDE * 3); counts = new Float32Array(WIDE * 3); }
            low = 0;
          }
          if (sums && n >= from + late) {
            const t = (n - from - late) / pixel, p = Math.floor(t), within = t - p;
            if (p >= WIDE * 3) {
              if (y >= 0 && y < TALL) {
                const row = new Float32Array(WIDE * 3);
                // (They were sent a colour at a time: here they're a pixel at a time.)
                for (let c = 0; c < 3; c++) for (let px = 0; px < WIDE; px++) { const k = c * WIDE + px; row[px * 3 + c] = Math.min(1, Math.max(0, (sums[k] / (counts[k] || 1) - BLACK) / (WHITE - BLACK))) * 2 - 1; }
                line(y, row);
              }
              sums = null;
            } else if (within > 0.2 && within < 0.9) { sums[p] += freq; counts[p]++; }
          }
          n++;
        }
      };
    },
  };

  (typeof window !== 'undefined' ? window : globalThis).noodleosSignalCodes = { dtmf, morse, modem, slowscan };
})();

(() => {
if (typeof window === 'undefined' || !window.noodleos) return;      // loaded for the codes only (tests)

// ===========================================================================
// What they're made with; a source, filters, the oscilloscope, a speaker
// ===========================================================================
// The first four windows, and what all of them are made with (`window.noodleos.signals`).
//
//   Signal source   files made into streams: a sound sample by sample, a
//                   picture line by line (as a television signal is: each
//                   pixel's red, green and blue are three channels). Each
//                   file is a track, with its own going (play, pause, where
//                   it is); its output is the tracks together, and it can
//                   have one for each track too.
//   Signal filters  change the stream as it passes: louder, shifted, with
//                   its highs or lows taken off, echoing, driven, crushed.
//                   A slider moved is heard and seen at once.
//   Oscilloscope    shows what arrives: the wave, or the signal as a picture.
//   Speaker         plays what arrives.
//
// The stream: `format` is { encoding: 'signal/f32', rate, channels, line,
// lines, length }: frames a second, samples a frame; for a picture, frames a
// line and lines a picture; frames in the whole source. Each piece is where
// it starts in the source (a float64, the frame's number) and then its
// samples, float32, a frame's channels side by side, from -1 to 1.
(() => {
  const { h } = window.noodleos;
  const ENCODING = 'signal/f32';
  const pack = (at, samples) => { const out = new Uint8Array(8 + samples.byteLength); new DataView(out.buffer).setFloat64(0, at, true); out.set(new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength), 8); return out; };
  /** A piece of the stream: where it starts, and its samples (a copy: they're the reader's to change). */
  const unpack = piece => ({ at: new DataView(piece.buffer, piece.byteOffset).getFloat64(0, true), samples: new Float32Array(piece.buffer.slice(piece.byteOffset + 8, piece.byteOffset + piece.byteLength)) });
  const isSignal = (data, ui, who) => data.format?.encoding === ENCODING || (ui.notify(`${who}: this stream isn't a signal (cable a Signal source into it)`, 'error'), false);
  let audio = null;
  const context = () => audio ??= new AudioContext();

  const button = (icon, title, onclick) => h('button', { class: 'btn btn-sm', title, 'aria-label': title, onclick }, h('i', { class: `bx ${icon}` }));
  /** A slider with its name and what it's at. `say`: the value as words. `small`: one of several in a bar. */
  function slider(label, min, max, step, value, changed, say = v => String(v), small = false) {
    // (What it's at has a width of its own, whatever it says: the things beside it stay where they are as it changes.)
    const says = h('span', { style: `flex:none; width:${small ? 46 : 64}px; overflow:hidden; text-align:right; color:var(--muted); font-variant-numeric:tabular-nums; white-space:nowrap` });
    const input = h('input', { type: 'range', min, max, step, style: small ? 'flex:none; width:72px' : 'flex:1; min-width:0', 'aria-label': label });
    const show = () => { says.textContent = say(Number(input.value)); };
    const set = v => { input.value = v; show(); };
    input.addEventListener('input', () => { show(); changed(Number(input.value)); });
    set(value);
    return { set, show, row: h('label', { style: `${small ? 'flex:none; ' : ''}display:flex; align-items:center; gap:${small ? 4 : 8}px` }, h('span', { style: `${small ? 'color:var(--muted); font-size:12px' : 'width:70px'}; white-space:nowrap` }, label), input, says) };
  }
  /** A window's body, set out as these nodes are: what's in it, over a bar. */
  const layout = (win, ...children) => { win.body.style.cssText = 'display:flex; flex-direction:column; padding:0; font-size:13px; color:var(--frontground)'; win.body.append(...children); win.show(); };
  const bar = (...children) => h('div', { style: 'flex:none; display:flex; align-items:center; gap:8px; padding:6px 10px; border-top:1px solid var(--border); background:var(--background1)' }, ...children);
  const closing = (win, then) => { const before = win.onClose; win.onClose = () => { then(); before?.(); }; };

  /** A stream to send: what to emit, a way to put pieces in it (samples, and where in the source they start), and to end it. */
  const sender = format => {
    let to;
    const value = new ReadableStream({ start: controller => { to = controller; } });
    return { emitted: { kind: 'stream', value, format: { encoding: ENCODING, ...format } },
      put: (at, samples) => { try { to.enqueue(pack(at, samples)); } catch { /* nobody is reading any more */ } }, end: () => { try { to.close(); } catch { /* over */ } } };
  };
  /** Read a signal that arrived, to its end: `each(samples, at)` a piece. Gives what stops the reading. */
  const reading = (data, each, over) => {
    const reader = data.value.getReader();
    let on = true;
    (async () => { for (;;) { const { done, value } = await reader.read(); if (done || !on) break; const { at, samples } = unpack(value); each(samples, at); } if (on) over?.(); })().catch(() => {});
    return () => { on = false; reader.cancel().catch(() => {}); };
  };
  /** Call `make(frames)` every few moments with the frames that time has come for, at `rate` a second. Gives what stops it. */
  const clock = (rate, make) => {
    let last = performance.now(), owed = 0;
    const timer = setInterval(() => { const now = performance.now(); owed += Math.min(0.25, (now - last) / 1000) * rate; last = now; const frames = Math.floor(owed); owed -= frames; if (frames) make(frames); }, 20);
    return () => clearInterval(timer);
  };
  window.noodleos.signals = { ENCODING, pack, unpack, isSignal, context, button, slider, layout, bar, closing, sender, reading, clock, frequencies: (re, im, out) => frequencies(re, im, out) };

  // ---------------------------------------------------------------------
  // Signal source
  // ---------------------------------------------------------------------
  const PICTURE_SIDE = 512;       // a picture is scanned at no more than this a side: a second a picture, at the speed it starts with
  /** A file as a signal's source: { rate, channels, length, line, lines, data } (data: every frame's samples, side by side). */
  async function sourceOf(file) {
    const bytes = await (await fetch(file.url)).arrayBuffer();
    if (file.mime.startsWith('image/')) {
      const picture = await createImageBitmap(new Blob([bytes])), scale = Math.min(1, PICTURE_SIDE / Math.max(picture.width, picture.height));
      const w = Math.max(1, Math.round(picture.width * scale)), lines = Math.max(1, Math.round(picture.height * scale));
      const canvas = new OffscreenCanvas(w, lines), ctx = canvas.getContext('2d');
      ctx.drawImage(picture, 0, 0, w, lines);
      const pixels = ctx.getImageData(0, 0, w, lines).data, data = new Float32Array(w * lines * 3);
      for (let i = 0; i < w * lines; i++) for (let c = 0; c < 3; c++) data[i * 3 + c] = pixels[i * 4 + c] / 127.5 - 1;
      return { rate: w * lines, channels: 3, length: w * lines, line: w, lines, data };
    }
    const sound = await context().decodeAudioData(bytes), channels = Math.min(2, sound.numberOfChannels), data = new Float32Array(sound.length * channels);
    for (let c = 0; c < channels; c++) { const from = sound.getChannelData(c); for (let i = 0; i < from.length; i++) data[i * channels + c] = from[i]; }
    return { rate: sound.sampleRate, channels, length: sound.length, data };
  }

  window.noodleos.registerPlugin({
    name: 'Signal source',
    icon: 'bx-broadcast',
    description: 'A node that makes files into streams: a sound sample by sample, a picture line by line. Each file cabled into it is a track: played by itself or with the others, gone through at a speed, over and over or once. Its output is all the tracks together; it can have one for each track as well.',
    desktop: { group: 'Signals' },
    node: {
      inputs: [{ name: 'file', accepts: ['file'] }],
      output: { produces: 'stream' },
      run(inputs, output, ui) {
        const win = ui.window({ title: 'Signal source', width: 500, height: 280 });
        // Kept with the window: which files are its tracks, and whether each has an output of its own (the cables from those are kept too).
        const kept = win.state('tracks', []), apart = win.state('apart', false);
        const none = h('div', { style: 'padding:16px 12px; color:var(--muted)' }, 'Cable a sound\'s or a picture\'s window into this one. Each file is a track.');
        const list = h('div', { style: 'flex:1; min-height:0; overflow:auto' }, none);
        const says = h('span', { style: 'flex:1; color:var(--muted); font-size:12px; white-space:nowrap' });
        const tracks = [];
        let mix = null, lead = null, speed = 1, loop = true, last = performance.now();
        /** A stream to send: what to emit, and a way to put pieces in it and to end it. (Nobody may be reading any more: then a piece goes nowhere.) */
        const stream = ({ data, ...format }) => {
          let to;
          const value = new ReadableStream({ start: controller => { to = controller; } });
          return { emitted: { kind: 'stream', value, format: { encoding: ENCODING, ...format } }, put: piece => { try { to.enqueue(piece); } catch { /* over */ } }, end: () => { try { to.close(); } catch { /* over */ } } };
        };
        // The outputs' ports are level with their tracks: when the rows move, the ports are placed again.
        const moved = () => win.root.dispatchEvent(new Event('noodleos:windowmoved'));
        list.addEventListener('scroll', moved);

        /**
         * The output of all the tracks together is a stream of the first track's kind (its rate, its channels, a picture's
         * lines): the others are fitted to it. When another track becomes the first, it's a new stream.
         */
        const together = () => {
          const first = tracks.find(t => t.source) ?? null;
          if (first === lead) return;
          mix?.end();
          lead = first;
          mix = lead ? stream(lead.source) : null;
          if (mix) output.emit(mix.emitted);
        };
        /** A track's own output: there while each track is to have one, level with its row. */
        const alone = t => {
          if (apart.get() && t.source && !t.port) {
            t.port = output.port(t.file.url, { produces: 'stream', beside: t.row });
            t.own = stream(t.source);
            t.port.emit(t.own.emitted);
          } else if (!apart.get() && t.port) {
            t.own.end(); t.port.remove();
            t.port = t.own = null;
          }
        };
        /** `frames` of a track from `from`, a step at a time, added into `out` (which has `channels` a frame). */
        const take = (t, from, frames, step, channels, out) => {
          const { data, length, channels: has } = t.source;
          for (let n = 0, at = from; n < frames; n++, at += step) {
            if (at >= length) { if (!loop) break; at %= length; }
            const i = Math.floor(at) * has;
            for (let c = 0; c < channels; c++) out[n * channels + c] += data[i + Math.min(c, has - 1)];
          }
        };
        const show = () => {
          none.style.display = tracks.length ? 'none' : '';
          for (const t of tracks) {
            t.play.firstChild.className = t.going ? 'bx bx-pause' : 'bx bx-play';
            if (!t.source) continue;
            t.place.value = t.at / t.source.length * 1000;
            t.where.textContent = t.source.line ? `line ${Math.floor(t.at / t.source.line) + 1} of ${t.source.lines}` : `${(t.at / t.source.rate).toFixed(1)} of ${(t.source.length / t.source.rate).toFixed(1)} s`;
          }
          const going = tracks.filter(t => t.going).length;
          all.firstChild.className = going ? 'bx bx-pause' : 'bx bx-play';
          says.textContent = tracks.length ? `${tracks.length} ${tracks.length === 1 ? 'track' : 'tracks'}, ${going} playing` : '';
          again.style.color = loop ? 'var(--primary)' : '';
          each.style.color = apart.get() ? 'var(--primary)' : '';
        };
        // Every few moments, the frames that time has come for go out. A sound is gone through faster or slower
        // (and sounds higher or lower, as a tape does); a picture is scanned faster or slower, each pixel still sent.
        const tick = () => {
          const now = performance.now(), passed = Math.min(0.1, (now - last) / 1000);
          last = now;
          const playing = tracks.filter(t => t.going && t.source);
          if (!playing.length) return;
          if (mix) {
            const { rate, channels, line } = lead.source, frames = Math.round(rate * passed * (line ? speed : 1)), out = new Float32Array(frames * channels);
            // (Each track goes at its own pace: one of another rate is stepped through to fit the first's.)
            for (const t of playing) take(t, t.at, frames, t.source.rate / rate * (line ? 1 : speed), channels, out);
            if (frames) mix.put(pack(Math.floor(lead.at), out));
          }
          for (const t of playing) {
            const { rate, channels, line, length } = t.source, frames = Math.round(rate * passed * (line ? speed : 1)), step = line ? 1 : speed;
            if (t.own && frames) { const out = new Float32Array(frames * channels); take(t, t.at, frames, step, channels, out); t.own.put(pack(Math.floor(t.at), out)); }
            t.at += frames * step;
            if (t.at >= length) { if (loop) t.at %= length; else { t.at = 0; t.going = false; } }
          }
          show();
        };
        const remove = t => {
          tracks.splice(tracks.indexOf(t), 1);
          t.row.remove();
          t.own?.end(); t.port?.remove();
          kept.set(tracks.map(x => x.file));
          together(); show(); moved();
        };
        /** A file becomes a track (once: the same file again is the track it is already). */
        const add = (file, going) => {
          if (tracks.some(t => t.file.url === file.url)) return;
          const t = { file, source: null, at: 0, going: false, port: null, own: null };
          t.play = button('bx-play', 'Play this track', () => { t.going = !t.going && !!t.source; show(); });
          t.place = h('input', { type: 'range', min: 0, max: 1000, step: 1, value: 0, style: 'flex:none; width:110px', 'aria-label': `Where ${file.name} is` });
          t.place.addEventListener('input', () => { if (t.source) { t.at = Math.min(t.source.length - 1, t.place.value / 1000 * t.source.length); show(); } });
          t.where = h('span', { style: 'flex:none; width:104px; text-align:right; color:var(--muted); font-size:12px; font-variant-numeric:tabular-nums; white-space:nowrap' }, 'reading…');
          t.row = h('div', { style: 'display:flex; align-items:center; gap:8px; padding:5px 10px; border-bottom:1px solid var(--border)' }, t.play,
            h('span', { style: 'flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap', title: file.name }, file.name), t.place, t.where,
            button('bx-x', 'Take this track away', () => remove(t)));
          tracks.push(t);
          list.append(t.row);
          kept.set(tracks.map(x => x.file));
          show(); moved();
          sourceOf(file).then(source => {
            if (!tracks.includes(t)) return;
            t.source = source; t.going = going;
            together(); alone(t); show();
          }, e => { ui.notify(`Signal source: ${file.name} isn't a sound or a picture that can be read (${e.message})`, 'error'); if (tracks.includes(t)) remove(t); });
        };
        const all = button('bx-play', 'Play them all, or none', () => { const going = tracks.some(t => t.going); for (const t of tracks) t.going = !going && !!t.source; show(); });
        const again = button('bx-repeat', 'Over and over', () => { loop = !loop; show(); });
        const each = button('bx-git-branch', 'An output for each track', () => { apart.set(!apart.get()); tracks.forEach(alone); show(); });
        const timer = setInterval(tick, 20);
        layout(win, list, bar(says, slider('Speed', 0.1, 4, 0.1, 1, v => { speed = v; }, v => v.toFixed(1) + '×', true).row, again, each, all));
        closing(win, () => { clearInterval(timer); mix?.end(); for (const t of tracks) t.own?.end(); });
        // The tracks it had when it was last open, waiting to be played.
        for (const file of kept.get() ?? []) add(file, false);
        show();

        inputs.on('file', async data => { add(data.value, true); return null; });
      },
    },
  });

  // ---------------------------------------------------------------------
  // Signal filters
  // ---------------------------------------------------------------------
  // name, label, least, most, step, what it is when it does nothing
  const FILTERS = [
    ['gain', 'Gain', 0, 400, 1, 100], ['offset', 'Offset', -100, 100, 1, 0], ['low', 'Low-pass', 0, 100, 1, 100], ['high', 'High-pass', 0, 100, 1, 0],
    ['echo', 'Echo', 0, 1000, 5, 0], ['again', 'Echo again', 0, 90, 1, 40], ['drive', 'Drive', 0, 100, 1, 0], ['crush', 'Crush', 0, 100, 1, 0], ['noise', 'Noise', 0, 100, 1, 0],
  ];
  const NOTHING = Object.fromEntries(FILTERS.map(f => [f[0], f[5]]));
  /** Where a filter cuts, in Hz, for a slider from 0 to 100: each ten is an octave, 100 is the highest a signal of this rate can hold. */
  const cutoff = (v, rate) => rate / 2 * 2 ** ((v - 100) / 10);

  window.noodleos.registerPlugin({
    name: 'Signal filters',
    icon: 'bx-slider-alt',
    description: 'A node that changes a signal as it passes: louder or fainter, shifted, its highs or lows taken off, echoing, driven, crushed, noisy. A slider moved acts at once. Between a Signal source and the oscilloscope or the speaker.',
    desktop: { group: 'Signals' },
    node: {
      inputs: [{ name: 'signal', accepts: ['stream'] }],
      output: { produces: 'stream' },
      run(inputs, output, ui) {
        const win = ui.window({ title: 'Signal filters', width: 520, height: 300 });
        const says = h('span', { style: 'flex:1; color:var(--muted); font-size:12px' }, 'Cable a Signal source into this window.');
        let set = { ...NOTHING }, inverted = false, rate = 48000;
        const words = { gain: v => v + '%', offset: v => v + '%', again: v => v + '%', drive: v => v + '%', crush: v => v + '%', noise: v => v + '%', echo: v => v ? v + ' ms' : 'off',
          low: v => v >= 100 ? 'off' : Math.round(cutoff(v, rate)) + ' Hz', high: v => v <= 0 ? 'off' : Math.round(cutoff(v, rate)) + ' Hz' };
        const sliders = FILTERS.map(([key, label, min, max, step]) => Object.assign(slider(label, min, max, step, set[key], v => { set[key] = v; }, words[key]), { key }));
        const invert = button('bx-transfer-alt', 'Upside down', () => { inverted = !inverted; invert.style.color = inverted ? 'var(--primary)' : ''; });
        layout(win,
          h('div', { style: 'flex:1; min-height:0; overflow:auto; display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr); align-content:start; gap:8px 18px; padding:14px 12px' }, ...sliders.map(s => s.row)),
          bar(says, invert, button('bx-reset', 'As it came', () => { set = { ...NOTHING }; inverted = false; invert.style.color = ''; sliders.forEach(s => s.set(set[s.key])); })));

        inputs.on('signal', async data => {
          if (!isSignal(data, ui, 'Signal filters')) return null;
          rate = data.format.rate;
          const channels = data.format.channels;
          says.textContent = `${rate} Hz, ${channels} ${channels === 1 ? 'channel' : 'channels'}`;
          sliders.forEach(s => s.show());
          // What a filter remembers of the signal so far, a channel each: the filters' levels, and the last second for the echo.
          const lows = new Float32Array(channels), highs = new Float32Array(channels), past = new Float32Array(rate * channels);
          let write = 0;
          const filtered = new TransformStream({ transform(piece, controller) {
            const { at, samples } = unpack(piece);
            // (The sliders are read here, at every piece: a change is in the next one out.)
            const gain = set.gain / 100 * (inverted ? -1 : 1), offset = set.offset / 100, noise = set.noise / 100, drive = 1 + set.drive / 5;
            const low = set.low >= 100 ? 1 : 1 - Math.exp(-2 * Math.PI * cutoff(set.low, rate) / rate), high = set.high <= 0 ? 0 : 1 - Math.exp(-2 * Math.PI * cutoff(set.high, rate) / rate);
            const steps = set.crush ? 2 ** (12 - set.crush * 0.11) : 0, delay = Math.round(set.echo / 1000 * rate) * channels, again = set.again / 100;
            for (let i = 0; i < samples.length; i++) {
              const c = i % channels;
              let v = samples[i] * gain + offset;
              if (high) { highs[c] += high * (v - highs[c]); v -= highs[c]; }
              if (low < 1) { lows[c] += low * (v - lows[c]); v = lows[c]; }
              if (set.drive) v = Math.tanh(v * drive);
              if (steps) v = Math.round(v * steps) / steps;
              if (delay) v += past[(write - delay + past.length) % past.length] * again;
              past[write] = v; write = (write + 1) % past.length;
              if (noise) v += (Math.random() * 2 - 1) * noise;
              samples[i] = v;
            }
            controller.enqueue(pack(at, samples));
          } });
          return { kind: 'stream', value: data.value.pipeThrough(filtered), format: data.format };
        });
      },
    },
  });

  // ---------------------------------------------------------------------
  // Oscilloscope
  // ---------------------------------------------------------------------
  const SCREEN = '#0b130e', GRID = 'rgba(75, 224, 122, 0.16)', KEPT = 1 << 15;      // (frames kept to draw the wave from)
  const TRACES = { 1: ['#4be07a'], 2: ['#4be07a', '#e0b84b'], 3: ['#ff6b6b', '#4be07a', '#6ba8ff'] };
  const HEARD = 4096, QUIETEST = -90;        // frames the frequencies are found in; the bottom of their scale, in dB
  // (Each frame is weighed before it's taken apart: least at the ends, so that where the piece is cut adds no frequencies of its own.)
  const WEIGHT = Float32Array.from({ length: HEARD }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / HEARD));
  const RE = new Float32Array(HEARD), IM = new Float32Array(HEARD);       // (worked in, every time: nothing is made anew for a look at the signal)
  /** How much of each frequency there is in `re` (its length a power of two; it's used up, and `im` with it), put in `out`: a wave as tall as the screen is 1. */
  function frequencies(re, im, out) {
    const n = re.length;
    im.fill(0);
    for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { const t = re[i]; re[i] = re[j]; re[j] = t; } }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1;
      for (let k = 0; k < half; k++) {
        const cos = Math.cos(-2 * Math.PI * k / size), sin = Math.sin(-2 * Math.PI * k / size);
        for (let a = k; a < n; a += size) {
          const b = a + half, x = re[b] * cos - im[b] * sin, y = re[b] * sin + im[b] * cos;
          re[b] = re[a] - x; im[b] = im[a] - y; re[a] += x; im[a] += y;
        }
      }
    }
    for (let i = 0; i < n / 2; i++) out[i] = Math.hypot(re[i], im[i]) / (n / 4);
  }

  window.noodleos.registerPlugin({
    name: 'Oscilloscope',
    icon: 'bx-pulse',
    description: 'A node that shows the signal arriving: its wave, held still on a rising edge as a scope\'s trigger does; the frequencies it\'s made of; or the signal as a picture, line under line. Cable a Signal source or Signal filters into it.',
    desktop: { group: 'Signals' },
    node: {
      inputs: [{ name: 'signal', accepts: ['stream'] }],
      run(inputs, output, ui) {
        const win = ui.window({ title: 'Oscilloscope', width: 560, height: 420 });
        const screen = h('canvas', { style: 'flex:1; min-height:0; width:100%; display:block' });
        const says = h('span', { style: 'flex:1; color:var(--muted); font-size:12px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis' }, 'Cable a Signal source into this window.');
        let format = null, kept = null, write = 0, reader = null, view = 'wave', levels = [], drawn = 0, span = 1024, tall = 1, wide = 512, frame = 0, open = true;
        let image = null, sheet = null, count = 0;      // the signal as a picture: its pixels, the canvas they're on, frames so far
        /** The picture a signal makes: as wide and tall as it says it is, or (a sound) as wide as the slider says. */
        const fresh = () => {
          if (!format) return;
          const w = format.line ?? wide, lines = format.lines ?? 256;
          sheet = new OffscreenCanvas(w, lines);
          image = sheet.getContext('2d').createImageData(w, lines);
          for (let i = 3; i < image.data.length; i += 4) image.data[i] = 255;
        };
        const take = piece => {
          const { at, samples } = unpack(piece), channels = format.channels, pixels = image.data, size = image.width * image.height;
          for (let i = 0; i < samples.length; i += channels) {
            for (let c = 0; c < channels; c++) kept[write * channels + c] = samples[i + c];
            write = (write + 1) % KEPT;
            // A picture's signal says where each piece is in it, so it's drawn in its place wherever the source has gone to;
            // a sound's is drawn on and on, line under line, and from the top again.
            const p = ((format.line ? at + i / channels : count++) % size) * 4;
            if (channels === 3) for (let c = 0; c < 3; c++) pixels[p + c] = (samples[i + c] + 1) * 127.5;
            else { const v = (samples[i] + 1) * 127.5; pixels[p] = v * 0.3; pixels[p + 1] = v; pixels[p + 2] = v * 0.5; }
          }
        };
        const draw = () => {
          frame = open ? requestAnimationFrame(draw) : 0;
          drawn++;
          const box = screen.getBoundingClientRect(), dpr = devicePixelRatio || 1, w = Math.max(1, Math.round(box.width * dpr)), h2 = Math.max(1, Math.round(box.height * dpr));
          if (screen.width !== w || screen.height !== h2) { screen.width = w; screen.height = h2; }
          const ctx = screen.getContext('2d');
          ctx.fillStyle = SCREEN; ctx.fillRect(0, 0, w, h2);
          if (!format) return;
          if (view === 'picture') {
            sheet.getContext('2d').putImageData(image, 0, 0);
            const scale = Math.min(w / sheet.width, h2 / sheet.height);
            ctx.imageSmoothingEnabled = scale < 1;
            ctx.drawImage(sheet, (w - sheet.width * scale) / 2, (h2 - sheet.height * scale) / 2, sheet.width * scale, sheet.height * scale);
            return;
          }
          ctx.strokeStyle = GRID; ctx.lineWidth = 1; ctx.beginPath();
          for (let i = 1; i < 10; i++) { ctx.moveTo(w * i / 10, 0); ctx.lineTo(w * i / 10, h2); }
          for (let i = 1; i < 8; i++) { ctx.moveTo(0, h2 * i / 8); ctx.lineTo(w, h2 * i / 8); }
          ctx.stroke();
          const channels = format.channels, value = (i, c) => kept[((write + i + KEPT) % KEPT) * channels + c];
          ctx.lineWidth = Math.max(1.5, w / 500); ctx.lineJoin = 'round';
          if (view === 'frequencies') {
            // Low to high, each octave as wide as the next; loud at the top, each line of the grid 11 dB under the one above.
            const least = Math.max(20, format.rate / HEARD), most = format.rate / 2, across = f => Math.log(f / least) / Math.log(most / least) * w;
            for (let c = 0; c < channels; c++) {
              const level = levels[c] ??= { now: new Float32Array(HEARD / 2), peak: new Float32Array(HEARD / 2) };
              // (Found again every third time the screen is drawn: twenty times a second is as fast as it's seen to change.)
              if (drawn % 3 === 0) { for (let i = 0; i < HEARD; i++) RE[i] = value(i - HEARD, c) * WEIGHT[i]; frequencies(RE, IM, level.now); }
              const now = level.now, peak = level.peak;
              ctx.strokeStyle = TRACES[channels][c]; ctx.beginPath();
              // One point a pixel across, the loudest of the frequencies that fall on it: the high ones are many to a pixel.
              let x = -1, top = h2;
              for (let i = 1; i < now.length; i++) {
                // (A peak falls back slowly, so it can be seen.)
                peak[i] = Math.max(now[i], peak[i] * 0.96);
                const f = i * format.rate / HEARD;
                if (f < least) continue;
                const at = Math.round(across(f)), y = Math.min(h2, 20 * Math.log10(peak[i] * tall + 1e-9) / QUIETEST * h2);
                if (at === x) { top = Math.min(top, y); continue; }
                if (x >= 0) ctx.lineTo(x, top); else ctx.moveTo(at, y);
                x = at; top = y;
              }
              ctx.lineTo(x, top);
              ctx.stroke();
            }
            ctx.fillStyle = 'rgba(75, 224, 122, 0.7)'; ctx.font = `${Math.round(11 * dpr)}px system-ui, sans-serif`;
            for (let f = 10; f < most; f *= 10) if (f >= least) ctx.fillText(f >= 1000 ? f / 1000 + ' kHz' : f + ' Hz', across(f) + 4 * dpr, h2 - 6 * dpr);
            return;
          }
          // The trigger: among the latest frames, start where the first channel crosses zero going up, so a wave that repeats stands still.
          let from = -span * 2;
          for (let i = -span * 2; i < -span; i++) if (value(i - 1, 0) <= 0 && value(i, 0) > 0) { from = i; break; }
          for (let c = 0; c < channels; c++) {
            ctx.strokeStyle = TRACES[channels][c]; ctx.beginPath();
            for (let i = 0; i < span; i++) { const x = i / (span - 1) * w, y = h2 / 2 - value(from + i, c) * tall * h2 / 2; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
            ctx.stroke();
          }
        };
        const width = slider('Width', 64, 1024, 16, wide, v => { wide = v; fresh(); }, v => String(v), true);
        // The three ways of looking at it: one is on at a time.
        const views = [['wave', 'bx-pulse', 'The wave'], ['frequencies', 'bx-bar-chart', 'Its frequencies'], ['picture', 'bx-image', 'As a picture']]
          .map(([which, icon, title]) => Object.assign(button(icon, title, () => { view = which; shown(); }), { which }));
        const shown = () => {
          for (const b of views) { b.style.color = b.which === view ? 'var(--primary)' : ''; b.setAttribute('aria-pressed', String(b.which === view)); }
          // (A picture's signal says how wide it is: the slider is for a sound, which doesn't. Time is the wave's.)
          width.row.style.display = view === 'picture' && format && !format.line ? '' : 'none';
          time.row.style.display = view === 'wave' ? '' : 'none';
          height.row.style.display = view === 'picture' ? 'none' : '';
        };
        const time = slider('Time', 6, 14, 1, 10, v => { span = 2 ** v; }, v => 2 ** v + '', true), height = slider('Height', 0.25, 8, 0.25, 1, v => { tall = v; }, v => v + '×', true);
        // What's on the screen is wiped: the wave, the peaks, the picture. What arrives from now on is drawn on a clear one
        // (a picture scanned over and over looks the same each time round: this shows it being drawn).
        const clear = button('bx-eraser', 'Clear the screen', () => { kept?.fill(0); levels = []; count = 0; fresh(); });
        layout(win, screen, bar(says, time.row, height.row, width.row, ...views, clear));
        shown();
        draw();
        closing(win, () => { open = false; cancelAnimationFrame(frame); reader?.cancel().catch(() => {}); });

        inputs.on('signal', async data => {
          if (!isSignal(data, ui, 'Oscilloscope')) return null;
          reader?.cancel().catch(() => {});
          format = data.format;
          kept = new Float32Array(KEPT * format.channels); write = 0; count = 0; levels = [];
          fresh(); shown();
          says.textContent = format.line ? `a picture's signal, ${format.line} × ${format.lines}` : `${format.rate} Hz, ${format.channels === 1 ? 'mono' : 'stereo'}`;
          const mine = reader = data.value.getReader();
          // (Read here, not handed on: this is where the signal ends.)
          (async () => { for (;;) { const { done, value } = await mine.read(); if (done || reader !== mine) break; take(value); } })().catch(() => {});
          return null;
        });
      },
    },
  });

  // ---------------------------------------------------------------------
  // Speaker
  // ---------------------------------------------------------------------
  window.noodleos.registerPlugin({
    name: 'Speaker',
    icon: 'bx-volume-full',
    description: 'A node that plays the signal arriving. Cable a Signal source or Signal filters into it. (A picture\'s signal can be listened to as well.)',
    desktop: { group: 'Signals' },
    node: {
      inputs: [{ name: 'signal', accepts: ['stream'] }],
      run(inputs, output, ui) {
        const win = ui.window({ title: 'Speaker', width: 320, height: 130 });
        const says = h('span', { style: 'flex:1; color:var(--muted); font-size:12px' }, 'Cable a Signal source into this window.');
        const level = context().createGain();
        level.connect(context().destination);
        let reader = null, next = 0, on = true;
        const power = button('bx-volume-full', 'On', () => { on = !on; power.firstChild.className = on ? 'bx bx-volume-full' : 'bx bx-volume-mute'; context().resume(); });
        layout(win,
          h('div', { style: 'flex:1; display:flex; flex-direction:column; justify-content:center; padding:12px' }, slider('Volume', 0, 100, 1, 80, v => { level.gain.value = v / 100; }, v => v + '%').row),
          bar(says, power));
        level.gain.value = 0.8;
        closing(win, () => { reader?.cancel().catch(() => {}); level.disconnect(); });

        inputs.on('signal', async data => {
          if (!isSignal(data, ui, 'Speaker')) return null;
          reader?.cancel().catch(() => {});
          const { rate, channels } = data.format, heard = Math.min(2, channels), mine = reader = data.value.getReader();
          says.textContent = `${rate} Hz`;
          context().resume();
          (async () => {
            for (;;) {
              const { done, value } = await mine.read();
              if (done || reader !== mine) break;
              const { samples } = unpack(value), frames = samples.length / channels, now = context().currentTime;
              // Each piece is played straight after the one before. Too far behind what's arriving, it's left out: the sound stays with the signal.
              if (!on || !frames || next > now + 0.4) continue;
              const sound = context().createBuffer(heard, frames, rate);
              for (let c = 0; c < heard; c++) { const to = sound.getChannelData(c); for (let i = 0; i < frames; i++) to[i] = samples[i * channels + c]; }
              const source = context().createBufferSource();
              source.buffer = sound; source.connect(level);
              next = Math.max(next, now + 0.03);
              source.start(next);
              next += sound.duration;
            }
          })().catch(e => ui.notify(`Speaker: ${e.message}`, 'error'));
          return null;
        });
      },
    },
  });
})();

// ===========================================================================
// Sources
// ===========================================================================
// where a signal starts when it isn't a file.
//
//   Tone generator   a wave of a shape, a pitch and a level you set
//   Microphone       the sound this device hears
//   Camera           what this device's camera sees, as a picture's signal
//   Test card        pictures made to judge a signal's path by: bars, a ramp, a grid
//
(() => {
  const S = window.noodleos.signals;
  const { h } = window.noodleos, TAU = 2 * Math.PI;
  const says = words => h('span', { style: 'flex:1; color:var(--muted); font-size:12px' }, words);
  const pick = (label, options, value, changed) => {
    const select = h('select', { 'aria-label': label, style: 'font:inherit; color:inherit; background:var(--background2); border:1px solid var(--border); border-radius:6px; padding:2px 6px' },
      ...options.map(o => h('option', { value: o }, o)));
    select.value = value;
    select.onchange = () => changed(select.value);
    return select;
  };

  // ---- Tone generator -----------------------------------------------------
  const SHAPES = {
    sine: p => Math.sin(TAU * p), square: p => p % 1 < 0.5 ? 1 : -1, saw: p => 2 * (p % 1) - 1,
    triangle: p => 1 - 4 * Math.abs((p % 1) - 0.5), noise: () => Math.random() * 2 - 1,
  };
  window.noodleos.registerPlugin({
    name: 'Tone generator',
    icon: 'bx-water',
    description: 'A steady wave: a sine, a square, a saw, a triangle or noise, at the pitch and level you set, or sweeping up through the pitches. What every other signal window is tried with.',
    desktop: { group: 'Signals' },
    node: {
      output: { produces: 'stream' },
      run(_inputs, output, ui) {
        const RATE = 44100, win = ui.window({ title: 'Tone generator', width: 380, height: 220 });
        // What it's set to is the window's: the same on every device that has it.
        const set = win.state('tone', { shape: 'sine', pitch: 440, level: 50, sweep: false });
        const out = S.sender({ rate: RATE, channels: 1 });
        let phase = 0, at = 0, swept = 0;
        const pitch = S.slider('Pitch', 20, 4000, 1, set.get().pitch, v => set.set({ ...set.get(), pitch: v }), v => v + ' Hz');
        const level = S.slider('Level', 0, 100, 1, set.get().level, v => set.set({ ...set.get(), level: v }), v => v + '%');
        const shape = pick('Shape', Object.keys(SHAPES), set.get().shape, v => set.set({ ...set.get(), shape: v }));
        const sweep = S.button('bx-trending-up', 'Sweep up through the pitches', () => set.set({ ...set.get(), sweep: !set.get().sweep }));
        const show = () => { const s = set.get(); pitch.set(s.pitch); level.set(s.level); shape.value = s.shape; sweep.style.color = s.sweep ? 'var(--primary)' : ''; };
        set.subscribe(show);
        const stop = S.clock(RATE, frames => {
          const s = set.get(), wave = SHAPES[s.shape] ?? SHAPES.sine, samples = new Float32Array(frames);
          for (let i = 0; i < frames; i++) {
            // (Sweeping: an octave a second from 55 Hz, and from the bottom again after seven.)
            const f = s.sweep ? 55 * 2 ** ((swept += 1 / RATE) % 7) : s.pitch;
            phase += f / RATE;
            samples[i] = wave(phase) * s.level / 100;
          }
          out.put(at, samples); at += frames;
        });
        S.layout(win, h('div', { style: 'flex:1; display:flex; flex-direction:column; justify-content:center; gap:12px; padding:14px 12px' }, pitch.row, level.row), S.bar(says(`${RATE} Hz, mono`), shape, sweep));
        S.closing(win, () => { stop(); out.end(); });
        show();
        output.emit(out.emitted);
      },
    },
  });

  // ---- Microphone ---------------------------------------------------------
  window.noodleos.registerPlugin({
    name: 'Microphone',
    icon: 'bx-microphone',
    description: 'The sound this device hears, as a signal: asked for when you press the button, and only then. Into the oscilloscope to see it, a reader to make sense of it, a Recorder to keep it.',
    desktop: { group: 'Signals' },
    node: {
      output: { produces: 'stream' },
      run(_inputs, output, ui) {
        const win = ui.window({ title: 'Microphone', width: 320, height: 130 });
        const state = says('Off.');
        let heard = null, out = null;
        const off = () => { heard?.stream.getTracks().forEach(t => t.stop()); heard?.tap.disconnect(); heard?.from.disconnect(); out?.end(); heard = out = null; state.textContent = 'Off.'; power.style.color = ''; };
        const power = S.button('bx-microphone', 'Listen, or stop', async () => {
          if (heard) { off(); return; }
          try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true }), audio = S.context();
            await audio.resume();
            const from = audio.createMediaStreamSource(stream), tap = audio.createScriptProcessor(2048, 1, 1), sink = audio.createGain();
            out = S.sender({ rate: audio.sampleRate, channels: 1 });
            let at = 0;
            tap.onaudioprocess = e => { const samples = Float32Array.from(e.inputBuffer.getChannelData(0)); out?.put(at, samples); at += samples.length; };
            sink.gain.value = 0;                         // (it has to lead somewhere to run: nowhere that's heard)
            from.connect(tap); tap.connect(sink); sink.connect(audio.destination);
            heard = { stream, from, tap };
            state.textContent = `Listening, ${audio.sampleRate} Hz`; power.style.color = 'var(--primary)';
            output.emit(out.emitted);
          } catch (e) { ui.notify(`Microphone: ${e.message}`, 'error'); }
        });
        S.layout(win, h('div', { style: 'flex:1; display:grid; place-items:center; color:var(--muted); padding:12px; text-align:center' }, 'Press the microphone to start listening.'), S.bar(state, power));
        S.closing(win, off);
      },
    },
  });

  // ---- Camera -------------------------------------------------------------
  window.noodleos.registerPlugin({
    name: 'Camera',
    icon: 'bx-camera',
    description: 'What this device\'s camera sees, as a picture\'s signal, a few pictures a second: asked for when you press the button. Through Signal filters and into the oscilloscope\'s picture, or a Slow-scan sender.',
    desktop: { group: 'Signals' },
    node: {
      output: { produces: 'stream' },
      run(_inputs, output, ui) {
        const W = 160, H = 120, win = ui.window({ title: 'Camera', width: 320, height: 300 });
        const seen = h('video', { muted: true, playsinline: true, style: 'flex:1; min-height:0; width:100%; object-fit:contain; background:#000' });
        const sheet = new OffscreenCanvas(W, H), state = says('Off.');
        let stream = null, out = null, timer = 0;
        const off = () => { clearInterval(timer); stream?.getTracks().forEach(t => t.stop()); out?.end(); stream = out = null; seen.srcObject = null; state.textContent = 'Off.'; power.style.color = ''; };
        const power = S.button('bx-camera', 'Look, or stop', async () => {
          if (stream) { off(); return; }
          try {
            stream = await navigator.mediaDevices.getUserMedia({ video: { width: 320, height: 240 } });
            seen.srcObject = stream; await seen.play();
            out = S.sender({ rate: W * H * 5, channels: 3, line: W, lines: H, length: W * H });
            const pen = sheet.getContext('2d', { willReadFrequently: true });
            timer = setInterval(() => {
              pen.drawImage(seen, 0, 0, W, H);
              const pixels = pen.getImageData(0, 0, W, H).data, samples = new Float32Array(W * H * 3);
              for (let i = 0; i < W * H; i++) for (let c = 0; c < 3; c++) samples[i * 3 + c] = pixels[i * 4 + c] / 127.5 - 1;
              out?.put(0, samples);
            }, 200);
            state.textContent = `${W} × ${H}, 5 a second`; power.style.color = 'var(--primary)';
            output.emit(out.emitted);
          } catch (e) { stream = null; ui.notify(`Camera: ${e.message}`, 'error'); }
        });
        S.layout(win, seen, S.bar(state, power));
        S.closing(win, off);
      },
    },
  });

  // ---- Test card ----------------------------------------------------------
  const W = 160, H = 120;
  const CARDS = {
    // The eight bars of a television's test card: white, yellow, cyan, green, magenta, red, blue, black.
    bars: (x) => [[1, 1, 1], [1, 1, 0], [0, 1, 1], [0, 1, 0], [1, 0, 1], [1, 0, 0], [0, 0, 1], [0, 0, 0]][Math.floor(x / W * 8)],
    ramp: (x, y) => y < H / 2 ? [x / (W - 1), x / (W - 1), x / (W - 1)] : [x / (W - 1), 1 - x / (W - 1), y / (H - 1)],
    grid: (x, y) => x % 16 === 0 || y % 16 === 0 ? [1, 1, 1] : [0.05, 0.05, 0.2],
    checks: (x, y) => (Math.floor(x / 10) + Math.floor(y / 10)) % 2 ? [1, 1, 1] : [0, 0, 0],
  };
  window.noodleos.registerPlugin({
    name: 'Test card',
    icon: 'bx-grid',
    description: 'Pictures made to judge a signal\'s path by: colour bars, a ramp from dark to light, a grid, checks. What comes out the other end shows what the path did to them.',
    desktop: { group: 'Signals' },
    node: {
      output: { produces: 'stream' },
      run(_inputs, output, ui) {
        const win = ui.window({ title: 'Test card', width: 320, height: 300 });
        const card = win.state('card', 'bars');
        const shown = h('canvas', { width: W, height: H, style: 'flex:1; min-height:0; width:100%; object-fit:contain; image-rendering:pixelated; background:#000' });
        const out = S.sender({ rate: W * H, channels: 3, line: W, lines: H, length: W * H });
        let data = null, at = 0;
        const make = () => {
          const of = CARDS[card.get()] ?? CARDS.bars, image = shown.getContext('2d').createImageData(W, H);
          data = new Float32Array(W * H * 3);
          for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const rgb = of(x, y); for (let c = 0; c < 3; c++) { data[(y * W + x) * 3 + c] = rgb[c] * 2 - 1; image.data[(y * W + x) * 4 + c] = rgb[c] * 255; } image.data[(y * W + x) * 4 + 3] = 255; }
          shown.getContext('2d').putImageData(image, 0, 0);
          choose.value = card.get();
        };
        const choose = pick('Card', Object.keys(CARDS), card.get(), v => { card.set(v); make(); });
        card.subscribe(make);
        // Scanned over and over, a picture a second: each piece says where in the picture it is.
        const stop = S.clock(W * H, frames => {
          while (frames > 0) { const n = Math.min(frames, W * H - at); out.put(at, data.slice(at * 3, (at + n) * 3)); at = (at + n) % (W * H); frames -= n; }
        });
        S.layout(win, shown, S.bar(says(`${W} × ${H}`), choose));
        S.closing(win, () => { stop(); out.end(); });
        make();
        output.emit(out.emitted);
      },
    },
  });
})();

// ===========================================================================
// Scopes
// ===========================================================================
// ways of looking at a signal besides the oscilloscope's.
//
//   Spectrogram   its frequencies as they change: time across, pitch up, loud bright
//   Level meter   how loud each channel is: its peaks, and its average
//   XY scope      one channel against the other (a sound's two sides, a picture's red against its blue)
//   Tuner         the note a sound is nearest, and how far off it
//
(() => {
  const S = window.noodleos.signals;
  const { h } = window.noodleos;
  const says = words => h('span', { style: 'flex:1; color:var(--muted); font-size:12px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis' }, words);
  /** A window that reads a signal to its end, for looking at: `begin(format)` gives what takes each piece's samples. */
  const scope = (name, icon, description, size, build) => window.noodleos.registerPlugin({
    name, icon, description, desktop: { group: 'Signals' },
    node: {
      inputs: [{ name: 'signal', accepts: ['stream'] }],
      run(inputs, _output, ui) {
        const win = ui.window({ title: name, width: size[0], height: size[1] });
        const state = says('Cable a signal into this window.');
        const made = build(win, state);
        let stop = null;
        S.closing(win, () => { stop?.(); made.close?.(); });
        inputs.on('signal', async data => {
          if (!S.isSignal(data, ui, name)) return null;
          stop?.();
          state.textContent = data.format.line ? `a picture's signal, ${data.format.line} × ${data.format.lines}` : `${data.format.rate} Hz, ${data.format.channels} ${data.format.channels === 1 ? 'channel' : 'channels'}`;
          stop = S.reading(data, made.begin(data.format));
          return null;
        });
      },
    },
  });
  /** A canvas kept as sharp as the screen, and its size in its own pixels. */
  const fitted = canvas => { const box = canvas.getBoundingClientRect(), dpr = devicePixelRatio || 1, w = Math.max(1, Math.round(box.width * dpr)), t = Math.max(1, Math.round(box.height * dpr)); if (canvas.width !== w || canvas.height !== t) { canvas.width = w; canvas.height = t; } return [w, t]; };

  // ---- Spectrogram --------------------------------------------------------
  const HEARD = 1024, WEIGHT = Float32Array.from({ length: HEARD }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / HEARD));
  // Quiet to loud: black, through blue and red, to yellow.
  const heat = v => { const t = Math.min(1, Math.max(0, v)); return [255 * Math.min(1, t * 3), 255 * Math.max(0, Math.min(1, t * 3 - 1.2)), 255 * (t < 0.33 ? t * 2 : Math.max(0, 0.66 - t))]; };
  scope('Spectrogram', 'bx-bar-chart-square', 'A signal\'s frequencies as they change: time goes across, pitch goes up, and the louder a frequency the brighter it is. Speech, a sweep and a modem\'s two tones each have a look of their own.', [560, 360], (win, state) => {
    const screen = h('canvas', { class: 'spectrogram-screen', style: 'flex:1; min-height:0; width:100%; display:block; background:#000' });
    S.layout(win, screen, S.bar(state));
    return { begin(format) {
      const held = new Float32Array(HEARD), re = new Float32Array(HEARD), im = new Float32Array(HEARD), now = new Float32Array(HEARD / 2);
      let have = 0;
      return samples => {
        for (let i = 0; i < samples.length; i += format.channels) {
          held[have++] = samples[i];
          if (have < HEARD) continue;
          // A column for every half of what's held: the picture moves a pixel to the left, and the newest is drawn at the right.
          for (let k = 0; k < HEARD; k++) re[k] = held[k] * WEIGHT[k];
          S.frequencies(re, im, now);
          held.copyWithin(0, HEARD / 2); have = HEARD / 2;
          const [w, t] = fitted(screen), pen = screen.getContext('2d');
          pen.drawImage(screen, -1, 0);
          const column = pen.createImageData(1, t);
          for (let y = 0; y < t; y++) {
            const bin = Math.floor((1 - y / t) * (HEARD / 2 - 1)), rgb = heat(1 + 20 * Math.log10(now[bin] + 1e-6) / 80);
            column.data.set([rgb[0], rgb[1], rgb[2], 255], y * 4);
          }
          pen.putImageData(column, w - 1, 0);
        }
      };
    } };
  });

  // ---- Level meter --------------------------------------------------------
  scope('Level meter', 'bx-signal-3', 'How loud a signal is, a bar a channel: its peak (which falls back slowly, so it can be read) and its average. In decibels under the loudest a signal can be.', [300, 220], (win, state) => {
    const bars = h('div', { class: 'level-bars', style: 'flex:1; display:flex; flex-direction:column; justify-content:center; gap:12px; padding:14px' });
    S.layout(win, bars, S.bar(state));
    const db = v => 20 * Math.log10(v + 1e-6);
    return { begin(format) {
      const peaks = new Float32Array(format.channels), sums = new Float32Array(format.channels);
      const rows = Array.from({ length: format.channels }, () => {
        const average = h('div', { style: 'position:absolute; inset:0 auto 0 0; background:var(--primary); opacity:.85' }), top = h('div', { style: 'position:absolute; top:0; bottom:0; width:2px; background:var(--frontground)' });
        const said = h('span', { style: 'flex:none; width:128px; text-align:right; font-variant-numeric:tabular-nums; font-size:12px; color:var(--muted)' });
        const row = h('div', { class: 'level-row', style: 'display:flex; align-items:center; gap:10px' }, h('div', { style: 'position:relative; flex:1; height:14px; border-radius:4px; overflow:hidden; background:var(--background3)' }, average, top), said);
        bars.append(row);
        return { average, top, said, row };
      });
      bars.replaceChildren(...rows.map(r => r.row));
      let counted = 0, drawn = 0;
      return samples => {
        for (let i = 0; i < samples.length; i++) { const c = i % format.channels, v = Math.abs(samples[i]); if (v > peaks[c]) peaks[c] = v; sums[c] += v * v; }
        counted += samples.length / format.channels;
        if (performance.now() - drawn < 80) return;
        drawn = performance.now();
        rows.forEach((r, c) => {
          const average = Math.sqrt(sums[c] / Math.max(1, counted)), across = v => Math.max(0, Math.min(100, (db(v) + 60) / 60 * 100)) + '%';
          r.average.style.width = across(average); r.top.style.left = across(peaks[c]);
          r.said.textContent = `peak ${db(peaks[c]).toFixed(1)} · avg ${db(average).toFixed(1)} dB`;
          r.row.dataset.peak = peaks[c].toFixed(3); r.row.dataset.average = average.toFixed(3);
          peaks[c] *= 0.93; sums[c] = 0;
        });
        counted = 0;
      };
    } };
  });

  // ---- XY scope -----------------------------------------------------------
  scope('XY scope', 'bx-shape-circle', 'One channel against the other: a sound\'s left across and its right up (a mono sound is a line, a wide one a cloud), a picture\'s red against its blue. A signal of one channel is drawn against itself a moment ago.', [360, 400], (win, state) => {
    const screen = h('canvas', { style: 'flex:1; min-height:0; width:100%; display:block; background:#0b130e' });
    S.layout(win, screen, S.bar(state));
    return { begin(format) {
      const two = format.channels > 1, lag = Math.max(1, Math.round(format.rate / 1760));
      let before = new Float32Array(lag), at = 0;
      return samples => {
        const [w, t] = fitted(screen), pen = screen.getContext('2d');
        // (What was drawn fades: the latest is brightest.)
        pen.fillStyle = 'rgba(11, 19, 14, 0.25)'; pen.fillRect(0, 0, w, t);
        pen.fillStyle = '#4be07a';
        for (let i = 0; i < samples.length; i += format.channels) {
          const x = samples[i], y = two ? samples[i + format.channels - 1] : before[at];
          if (!two) { before[at] = x; at = (at + 1) % lag; }
          pen.fillRect(w / 2 + x * w * 0.45, t / 2 - y * t * 0.45, 1.5, 1.5);
        }
      };
    } };
  });

  // ---- Tuner --------------------------------------------------------------
  const NOTES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
  /** The pitch of a sound, in Hz, from how far along it's most like itself again; 0 where it's too quiet or has none. */
  function pitchOf(x, rate) {
    let power = 0;
    for (const v of x) power += v * v;
    if (power / x.length < 1e-4) return 0;
    const least = Math.floor(rate / 2000), most = Math.min(x.length >> 1, Math.floor(rate / 50)), like = new Float32Array(most + 2);
    for (let lag = least; lag <= most + 1; lag++) { let sum = 0; for (let i = 0; i + lag < x.length; i++) sum += x[i] * x[i + lag]; like[lag] = sum / (x.length - lag); }
    // The first lag at which it's nearly as like itself as it ever is: not one of its multiples.
    let best = least;
    for (let lag = least; lag <= most; lag++) if (like[lag] > like[best]) best = lag;
    for (let lag = least + 1; lag < best; lag++) if (like[lag] > like[best] * 0.9 && like[lag] >= like[lag - 1] && like[lag] >= like[lag + 1]) { best = lag; break; }
    if (like[best] < power / x.length * 0.5 || best <= least || best >= most) return 0;
    // (Between two lags: where the curve through the three around the best one peaks.)
    const a = like[best - 1], b = like[best], c = like[best + 1], shift = a - 2 * b + c ? 0.5 * (a - c) / (a - 2 * b + c) : 0;
    return rate / (best + shift);
  }
  scope('Tuner', 'bx-music', 'The note a sound is nearest, and how far it is off it, in hundredths of the step to the next note. For a voice, a string, a tone: one pitch at a time.', [280, 220], (win, state) => {
    const note = h('div', { class: 'tuner-note', style: 'font-size:56px; font-weight:600; line-height:1' }, '–');
    const off = h('div', { class: 'tuner-off', style: 'color:var(--muted); font-variant-numeric:tabular-nums' });
    S.layout(win, h('div', { style: 'flex:1; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:8px' }, note, off), S.bar(state));
    return { begin(format) {
      const held = new Float32Array(4096);
      let have = 0;
      return samples => {
        for (let i = 0; i < samples.length; i += format.channels) {
          held[have++] = samples[i];
          if (have < held.length) continue;
          have = 0;
          const hz = pitchOf(held, format.rate);
          if (!hz) { note.textContent = '–'; off.textContent = ''; delete note.dataset.hz; continue; }
          const steps = 12 * Math.log2(hz / 440), nearest = Math.round(steps), cents = Math.round((steps - nearest) * 100);
          note.textContent = NOTES[((nearest + 9) % 12 + 12) % 12] + (4 + Math.floor((nearest + 9) / 12));
          note.dataset.hz = hz.toFixed(1);
          note.style.color = Math.abs(cents) <= 5 ? 'var(--primary)' : '';
          off.textContent = `${hz.toFixed(1)} Hz · ${cents > 0 ? '+' : ''}${cents} cents`;
        }
      };
    } };
  });
})();

// ===========================================================================
// Mixing
// ===========================================================================
// windows that change a signal as it passes, or make one of several.
//
//   Mixer             up to four signals added into one, a fader each
//   Channel splitter  a signal's channels, each on a cable of its own
//   Channel joiner    two or three signals as the channels of one
//   Modulator         one signal made louder and fainter by another
//   Equaliser         five bands of pitch, each raised or lowered
//   Interference      what goes wrong on the way: snow, hum, a ghost, a picture that rolls
//   Delay             the signal, later
//
// Where a window takes several signals, the first sets the pace and the kind
// of what comes out (its rate, its channels, a picture's lines): the others
// are taken as they come, frame for frame, and are silent while they have
// nothing. Needs the Signals plugin added first.
(() => {
  const S = window.noodleos.signals;
  const { h } = window.noodleos, TAU = 2 * Math.PI;
  const says = words => h('span', { style: 'flex:1; color:var(--muted); font-size:12px' }, words);
  const kind = f => f.line ? `a picture's signal, ${f.line} × ${f.lines}` : `${f.rate} Hz, ${f.channels} ${f.channels === 1 ? 'channel' : 'channels'}`;
  const column = (...rows) => h('div', { style: 'flex:1; min-height:0; overflow:auto; display:flex; flex-direction:column; justify-content:center; gap:10px; padding:14px 12px' }, ...rows);

  /** Frames waiting to be taken: a few seconds of them at most (the oldest go first). */
  const waiting = () => {
    let frames = [], channels = 1;
    return {
      connected: false,
      from(data) { channels = data.format.channels; frames = []; this.connected = true; return S.reading(data, samples => { frames.push(samples); if (frames.length > 400) frames.shift(); }, () => { this.connected = false; }); },
      /** The next frame's sample for a channel (the last it has, where it has fewer): 0 while there's none. */
      next: (() => { let piece = null, at = 0; return c => {
        if (c === 0) { if (!piece || at >= piece.length) { piece = frames.shift() ?? null; at = 0; } else at += channels; if (piece && at >= piece.length) { piece = frames.shift() ?? null; at = 0; } }
        return piece ? piece[at + Math.min(c, channels - 1)] ?? 0 : 0;
      }; })(),
    };
  };
  /** A signal passed on with each of its samples changed: `change(samples, at)` a piece, in place. */
  const through = (data, change) => ({ kind: 'stream', format: data.format,
    value: data.value.pipeThrough(new TransformStream({ transform(piece, controller) { const { at, samples } = S.unpack(piece); const moved = change(samples, at); controller.enqueue(S.pack(moved ?? at, samples)); } })) });
  /** A window with one signal in and one out, changed on the way. `begin(format)` gives what changes each piece. */
  const filter = (name, icon, description, size, build) => window.noodleos.registerPlugin({
    name, icon, description, desktop: { group: 'Signals' },
    node: {
      inputs: [{ name: 'signal', accepts: ['stream'] }],
      output: { produces: 'stream' },
      run(inputs, _output, ui) {
        const win = ui.window({ title: name, width: size[0], height: size[1] });
        const state = says('Cable a signal into this window.');
        const begin = build(win, state);
        inputs.on('signal', async data => { if (!S.isSignal(data, ui, name)) return null; state.textContent = kind(data.format); return through(data, begin(data.format)); });
      },
    },
  });

  // ---- Mixer --------------------------------------------------------------
  window.noodleos.registerPlugin({
    name: 'Mixer',
    icon: 'bx-slider',
    description: 'Up to four signals added into one, each as loud as its fader says. The first sets the pace and the kind of what comes out.',
    desktop: { group: 'Signals' },
    node: {
      inputs: ['1', '2', '3', '4'].map(name => ({ name, accepts: ['stream'] })),
      output: { produces: 'stream' },
      run(inputs, _output, ui) {
        const win = ui.window({ title: 'Mixer', width: 340, height: 250 });
        const levels = [100, 100, 100, 100], others = [waiting(), waiting(), waiting()], stops = [];
        const state = says('Cable signals into this window: the first sets the pace.');
        S.layout(win, column(...levels.map((_, n) => S.slider(`Signal ${n + 1}`, 0, 200, 1, 100, v => { levels[n] = v; }, v => v + '%').row)), S.bar(state));
        S.closing(win, () => stops.forEach(stop => stop?.()));
        inputs.on('1', async data => {
          if (!S.isSignal(data, ui, 'Mixer')) return null;
          state.textContent = kind(data.format);
          const channels = data.format.channels;
          return through(data, samples => {
            for (let i = 0; i < samples.length; i++) {
              let v = samples[i] * levels[0] / 100;
              others.forEach((other, n) => { if (other.connected) v += other.next(i % channels) * levels[n + 1] / 100; });
              samples[i] = v;
            }
          });
        });
        ['2', '3', '4'].forEach((name, n) => inputs.on(name, async data => { if (S.isSignal(data, ui, 'Mixer')) { stops[n]?.(); stops[n] = others[n].from(data); } return null; }));
      },
    },
  });

  // ---- Channel splitter and joiner ----------------------------------------
  window.noodleos.registerPlugin({
    name: 'Channel splitter',
    icon: 'bx-git-branch',
    description: 'A signal\'s channels, each on a cable of its own: a sound\'s left and right, a picture\'s red, green and blue. To change one and leave the others, with a Channel joiner after.',
    desktop: { group: 'Signals' },
    node: {
      inputs: [{ name: 'signal', accepts: ['stream'] }],
      output: { produces: 'stream' },
      run(inputs, output, ui) {
        const win = ui.window({ title: 'Channel splitter', width: 280, height: 200 });
        const rows = h('div', { style: 'flex:1; display:flex; flex-direction:column; justify-content:center' }), state = says('Cable a signal into this window.');
        let outs = [], stop = null;
        const over = () => { stop?.(); outs.forEach(o => { o.sent.end(); o.port.remove(); }); outs = []; };
        S.layout(win, rows, S.bar(state));
        S.closing(win, over);
        inputs.on('signal', async data => {
          if (!S.isSignal(data, ui, 'Channel splitter')) return null;
          over();
          const { channels, line } = data.format, names = line && channels === 3 ? ['red', 'green', 'blue'] : channels === 2 ? ['left', 'right'] : Array.from({ length: channels }, (_, c) => `channel ${c + 1}`);
          state.textContent = kind(data.format);
          rows.replaceChildren(...names.map(name => h('div', { 'data-channel': name, style: 'padding:9px 12px; border-bottom:1px solid var(--border); text-align:right' }, name)));
          // (An output for each, level with its row: made once the rows are there.)
          outs = names.map((name, c) => { const sent = S.sender({ ...data.format, channels: 1 }); const port = output.port(name, { produces: 'stream', beside: rows.children[c] }); port.emit(sent.emitted); return { sent, port }; });
          win.root.dispatchEvent(new Event('noodleos:windowmoved'));
          stop = S.reading(data, (samples, at) => outs.forEach((o, c) => o.sent.put(at, samples.filter((_, i) => i % channels === c))));
          return null;
        });
      },
    },
  });
  window.noodleos.registerPlugin({
    name: 'Channel joiner',
    icon: 'bx-git-merge',
    description: 'Two or three signals of one channel as the channels of one signal: what a Channel splitter took apart, put back. The first sets the pace; with a third cabled in, there are three channels.',
    desktop: { group: 'Signals' },
    node: {
      inputs: ['1', '2', '3'].map(name => ({ name, accepts: ['stream'] })),
      output: { produces: 'stream' },
      run(inputs, _output, ui) {
        const win = ui.window({ title: 'Channel joiner', width: 280, height: 130 });
        const others = [waiting(), waiting()], stops = [], state = says('Cable a signal into each input: the first sets the pace.');
        S.layout(win, h('div', { style: 'flex:1' }), S.bar(state));
        S.closing(win, () => stops.forEach(stop => stop?.()));
        inputs.on('1', async data => {
          if (!S.isSignal(data, ui, 'Channel joiner')) return null;
          const has = data.format.channels, channels = others[1].connected ? 3 : 2, format = { ...data.format, channels };
          state.textContent = kind(format);
          return { kind: 'stream', format, value: data.value.pipeThrough(new TransformStream({ transform(piece, controller) {
            const { at, samples } = S.unpack(piece), frames = samples.length / has, out = new Float32Array(frames * channels);
            for (let n = 0; n < frames; n++) { out[n * channels] = samples[n * has]; for (let c = 1; c < channels; c++) out[n * channels + c] = others[c - 1].next(0); }
            controller.enqueue(S.pack(at, out));
          } })) };
        });
        ['2', '3'].forEach((name, n) => inputs.on(name, async data => { if (S.isSignal(data, ui, 'Channel joiner')) { stops[n]?.(); stops[n] = others[n].from(data); } return null; }));
      },
    },
  });

  // ---- Modulator ----------------------------------------------------------
  window.noodleos.registerPlugin({
    name: 'Modulator',
    icon: 'bx-pulse',
    description: 'One signal made louder and fainter by another: a slow wave makes a tremolo, a fast one a metallic ring, a picture shows through another. The first input is what\'s heard; the second shapes it.',
    desktop: { group: 'Signals' },
    node: {
      inputs: [{ name: 'signal', accepts: ['stream'] }, { name: 'by', accepts: ['stream'] }],
      output: { produces: 'stream' },
      run(inputs, _output, ui) {
        const win = ui.window({ title: 'Modulator', width: 320, height: 150 });
        const by = waiting(), state = says('Cable a signal in, and another to shape it by.');
        let depth = 100, stop = null;
        S.layout(win, column(S.slider('Depth', 0, 100, 1, depth, v => { depth = v; }, v => v + '%').row), S.bar(state));
        S.closing(win, () => stop?.());
        inputs.on('signal', async data => {
          if (!S.isSignal(data, ui, 'Modulator')) return null;
          state.textContent = kind(data.format);
          const channels = data.format.channels;
          return through(data, samples => { for (let i = 0; i < samples.length; i++) { const d = depth / 100, shape = by.connected ? by.next(i % channels) : 1; samples[i] *= 1 - d + d * shape; } });
        });
        inputs.on('by', async data => { if (S.isSignal(data, ui, 'Modulator')) { stop?.(); stop = by.from(data); } return null; });
      },
    },
  });

  // ---- Equaliser ----------------------------------------------------------
  const BANDS = [80, 320, 1250, 5000, 12000];
  filter('Equaliser', 'bx-equalizer', 'Five bands of pitch, from the lowest to the highest, each raised or lowered by up to 15 dB. What the filters\' low-pass and high-pass do bluntly, done by degrees.', [340, 290], win => {
    const gains = BANDS.map(() => 0);
    S.layout(win, column(...BANDS.map((f, n) => S.slider(f >= 1000 ? f / 1000 + ' kHz' : f + ' Hz', -15, 15, 1, 0, v => { gains[n] = v; }, v => (v > 0 ? '+' : '') + v + ' dB').row)), S.bar(says('')));
    return format => {
      // A band is a filter of two steps back (a "biquad"): what it remembers, a channel each.
      const memory = BANDS.map(() => new Float32Array(format.channels * 4));
      return samples => {
        BANDS.forEach((freq, n) => {
          if (!gains[n] || freq >= format.rate / 2) return;
          const a = 10 ** (gains[n] / 40), w = TAU * freq / format.rate, alpha = Math.sin(w) / 2, cos = Math.cos(w);
          const b0 = 1 + alpha * a, b1 = -2 * cos, b2 = 1 - alpha * a, a0 = 1 + alpha / a, a1 = -2 * cos, a2 = 1 - alpha / a, m = memory[n];
          for (let i = 0; i < samples.length; i++) {
            const k = (i % format.channels) * 4, x = samples[i], y = (b0 * x + b1 * m[k] + b2 * m[k + 1] - a1 * m[k + 2] - a2 * m[k + 3]) / a0;
            m[k + 1] = m[k]; m[k] = x; m[k + 3] = m[k + 2]; m[k + 2] = y;
            samples[i] = y;
          }
        });
      };
    };
  });

  // ---- Interference -------------------------------------------------------
  filter('Interference', 'bx-cloud-lightning', 'What goes wrong with a signal on its way: snow (noise), hum (a slow wave over it), a ghost (itself again, fainter and later), and for a picture a roll (it slides up the screen). To see what the filters are for.', [340, 250], win => {
    const set = { snow: 0, hum: 0, ghost: 0, roll: 0 };
    S.layout(win, column(...Object.keys(set).map(key => S.slider(key[0].toUpperCase() + key.slice(1), 0, 100, 1, 0, v => { set[key] = v; }, v => v + '%').row)), S.bar(says('')));
    return format => {
      const { channels, rate, line, length } = format, late = (line ? 14 : Math.round(rate * 0.04)) * channels, past = new Float32Array(Math.max(late * 2, channels));
      let write = 0, frame = 0, rolled = 0;
      return (samples, at) => {
        for (let i = 0; i < samples.length; i++) {
          if (i % channels === 0) frame++;
          let v = samples[i];
          if (set.ghost) v += past[(write - late + past.length) % past.length] * set.ghost / 130;
          past[write] = samples[i]; write = (write + 1) % past.length;
          // (A hum is fifty waves a second on a sound, three bars down a picture, drifting.)
          if (set.hum) v += Math.sin(line ? TAU * (3 * (at + i / channels) / length + frame / rate / 4) : TAU * 50 * frame / rate) * set.hum / 250;
          if (set.snow) v += (Math.random() * 2 - 1) * set.snow / 100;
          samples[i] = v;
        }
        if (!line || !set.roll) return at;
        rolled += samples.length / channels * set.roll / 400;        // (so many lines up, for every piece that passes)
        return (at + Math.floor(rolled / line) * line) % length;
      };
    };
  });

  // ---- Delay --------------------------------------------------------------
  filter('Delay', 'bx-time-five', 'The signal, later: by up to two seconds. To line one signal up with another, or (into a Mixer with the signal itself) for an echo you can time.', [320, 150], win => {
    let seconds = 0.25;
    S.layout(win, column(S.slider('Later by', 0, 2, 0.01, seconds, v => { seconds = v; }, v => v.toFixed(2) + ' s').row), S.bar(says('')));
    return format => {
      const past = new Float32Array(Math.ceil(format.rate * 2) * format.channels + format.channels);
      let write = 0;
      return samples => {
        const late = Math.round(seconds * format.rate) * format.channels;
        for (let i = 0; i < samples.length; i++) { const now = samples[i]; samples[i] = late ? past[(write - late + past.length) % past.length] : now; past[write] = now; write = (write + 1) % past.length; }
      };
    };
  });
})();

// ===========================================================================
// The recorder
// ===========================================================================
// a signal kept as a file. A sound's is recorded from when
// you press the button to when you press it again, and written as a WAV; a
// picture's is written as it stands, as a PNG. Into the folder the file view
// shows (or to your downloads, where no folder is shown).
//
(() => {
  const S = window.noodleos.signals;
  const { h } = window.noodleos, F = window.noodleos.files;
  const stamp = () => { const d = new Date(), two = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}.${two(d.getMinutes())}.${two(d.getSeconds())}`; };
  /** Samples (from -1 to 1, a frame's channels side by side) as a WAV file's bytes: 16 bits a sample. */
  function wav(pieces, rate, channels) {
    const count = pieces.reduce((n, p) => n + p.length, 0), out = new DataView(new ArrayBuffer(44 + count * 2));
    const text = (at, s) => { for (let i = 0; i < s.length; i++) out.setUint8(at + i, s.charCodeAt(i)); };
    text(0, 'RIFF'); out.setUint32(4, 36 + count * 2, true); text(8, 'WAVEfmt '); out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, channels, true);
    out.setUint32(24, rate, true); out.setUint32(28, rate * channels * 2, true); out.setUint16(32, channels * 2, true); out.setUint16(34, 16, true); text(36, 'data'); out.setUint32(40, count * 2, true);
    let at = 44;
    for (const piece of pieces) for (const v of piece) { out.setInt16(at, Math.round(Math.max(-1, Math.min(1, v)) * 32767), true); at += 2; }
    return new Uint8Array(out.buffer);
  }
  window.noodleosSignalWav = wav;
  window.noodleos.registerPlugin({
    name: 'Recorder',
    icon: 'bx-radio-circle-marked',
    description: 'Keeps a signal as a file: a sound recorded between two presses of the button, as a WAV; a picture as it stands, as a PNG. Written into the folder the file view shows.',
    desktop: { group: 'Signals' },
    node: {
      inputs: [{ name: 'signal', accepts: ['stream'] }],
      output: { produces: 'file' },
      run(inputs, output, ui) {
        const win = ui.window({ title: 'Recorder', width: 320, height: 150 });
        const state = h('span', { class: 'recorder-state', style: 'flex:1; color:var(--muted); font-size:12px' }, 'Cable a signal into this window.');
        const told = h('div', { class: 'recorder-told', style: 'flex:1; display:grid; place-items:center; padding:12px; text-align:center; font-variant-numeric:tabular-nums' });
        let format = null, stop = null, pieces = null, frames = 0, picture = null;
        /** Bytes under a name: in the folder shown (beside nothing of that name), or to the downloads. */
        async function keep(name, bytes, mime) {
          const here = ui.folder();
          if (!here) { h('a', { href: URL.createObjectURL(new Blob([bytes], { type: mime })), download: name }).click(); told.textContent = `Saved "${name}" to your downloads.`; return; }
          try {
            const path = F.join(here.path, name);
            await F.write(here.targetId, path, bytes);
            told.textContent = `Saved "${name}" in ${here.name || 'the top'}.`; told.dataset.saved = name;
            ui.refresh();
            output.emit({ kind: 'file', value: { path, name, mime, target: here.targetId, url: F.url(here.targetId, path) } });
          } catch (e) { ui.notify(`Recorder: ${e.message}`, 'error'); }
        }
        const button = S.button('bx-radio-circle', 'Record, or stop and save', async () => {
          if (!format) return;
          if (format.line) {
            // A picture: as it stands now.
            const sheet = h('canvas', { width: format.line, height: format.lines }), pen = sheet.getContext('2d'), image = pen.createImageData(format.line, format.lines);
            for (let i = 0; i < format.line * format.lines; i++) { for (let c = 0; c < 3; c++) image.data[i * 4 + c] = (picture[i * format.channels + Math.min(c, format.channels - 1)] + 1) * 127.5; image.data[i * 4 + 3] = 255; }
            pen.putImageData(image, 0, 0);
            keep(`signal ${stamp()}.png`, new Uint8Array(await (await new Promise(done => sheet.toBlob(done, 'image/png'))).arrayBuffer()), 'image/png');
          } else if (pieces) {
            const made = wav(pieces, format.rate, format.channels);
            pieces = null; button.style.color = '';
            keep(`recording ${stamp()}.wav`, made, 'audio/wav');
          } else { pieces = []; frames = 0; button.style.color = 'var(--danger)'; told.textContent = 'Recording…'; delete told.dataset.saved; }
        });
        S.layout(win, told, S.bar(state, button));
        S.closing(win, () => stop?.());
        inputs.on('signal', async data => {
          if (!S.isSignal(data, ui, 'Recorder')) return null;
          stop?.();
          format = data.format; pieces = null; button.style.color = '';
          picture = format.line ? new Float32Array(format.line * format.lines * format.channels).fill(-1) : null;
          state.textContent = format.line ? `a picture's signal, ${format.line} × ${format.lines}` : `${format.rate} Hz, ${format.channels === 1 ? 'mono' : format.channels + ' channels'}`;
          told.textContent = format.line ? 'Press the button to save the picture as it stands.' : 'Press the button to record, and again to stop and save.';
          stop = S.reading(data, (samples, at) => {
            if (picture) { for (let k = 0; k < samples.length; k++) picture[(at * format.channels + k) % picture.length] = samples[k]; return; }
            // (Ten minutes at most: it's all held in memory until it's saved.)
            if (!pieces || frames > format.rate * 600) return;
            pieces.push(samples); frames += samples.length / format.channels;
            told.textContent = `Recording… ${(frames / format.rate).toFixed(1)} s`; told.dataset.seconds = (frames / format.rate).toFixed(1);
          });
          return null;
        });
      },
    },
  });
})();

// ===========================================================================
// The codes' windows
// ===========================================================================
(() => {
  const S = window.noodleos.signals, { dtmf, morse, modem, slowscan } = window.noodleosSignalCodes;
  const KEYS = dtmf.keys, WIDE = slowscan.width, TALL = slowscan.height;
  // =======================================================================
  // The windows
  // =======================================================================
  const { h } = window.noodleos, RATE = 22050;
  const says = words => h('span', { style: 'flex:1; color:var(--muted); font-size:12px' }, words);
  /** Send a sound out as it would be heard: a new stream, the samples as time passes. Gives what stops it. */
  const sending = (output, samples, over) => {
    const out = S.sender({ rate: RATE, channels: 1 });
    output.emit(out.emitted);
    let at = 0;
    const stop = S.clock(RATE, frames => { if (at < samples.length) out.put(at, samples.slice(at, at + frames)); at += frames; if (at >= samples.length) { stop(); out.end(); over?.(); } });
    return () => { stop(); out.end(); };
  };
  /** A window that makes text into sound: a box to write in (or a text cabled in), and Send. */
  const keyer = (name, icon, description, encode, placeholder) => window.noodleos.registerPlugin({
    name, icon, description, desktop: { group: 'Signals' },
    node: {
      inputs: [{ name: 'text', accepts: ['text'] }],
      output: { produces: 'stream' },
      run(inputs, output, ui) {
        const win = ui.window({ title: name, width: 360, height: 180 });
        const text = h('textarea', { placeholder, 'aria-label': 'What to send', style: 'flex:1; min-height:0; margin:10px; resize:none; font:inherit; color:inherit; background:var(--background2); border:1px solid var(--border); border-radius:8px; padding:8px' });
        const state = says('');
        let stop = null;
        const send = () => { stop?.(); if (!text.value.trim()) return; state.textContent = 'sending…'; stop = sending(output, encode(text.value, RATE), () => { state.textContent = 'sent'; }); };
        S.layout(win, text, S.bar(state, S.button('bx-send', 'Send', send)));
        S.closing(win, () => stop?.());
        inputs.on('text', async data => { text.value = data.value; send(); return null; });
      },
    },
  });
  /** A window that hears text in a sound: what it has made out so far, also sent on as text. */
  const reader = (name, icon, description, decoder) => window.noodleos.registerPlugin({
    name, icon, description, desktop: { group: 'Signals' },
    node: {
      inputs: [{ name: 'signal', accepts: ['stream'] }],
      output: { produces: 'text' },
      run(inputs, output, ui) {
        const win = ui.window({ title: name, width: 360, height: 180 });
        const heard = h('pre', { class: 'signal-heard', style: 'flex:1; min-height:0; margin:0; padding:12px; overflow:auto; white-space:pre-wrap; overflow-wrap:anywhere; font:14px/1.5 ui-monospace, Menlo, Consolas, monospace; user-select:text' });
        const state = says('Cable a sound into this window.');
        let stop = null;
        S.layout(win, heard, S.bar(state, S.button('bx-eraser', 'Clear', () => { heard.textContent = ''; })));
        S.closing(win, () => stop?.());
        inputs.on('signal', async data => {
          if (!S.isSignal(data, ui, name)) return null;
          stop?.();
          state.textContent = `listening, ${data.format.rate} Hz`;
          const channels = data.format.channels;
          const take = decoder(data.format.rate, said => { heard.textContent += said; heard.scrollTop = heard.scrollHeight; output.emit({ kind: 'text', value: heard.textContent }); });
          // (The first channel is listened to.)
          stop = S.reading(data, samples => take(channels === 1 ? samples : samples.filter((_, i) => i % channels === 0)));
          return null;
        });
      },
    },
  });

  keyer('Morse keyer', 'bx-dots-horizontal-rounded', 'Text as Morse code: dots and dashes of a tone. Into a Speaker to hear it, into a Morse reader to have it back.', (text, rate) => morse.encode(text, rate), 'CQ CQ DE NOODLE');
  reader('Morse reader', 'bx-dots-horizontal-rounded', 'Hears Morse code in a sound and writes the letters down. Its speed is found from the dots and dashes themselves.', (rate, heard) => morse.decoder(rate, heard));
  keyer('Modem sender', 'bx-transfer', 'Any text as two tones, a hundred bits a second: what a modem does. Into a Modem receiver to have it back.', (text, rate) => modem.encode(text, rate), 'Anything at all: ünïcödé too');
  reader('Modem receiver', 'bx-transfer', 'Hears a Modem sender\'s tones and writes down the text they carry.', (rate, heard) => modem.decoder(rate, heard));
  reader('Touch-tone reader', 'bx-dialpad', 'Hears a telephone\'s key tones and writes down the keys.', (rate, heard) => dtmf.decoder(rate, heard));

  window.noodleos.registerPlugin({
    name: 'Touch-tone pad',
    icon: 'bx-dialpad-alt',
    description: 'A telephone\'s keys, each the two tones it is. Into a Speaker to hear them, into a Touch-tone reader to have the keys back.',
    desktop: { group: 'Signals' },
    node: {
      output: { produces: 'stream' },
      run(_inputs, output, ui) {
        const win = ui.window({ title: 'Touch-tone pad', width: 260, height: 300 });
        const dialled = says('');
        let stop = null;
        const press = key => { stop?.(); dialled.textContent += key; stop = sending(output, dtmf.encode(key, RATE)); };
        S.layout(win,
          h('div', { style: 'flex:1; display:grid; grid-template-columns:repeat(4,1fr); gap:6px; padding:12px' }, ...[...KEYS].map(key => h('button', { class: 'btn', 'data-key': key, style: 'font-size:18px; font-weight:600', onclick: () => press(key) }, key))),
          S.bar(dialled, S.button('bx-eraser', 'Clear', () => { dialled.textContent = ''; })));
        S.closing(win, () => stop?.());
      },
    },
  });

  window.noodleos.registerPlugin({
    name: 'Slow-scan sender',
    icon: 'bx-tv',
    description: 'A picture as sound: each line a tone that rises with its pixels\' brightness, ten seconds a picture. Cable a picture\'s signal in (a Signal source, a Test card, a Camera), press Send, and cable the sound into a Speaker or a Slow-scan receiver.',
    desktop: { group: 'Signals' },
    node: {
      inputs: [{ name: 'picture', accepts: ['stream'] }],
      output: { produces: 'stream' },
      run(inputs, output, ui) {
        const win = ui.window({ title: 'Slow-scan sender', width: 300, height: 290 });
        const shown = h('canvas', { width: WIDE, height: TALL, style: 'flex:1; min-height:0; width:100%; object-fit:contain; image-rendering:pixelated; background:#000' });
        const state = says('Cable a picture\'s signal into this window.');
        let picture = null, size = null, stopReading = null, stopSending = null;
        const draw = () => {
          const pen = shown.getContext('2d'), image = pen.createImageData(WIDE, TALL);
          for (let y = 0; y < TALL; y++) for (let x = 0; x < WIDE; x++) for (let c = 0; c < 4; c++)
            image.data[(y * WIDE + x) * 4 + c] = c === 3 ? 255 : (picture[(Math.floor(y * size[1] / TALL) * size[0] + Math.floor(x * size[0] / WIDE)) * 3 + c] + 1) * 127.5;
          pen.putImageData(image, 0, 0);
        };
        const send = S.button('bx-send', 'Send what\'s shown', () => { if (!picture) return; stopSending?.(); state.textContent = 'sending…'; stopSending = sending(output, slowscan.encode(picture, size[0], size[1], RATE), () => { state.textContent = 'sent'; }); });
        S.layout(win, shown, S.bar(state, send));
        S.closing(win, () => { stopReading?.(); stopSending?.(); });
        inputs.on('picture', async data => {
          if (!S.isSignal(data, ui, 'Slow-scan sender')) return null;
          if (!data.format.line || data.format.channels !== 3) { ui.notify('Slow-scan sender: this signal isn\'t a picture\'s', 'error'); return null; }
          stopReading?.();
          size = [data.format.line, data.format.lines];
          picture = new Float32Array(size[0] * size[1] * 3).fill(-1);
          state.textContent = `a picture, ${size[0]} × ${size[1]}`;
          let drawn = 0;
          stopReading = S.reading(data, (samples, at) => {
            // (Each piece says where in the picture it is: it's put there.)
            for (let k = 0; k < samples.length; k++) picture[(at * 3 + k) % picture.length] = samples[k];
            if (performance.now() - drawn > 200) { drawn = performance.now(); draw(); }
          });
          return null;
        });
      },
    },
  });

  window.noodleos.registerPlugin({
    name: 'Slow-scan receiver',
    icon: 'bx-tv',
    description: 'Hears a Slow-scan sender\'s sound and draws the picture it carries, line by line as it arrives. Its output is that picture\'s signal.',
    desktop: { group: 'Signals' },
    node: {
      inputs: [{ name: 'signal', accepts: ['stream'] }],
      output: { produces: 'stream' },
      run(inputs, output, ui) {
        const win = ui.window({ title: 'Slow-scan receiver', width: 300, height: 290 });
        const shown = h('canvas', { class: 'slowscan-shown', width: WIDE, height: TALL, style: 'flex:1; min-height:0; width:100%; object-fit:contain; image-rendering:pixelated; background:#000' });
        const state = says('Cable a Slow-scan sender\'s sound into this window.');
        let stop = null, out = null;
        S.layout(win, shown, S.bar(state));
        S.closing(win, () => { stop?.(); out?.end(); });
        inputs.on('signal', async data => {
          if (!S.isSignal(data, ui, 'Slow-scan receiver')) return null;
          stop?.(); out?.end();
          out = S.sender({ rate: WIDE * TALL, channels: 3, line: WIDE, lines: TALL, length: WIDE * TALL });
          output.emit(out.emitted);
          const pen = shown.getContext('2d'), channels = data.format.channels;
          const take = slowscan.decoder(data.format.rate, (y, row) => {
            const image = pen.createImageData(WIDE, 1);
            for (let x = 0; x < WIDE; x++) { for (let c = 0; c < 3; c++) image.data[x * 4 + c] = (row[x * 3 + c] + 1) * 127.5; image.data[x * 4 + 3] = 255; }
            pen.putImageData(image, 0, y);
            shown.dataset.lines = String(y + 1);
            state.textContent = `line ${y + 1} of ${TALL}`;
            out.put(y * WIDE, row);
          });
          stop = S.reading(data, samples => take(channels === 1 ? samples : samples.filter((_, i) => i % channels === 0)));
          return null;
        });
      },
    },
  });
})();

})();
