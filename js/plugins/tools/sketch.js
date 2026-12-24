// Sketch Pad: draw with the pointer, alone or with a room. Everyone who has
// the window draws on the same sheet at the same time: each person's strokes
// are kept under their own name, so nobody's are lost, and Undo takes back
// your own last one. Save writes the sheet as a picture into the folder the
// file view shows (or to your downloads, where no folder is shown).
(() => {
  const { T, h, open } = window.noodleos.toolkit;
  const F = window.noodleos.files;
  const INKS = ['#1f2328', '#e5484d', '#e8871e', '#22a06b', '#3b82f6', '#a855f7'];
  const SHEET = [1200, 800];       // the sheet, in its own units: drawn to fit whatever size the window is
  const mine = () => localStorage.getItem('noodleos-sketch-person') ?? (() => { const id = Math.random().toString(36).slice(2, 10); localStorage.setItem('noodleos-sketch-person', id); return id; })();
  window.noodleos.registerPlugin({
    name: 'Sketch Pad',
    icon: 'bx-pencil',
    description: T('Draw with the pointer, together: everyone with the window draws on the same sheet. Save it as a picture into a folder.'),
    desktop: { group: 'Tools' },
    node: {
      output: { produces: 'buffer' },
      run(_inputs, output, ui) {
        const { win, body } = open(ui, T('Sketch Pad'), 560, 460);
        const id = ui.me()?.user ?? mine();
        const people = win.state('people', []);       // who has drawn, by their id
        const wiped = win.state('wiped', 0);          // when the sheet was last cleared: strokes from before aren't drawn
        const lists = new Map();                      // their id → their strokes: [{ ink, width, points: [[x, y]…], when }]
        const strokesOf = who => { if (!lists.has(who)) { const l = win.state('strokes:' + who, []); l.subscribe(redraw); lists.set(who, l); } return lists.get(who); };
        const canvas = h('canvas', { class: 'tl-grow sketch-sheet', style: 'width:100%;min-height:0;background:#fff;border-radius:10px;border:1px solid var(--border);touch-action:none;cursor:crosshair' });
        let ink = INKS[0], width = 4, erasing = false, current = null;
        const all = () => people.get().flatMap(who => strokesOf(who).get()).filter(s => s.when > wiped.get()).sort((a, b) => a.when - b.when);
        /** The strokes onto a canvas of any size: the sheet scaled to fit it. */
        function paint(target, strokes) {
          const pen = target.getContext('2d'), scale = Math.min(target.width / SHEET[0], target.height / SHEET[1]);
          pen.fillStyle = '#fff'; pen.fillRect(0, 0, target.width, target.height);
          pen.lineCap = 'round'; pen.lineJoin = 'round';
          for (const s of strokes) {
            pen.strokeStyle = s.ink; pen.lineWidth = s.width * scale;
            pen.beginPath();
            s.points.forEach(([x, y], n) => n ? pen.lineTo(x * scale, y * scale) : pen.moveTo(x * scale, y * scale));
            if (s.points.length === 1) pen.lineTo(s.points[0][0] * scale + 0.01, s.points[0][1] * scale);
            pen.stroke();
          }
        }
        function redraw() {
          if (strokesOf(id).get().length && !people.get().includes(id)) people.set([...people.get(), id]);
          const box = canvas.getBoundingClientRect();
          if (!box.width) return;
          if (canvas.width !== Math.round(box.width) || canvas.height !== Math.round(box.height)) { canvas.width = Math.round(box.width); canvas.height = Math.round(box.height); }
          paint(canvas, current ? [...all(), current] : all());
        }
        const at = e => { const r = canvas.getBoundingClientRect(), scale = Math.min(r.width / SHEET[0], r.height / SHEET[1]); return [Math.round((e.clientX - r.left) / scale), Math.round((e.clientY - r.top) / scale)]; };
        canvas.addEventListener('pointerdown', e => { canvas.setPointerCapture(e.pointerId); current = { ink: erasing ? '#fff' : ink, width: erasing ? width * 5 : width, points: [at(e)], when: Date.now() }; redraw(); });
        canvas.addEventListener('pointermove', e => { if (current) { current.points.push(at(e)); redraw(); } });
        const end = () => { if (current) { const done = current; current = null; strokesOf(id).set([...strokesOf(id).get(), done]); redraw(); } };
        canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);
        const picture = () => { const sheet = h('canvas', { width: SHEET[0], height: SHEET[1] }); paint(sheet, all()); return new Promise(done => sheet.toBlob(done, 'image/png')); };
        const inks = h('div', { class: 'tl-row', style: 'gap:5px' });
        const eraser = h('button', { class: 'btn btn-icon btn-sm', title: T('Eraser'), 'aria-label': T('Eraser'), 'aria-pressed': 'false' }, h('i', { class: 'bx bx-eraser' }));
        const mark = () => {
          inks.replaceChildren(...INKS.map(c => h('button', { 'aria-label': c, style: `width:20px;height:20px;padding:0;border-radius:50%;cursor:pointer;background:${c};border:2px solid ${c === ink && !erasing ? 'var(--primary)' : 'transparent'};outline:1px solid var(--border)`, onclick: () => { ink = c; erasing = false; mark(); } })));
          eraser.setAttribute('aria-pressed', String(erasing)); eraser.classList.toggle('btn-accent', erasing);
        };
        eraser.onclick = () => { erasing = !erasing; mark(); };
        const thick = h('input', { type: 'range', min: 1, max: 20, value: width, style: 'width:90px', 'aria-label': T('Width') });
        thick.oninput = () => { width = Number(thick.value); };
        const save = h('button', { class: 'btn btn-sm', title: T('Save as a picture') }, h('i', { class: 'bx bx-save' }), ' ', T('Save'));
        save.onclick = async () => {
          const made = await picture(), here = ui.folder();
          output.emit({ kind: 'buffer', value: await made.arrayBuffer() });
          if (!here) { h('a', { href: URL.createObjectURL(made), download: 'sketch.png' }).click(); return; }
          try {
            const taken = new Set((await F.list(here.targetId, here.path)).map(f => f.name));
            let name = 'sketch.png';
            for (let n = 1; taken.has(name); n++) name = `sketch (${n}).png`;
            await F.write(here.targetId, F.join(here.path, name), made);
            ui.notify(T('Saved "{name}" in {folder}.', { name, folder: here.name || T('the top') }));
            ui.refresh();
          } catch (e) { ui.notify(T("That couldn't be saved: {why}", { why: e.message }), 'error'); }
        };
        mark();
        body.append(h('div', { class: 'tl-row' }, inks, eraser, thick, h('span', { class: 'tl-grow' }),
            h('button', { class: 'btn btn-icon btn-sm', title: T('Undo'), 'aria-label': T('Undo'), onclick: () => { strokesOf(id).set(strokesOf(id).get().slice(0, -1)); redraw(); } }, h('i', { class: 'bx bx-undo' })),
            h('button', { class: 'btn btn-icon btn-sm', title: T('Clear'), 'aria-label': T('Clear'), onclick: () => { wiped.set(Date.now()); strokesOf(id).set([]); redraw(); } }, h('i', { class: 'bx bx-trash' })),
            save),
          canvas);
        people.subscribe(redraw); wiped.subscribe(redraw);
        new ResizeObserver(redraw).observe(canvas);
        win.show();
        redraw();
      },
    },
  });
})();
