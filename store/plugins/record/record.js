// Record: things caught as they happen, and saved as files into the folder
// the file view shows (or to your downloads, on Home).
//
//   Screen recorder   the screen, a window or a tab, as a video
//   Voice memo        the microphone, as a sound file
//   Camera snapshot   a photo from the camera
//   Grab a frame      (a video's menu) a still from it, or a few seconds as a GIF
//   Trim sound        (a sound's menu) cut to a part of it, faded and made louder, as a WAV
//
// Nothing is sent anywhere: the browser records, and the file is written to
// the storage like any upload. Each window is this device's alone.
(() => {
  const { T, h, open } = window.noodleos.toolkit;
  const F = window.noodleos.files;
  const stamp = () => { const d = new Date(), two = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}.${two(d.getMinutes())}.${two(d.getSeconds())}`; };
  const clock = seconds => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

  /** A file under a name: into `dir` of `target` (or the folder shown; or, with neither, the downloads). What it was called. */
  async function keep(ui, name, blob, target, dir) {
    const here = target ? { targetId: target, path: dir } : ui.folder();
    if (!here) { h('a', { href: URL.createObjectURL(blob), download: name }).click(); ui.notify(T('Saved "{name}" to your downloads.', { name })); return name; }
    const taken = new Set((await F.list(here.targetId, here.path)).map(f => f.name));
    let free = name;
    for (let n = 1; taken.has(free); n++) free = name.replace(/(\.[^.]*)?$/, ext => ` (${n})${ext}`);
    await F.write(here.targetId, F.join(here.path, free), new Uint8Array(await blob.arrayBuffer()));
    ui.notify(T('Saved "{name}".', { name: free }));
    ui.refresh();
    return free;
  }
  const stopAll = stream => stream?.getTracks().forEach(t => t.stop());
  const whenClosed = (win, run) => { const before = win.onClose; win.onClose = () => { run(); before?.(); }; };

  /** A window that records a stream between two presses of its button, and saves what it recorded. */
  function recorder(name, icon, description, size, wants, kinds, called) {
    window.noodleos.registerPlugin({
      name, icon, description,
      desktop: {
        group: 'Record',
        run(ui) {
          const { win, body } = open(ui, T(name), ...size);
          const says = h('div', { class: 'record-says', style: 'flex:1; display:grid; place-items:center; text-align:center; font-size:22px; font-variant-numeric:tabular-nums' }, '0:00');
          const note = h('div', { class: 'tl-muted', style: 'text-align:center' }, T('Saved into the folder the file view shows.'));
          const go = h('button', { class: 'btn btn-accent' }, h('i', { class: 'bx bx-radio-circle-marked' }), ' ', T('Record'));
          let stream = null, taking = null, ticking = null;
          const done = () => { clearInterval(ticking); stopAll(stream); stream = null; taking = null; go.lastChild.textContent = T('Record'); };
          go.onclick = async () => {
            if (taking) { taking.stop(); return; }
            try { stream = await wants(); }
            catch (e) { note.textContent = T("That couldn't be recorded: {why}", { why: e.message }); return; }
            const kind = kinds.find(k => MediaRecorder.isTypeSupported(k.mime)) ?? kinds[kinds.length - 1], pieces = [], began = Date.now();
            taking = new MediaRecorder(stream, { mimeType: kind.mime });
            taking.ondataavailable = e => { if (e.data.size) pieces.push(e.data); };
            taking.onstop = async () => {
              done();
              try { says.dataset.saved = await keep(ui, `${called} ${stamp()}.${kind.ext}`, new Blob(pieces, { type: kind.mime })); note.textContent = T('Saved "{name}".', { name: says.dataset.saved }); }
              catch (e) { note.textContent = e.message; }
            };
            // (Whoever stops sharing from the browser's own bar has stopped the recording.)
            stream.getTracks().forEach(t => t.addEventListener('ended', () => taking?.state === 'recording' && taking.stop()));
            taking.start(1000);
            go.lastChild.textContent = T('Stop and save'); delete says.dataset.saved;
            ticking = setInterval(() => { says.textContent = clock((Date.now() - began) / 1000); }, 500);
          };
          whenClosed(win, () => { if (taking?.state === 'recording') taking.stop(); else done(); });
          body.append(says, note, h('div', { class: 'tl-row', style: 'justify-content:center' }, go));
          win.show();
        },
      },
    });
  }
  recorder('Screen recorder', 'bx-desktop', T('Records the screen, a window or a tab as a video, and saves it into the folder shown.'), [300, 190],
    () => navigator.mediaDevices.getDisplayMedia({ video: true, audio: true }), [{ mime: 'video/webm;codecs=vp9,opus', ext: 'webm' }, { mime: 'video/webm', ext: 'webm' }, { mime: 'video/mp4', ext: 'mp4' }], 'screen');
  recorder('Voice memo', 'bx-microphone', T('Records the microphone, and saves it as a sound file into the folder shown.'), [280, 190],
    () => navigator.mediaDevices.getUserMedia({ audio: true }), [{ mime: 'audio/ogg;codecs=opus', ext: 'ogg' }, { mime: 'audio/webm;codecs=opus', ext: 'weba' }, { mime: 'audio/mp4', ext: 'm4a' }], 'memo');

  window.noodleos.registerPlugin({
    name: 'Camera snapshot',
    icon: 'bx-camera',
    description: T('Takes a photo with the camera, and saves it into the folder shown.'),
    desktop: {
      group: 'Record',
      async run(ui) {
        const { win, body } = open(ui, T('Camera snapshot'), 420, 400);
        const video = h('video', { autoplay: true, playsinline: true, muted: true, style: 'width:100%; flex:1; min-height:0; background:#000; border-radius:8px; object-fit:contain' });
        const says = h('span', { class: 'tl-muted tl-grow snapshot-says' });
        let stream = null;
        const take = h('button', { class: 'btn btn-accent', disabled: true }, h('i', { class: 'bx bx-camera' }), ' ', T('Take'));
        take.onclick = async () => {
          const sheet = h('canvas', { width: video.videoWidth, height: video.videoHeight });
          sheet.getContext('2d').drawImage(video, 0, 0);
          try { says.dataset.saved = await keep(ui, `photo ${stamp()}.jpg`, await new Promise(done => sheet.toBlob(done, 'image/jpeg', 0.92))); says.textContent = says.dataset.saved; }
          catch (e) { says.textContent = e.message; }
        };
        whenClosed(win, () => stopAll(stream));
        body.append(video, h('div', { class: 'tl-row' }, says, take));
        win.show();
        try { stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1920 }, height: { ideal: 1080 } } }); video.srcObject = stream; video.onloadedmetadata = () => { take.disabled = false; }; }
        catch (e) { says.textContent = T("The camera couldn't be used: {why}", { why: e.message }); }
      },
    },
  });

  // -- A still, or a few seconds, out of a video ----------------------------------------------------------------------
  function grab(file, ui) {
    const { win, body } = open(ui, T('Grab a frame') + ': ' + file.fileName, 600, 470);
    const video = h('video', { controls: true, playsinline: true, crossorigin: 'anonymous', src: F.url(file.targetId, file.filePath), style: 'width:100%; flex:1; min-height:0; background:#000; border-radius:8px' });
    const says = h('span', { class: 'tl-muted tl-grow grab-says' }), base = file.fileName.replace(/\.[^.]*$/, ''), dir = F.parent(file.filePath);
    const frame = (width = video.videoWidth) => { const sheet = h('canvas', { width, height: Math.round(width * video.videoHeight / video.videoWidth) }); sheet.getContext('2d').drawImage(video, 0, 0, sheet.width, sheet.height); return sheet; };
    const saved = async (name, blob) => { try { says.dataset.saved = await keep(ui, name, blob, file.targetId, dir); says.textContent = says.dataset.saved; } catch (e) { says.textContent = e.message; } };
    const still = h('button', { class: 'btn btn-accent' }, h('i', { class: 'bx bx-image' }), ' ', T('Save this frame'));
    still.onclick = async () => { video.pause(); saved(`${base} (at ${video.currentTime.toFixed(1)}s).png`, await new Promise(done => frame().toBlob(done, 'image/png'))); };
    const seconds = h('select', { 'aria-label': T('How long') }, ...[2, 3, 5, 8].map(n => h('option', { value: n }, T('{n} s', { n }))));
    const moving = h('button', { class: 'btn' }, T('GIF from here'));
    moving.onclick = async () => {
      // Ten frames a second, 360 wide: each is the video moved to that moment and drawn.
      video.pause(); moving.disabled = true;
      const from = video.currentTime, frames = [], count = Math.round(Math.min(Number(seconds.value), video.duration - from) * 10);
      for (let n = 0; n < count; n++) {
        says.textContent = T('Frame {n} of {all}…', { n: n + 1, all: count });
        await new Promise(done => { video.addEventListener('seeked', done, { once: true }); video.currentTime = from + n / 10; });
        frames.push(frame(Math.min(360, video.videoWidth)));
      }
      moving.disabled = false;
      if (frames.length) saved(`${base} (from ${from.toFixed(1)}s).gif`, new Blob([window.noodleosImages.gif(frames, 10)], { type: 'image/gif' }));
    };
    // (The GIF is made by the Images plugin's writer: offered where that plugin is added.)
    body.append(video, h('div', { class: 'tl-row' }, says, ...(window.noodleosImages?.gif ? [seconds, moving] : []), still));
    win.show();
  }

  // -- A part of a sound ----------------------------------------------------------------------------------------------
  /** `channels` (each its samples) from `from` to `to` seconds, faded in and out over those seconds, and (if asked) as loud as it goes. */
  function trimmed(channels, rate, { from = 0, to = Infinity, fadeIn = 0, fadeOut = 0, loud = false } = {}) {
    const a = Math.max(0, Math.round(from * rate)), b = Math.min(channels[0].length, Math.round(Math.min(to, 1e9) * rate));
    const out = channels.map(c => c.slice(a, Math.max(a, b))), length = out[0].length;
    const peak = Math.max(...out.map(c => c.reduce((m, v) => Math.max(m, Math.abs(v)), 0)));
    const gain = loud && peak > 0 ? 0.98 / peak : 1, rise = Math.min(length, Math.round(fadeIn * rate)), fall = Math.min(length, Math.round(fadeOut * rate));
    for (const c of out) for (let i = 0; i < length; i++) c[i] *= gain * (i < rise ? i / rise : 1) * (i >= length - fall ? (length - 1 - i) / fall : 1);
    return out;
  }
  /** Channels of samples (-1 to 1) as a WAV file's bytes, 16 bits a sample. */
  function wav(channels, rate) {
    const length = channels[0].length, count = length * channels.length, out = new DataView(new ArrayBuffer(44 + count * 2));
    const text = (at, s) => { for (let i = 0; i < s.length; i++) out.setUint8(at + i, s.charCodeAt(i)); };
    text(0, 'RIFF'); out.setUint32(4, 36 + count * 2, true); text(8, 'WAVEfmt '); out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, channels.length, true);
    out.setUint32(24, rate, true); out.setUint32(28, rate * channels.length * 2, true); out.setUint16(32, channels.length * 2, true); out.setUint16(34, 16, true); text(36, 'data'); out.setUint32(40, count * 2, true);
    for (let i = 0, at = 44; i < length; i++) for (const c of channels) { out.setInt16(at, Math.round(Math.max(-1, Math.min(1, c[i])) * 32767), true); at += 2; }
    return new Uint8Array(out.buffer);
  }
  window.noodleosRecord = { trimmed, wav };

  async function trim(file, ui) {
    const { win, body } = open(ui, T('Trim sound') + ': ' + file.fileName, 560, 360);
    const says = h('span', { class: 'tl-muted tl-grow trim-says' }, T('Reading…'));
    body.append(says);
    win.show();
    let sound;
    try { const audio = new AudioContext(); sound = await audio.decodeAudioData((await F.read(file.targetId, file.filePath)).buffer); audio.close(); }
    catch (e) { says.textContent = T("That sound couldn't be read: {why}", { why: e.message }); return; }
    const channels = Array.from({ length: sound.numberOfChannels }, (_, n) => sound.getChannelData(n)), rate = sound.sampleRate, all = sound.duration;
    const sheet = h('canvas', { width: 1040, height: 240, style: 'width:100%; flex:1; min-height:0; border-radius:8px; background:var(--background2)' }), pen = sheet.getContext('2d');
    const range = (label, value) => h('input', { type: 'range', min: 0, max: all, step: 0.01, value, 'aria-label': label, class: 'tl-grow' });
    const from = range(T('From'), 0), to = range(T('To'), all);
    const number = (label, value) => h('input', { type: 'number', min: 0, max: 30, step: 0.1, value, 'aria-label': label, style: 'width:60px' });
    const fadeIn = number(T('Fade in, seconds'), 0), fadeOut = number(T('Fade out, seconds'), 0), loud = h('input', { type: 'checkbox' });
    const asked = () => ({ from: Math.min(+from.value, +to.value), to: Math.max(+from.value, +to.value), fadeIn: +fadeIn.value || 0, fadeOut: +fadeOut.value || 0, loud: loud.checked });
    function draw() {
      // The whole sound's outline, the part that stays bright.
      const { width, height } = sheet, a = asked(), mono = channels[0], per = mono.length / width, ink = getComputedStyle(body);
      pen.clearRect(0, 0, width, height);
      for (let x = 0; x < width; x++) {
        let peak = 0;
        for (let i = Math.floor(x * per), end = Math.floor((x + 1) * per); i < end; i += Math.max(1, Math.floor(per / 64))) peak = Math.max(peak, Math.abs(mono[i]));
        const at = x / width * all;
        pen.fillStyle = at >= a.from && at <= a.to ? ink.getPropertyValue('--primary') || '#3b82f6' : ink.getPropertyValue('--muted') || '#888';
        pen.globalAlpha = at >= a.from && at <= a.to ? 1 : 0.35;
        pen.fillRect(x, height / 2 - peak * height / 2, 1, Math.max(1, peak * height));
      }
      says.textContent = T('{a} to {b} of {all} s', { a: a.from.toFixed(2), b: a.to.toFixed(2), all: all.toFixed(2) });
    }
    let playing = null;
    const play = h('button', { class: 'btn', onclick: () => {
      playing?.close();
      const audio = playing = new AudioContext(), made = trimmed(channels, rate, asked()), buffer = audio.createBuffer(made.length, Math.max(1, made[0].length), rate);
      made.forEach((c, n) => buffer.copyToChannel(c, n));
      const source = audio.createBufferSource(); source.buffer = buffer; source.connect(audio.destination); source.start();
    } }, h('i', { class: 'bx bx-play' }), ' ', T('Hear it'));
    const save = h('button', { class: 'btn btn-accent' }, h('i', { class: 'bx bx-save' }), ' ', T('Save as WAV'));
    save.onclick = async () => {
      try { says.dataset.saved = await keep(ui, file.fileName.replace(/\.[^.]*$/, '') + ' (trimmed).wav', new Blob([wav(trimmed(channels, rate, asked()), rate)], { type: 'audio/wav' }), file.targetId, F.parent(file.filePath)); }
      catch (e) { says.textContent = e.message; }
    };
    for (const input of [from, to, fadeIn, fadeOut, loud]) input.addEventListener('input', draw);
    whenClosed(win, () => playing?.close());
    body.replaceChildren(sheet,
      h('div', { class: 'tl-row' }, h('span', { style: 'width:40px' }, T('From')), from), h('div', { class: 'tl-row' }, h('span', { style: 'width:40px' }, T('To')), to),
      h('div', { class: 'tl-row' }, T('Fade in'), fadeIn, T('out'), fadeOut, h('label', { class: 'tl-row', style: 'gap:4px' }, loud, T('As loud as it goes'))),
      h('div', { class: 'tl-row' }, says, play, save));
    draw();
  }

  window.noodleos.registerPlugin({
    name: 'Grab and trim',
    icon: 'bx-cut',
    description: T('In a video\'s menu: save a still from it, or a few seconds as a GIF. In a sound\'s menu: cut it to a part, fade it, make it louder, and save that as a WAV.'),
    contextMenu: [{ mime: 'video', label: T('Grab a frame…'), script: grab }, { mime: 'audio', label: T('Trim sound…'), script: trim }],
  });
})();
