// Music: a folder's sound files as a playlist. "Play this folder" on a folder
// (or an empty spot in one), or "Play in Music" on a song; or open it from
// Home and cable songs into it. The list and which song it's on are the
// window's, so they're the same on your other devices and for a room: each
// device plays for itself (starts and pauses are its own).
(() => {
  const { T, h, open } = window.noodleos.toolkit;
  const F = window.noodleos.files;
  const natural = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true });
  let asked = null;      // what a menu entry asked the next window to play
  async function songsOf(targetId, dir) { return (await F.list(targetId, dir)).filter(f => !f.dir && f.mime.startsWith('audio')).sort(natural).map(f => ({ path: f.path, name: f.name })); }

  window.noodleos.registerPlugin({
    name: 'Music',
    icon: 'bx-music',
    description: T('Plays the sound files of a folder, one after the other. The list follows you across devices; each device plays for itself.'),
    desktop: { group: 'Tools' },
    contextMenu: [
      { mime: 'audio', label: T('Play in Music'), script: async (file, ui) => { asked = { targetId: file.targetId, dir: F.parent(file.filePath), start: file.filePath }; ui.spawn('Music'); } },
      { mime: 'inode/directory', label: T('Play this folder'), script: (folder, ui) => { asked = { targetId: folder.targetId, dir: folder.filePath }; ui.spawn('Music'); } },
      { mime: '', label: T('Play this folder'), script: (folder, ui) => { if (folder.targetId) { asked = { targetId: folder.targetId, dir: folder.filePath }; ui.spawn('Music'); } } },
    ],
    node: {
      inputs: [{ name: 'song', accepts: ['file'] }],
      output: { produces: 'file' },
      run(inputs, output, ui) {
        const { win, body } = open(ui, T('Music'), 380, 440);
        // { targetId, songs: [{ path, name }], at }: the list and the song it's on.
        const list = win.state('list', { targetId: '', songs: [], at: 0 });
        const player = h('audio', { controls: true, style: 'width:100%' });
        const title = h('div', { class: 'music-title', style: 'font-weight:600;min-height:20px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap' });
        const rows = h('div', { class: 'tl-grow tl-card', style: 'overflow:auto;padding:4px' });
        let playing = '';
        const go = at => { const l = list.get(); if (l.songs.length) { list.set({ ...l, at: (at + l.songs.length) % l.songs.length }); show(true); } };
        function show(start) {
          const l = list.get(), song = l.songs[l.at];
          title.textContent = song ? song.name : T('Nothing to play yet.');
          rows.replaceChildren(...(l.songs.length ? l.songs.map((s, n) => h('div', { 'data-song': s.name, 'aria-current': String(n === l.at), onclick: () => go(n),
            style: `padding:5px 8px;border-radius:6px;cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;${n === l.at ? 'background:color-mix(in srgb, var(--primary) 25%, transparent);font-weight:600' : ''}` }, s.name))
            : [h('div', { class: 'tl-muted', style: 'padding:12px;text-align:center' }, T('Right-click a folder of music and choose "Play this folder", or cable a song here.'))]));
          if (song && playing !== song.path) {
            playing = song.path;
            player.src = F.url(l.targetId, song.path);
            if (start) player.play().catch(() => { /* the browser wants a click first */ });
            output.emit({ kind: 'file', value: { path: song.path, name: song.name, mime: 'audio/*', target: l.targetId, url: F.url(l.targetId, song.path) } });
          }
        }
        player.addEventListener('ended', () => go(list.get().at + 1));
        list.subscribe(() => show(!player.paused));
        inputs.on('song', async data => {
          const f = data.value;
          if (!f.mime?.startsWith('audio')) { ui.notify(T('Music plays sound files only.'), 'error'); return null; }
          const l = list.get(), same = l.targetId === f.target;
          const songs = same ? l.songs.filter(s => s.path !== f.path).concat({ path: f.path, name: f.name }) : [{ path: f.path, name: f.name }];
          list.set({ targetId: f.target, songs, at: songs.length - 1 });
          show(true);
          return null;
        });
        body.append(title, player, h('div', { class: 'tl-row' },
          h('button', { class: 'btn btn-sm', title: T('Previous'), 'aria-label': T('Previous'), onclick: () => go(list.get().at - 1) }, h('i', { class: 'bx bx-skip-previous' })),
          h('button', { class: 'btn btn-sm', title: T('Next'), 'aria-label': T('Next'), onclick: () => go(list.get().at + 1) }, h('i', { class: 'bx bx-skip-next' })),
          h('button', { class: 'btn btn-sm', title: T('Shuffle'), 'aria-label': T('Shuffle'), onclick: () => { const l = list.get(), songs = [...l.songs]; for (let i = songs.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [songs[i], songs[j]] = [songs[j], songs[i]]; } list.set({ ...l, songs, at: 0 }); show(true); } }, h('i', { class: 'bx bx-shuffle' }))), rows);
        win.show();
        // What a menu entry asked for, if this window was opened by one.
        const want = asked; asked = null;
        if (want) songsOf(want.targetId, want.dir).then(songs => { list.set({ targetId: want.targetId, songs, at: Math.max(0, songs.findIndex(s => s.path === want.start)) }); show(true); }).catch(e => ui.notify(e.message, 'error'));
        else show(false);
      },
    },
  });
})();
