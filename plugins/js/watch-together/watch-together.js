// Watch together: one video, for everyone in the room. Whoever plays, pauses
// or moves to another place in it does so for all. What's shared is where it
// was, and when, not a stream: each device plays the file itself from the
// storage, and keeps to the others by its clock (within a second or so).
// "Watch together" in a video's menu, or cable a video's window into it.
(() => {
  const { T, h, open } = window.noodleos.toolkit;
  const F = window.noodleos.files;
  let asked = null;
  window.noodleos.registerPlugin({
    name: 'Watch together',
    icon: 'bx-movie',
    description: T('One video for the whole room: play, pause and seek are everyone\'s. Each device plays the file itself and keeps to the others.'),
    desktop: { group: 'Together' },
    contextMenu: [{ mime: 'video', label: T('Watch together'), script: (file, ui) => { asked = { target: file.targetId, path: file.filePath, name: file.fileName }; ui.spawn('Watch together'); } }],
    node: {
      inputs: [{ name: 'video', accepts: ['file'] }],
      run(inputs, _output, ui) {
        const { win, body } = open(ui, T('Watch together'), 640, 440);
        // { file: { target, path, name }, playing, at (seconds into it), when (by the clock, as that was so) }
        const shared = win.state('playing', null);
        const video = h('video', { controls: true, playsinline: true, style: 'width:100%; height:100%; background:#000; border-radius:8px' });
        const stage = h('div', { class: 'tl-grow', style: 'min-height:0; display:grid; place-items:center' }, h('div', { class: 'tl-muted', style: 'text-align:center; padding:0 24px' }, T('Choose "Watch together" in a video\'s menu, or cable a video here.')));
        const says = h('span', { class: 'tl-muted tl-grow watch-says' });
        let following = false;      // (while this device is being brought to where the others are: what the video does then isn't someone's doing)
        const where = s => s.playing ? s.at + (Date.now() - s.when) / 1000 : s.at;
        const tell = change => { const s = shared.get(); if (s && !following) shared.set({ ...s, at: video.currentTime, when: Date.now(), ...change }); };
        function follow() {
          const s = shared.get();
          if (!s) return;
          following = true;
          if (video.dataset.path !== s.file.path) { video.dataset.path = s.file.path; video.src = F.url(s.file.target, s.file.path); stage.replaceChildren(video); }
          const at = where(s);
          if (Math.abs(video.currentTime - at) > 0.8) video.currentTime = at;
          if (s.playing && video.paused) video.play().catch(() => { says.textContent = T('Press play to join in.'); });
          if (!s.playing && !video.paused) video.pause();
          says.textContent = `${s.file.name} · ${s.playing ? T('playing') : T('paused')}`;
          says.dataset.playing = String(s.playing); says.dataset.at = at.toFixed(1);
          setTimeout(() => { following = false; }, 300);
        }
        video.addEventListener('play', () => tell({ playing: true }));
        video.addEventListener('pause', () => { if (!video.ended) tell({ playing: false }); });
        video.addEventListener('seeked', () => tell({}));
        const show = file => { shared.set({ file, playing: false, at: 0, when: Date.now() }); follow(); };
        inputs.on('video', async data => { if (data.value.mime?.startsWith('video') && data.value.target) show({ target: data.value.target, path: data.value.path, name: data.value.name }); return null; });
        shared.subscribe(follow);
        // (Now and then, brought back to the others: clocks and players drift.)
        const keep = setInterval(() => { if (!video.isConnected && !stage.isConnected) { clearInterval(keep); return; } const s = shared.get(); if (s?.playing && !video.paused && Math.abs(video.currentTime - where(s)) > 1.5) follow(); }, 3000);
        body.append(stage, h('div', { class: 'tl-row' }, says));
        win.show();
        if (asked) { show(asked); asked = null; } else follow();
      },
    },
  });
})();
