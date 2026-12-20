// Sketch Pad: draw with the pointer. A few colours and widths, an eraser,
// undo, and the picture saved as a PNG.
(() => {
  const { T, h, open } = window.noodleos.toolkit;
  const INKS = ['#1c1c1f', '#e5484d', '#e8871e', '#22a06b', '#3b82f6', '#a855f7'];
  window.noodleos.registerPlugin({
    name: 'Sketch Pad',
    icon: 'bx-pencil',
    description: T('Draw with the mouse, a pen or a finger, and save the picture.'),
    desktop: {
      group: 'Tools',
      run(ui) {
        const { win, body } = open(ui, T('Sketch Pad'), 560, 440);
        body.style.padding = '8px'; body.style.gap = '8px';
        const canvas = h('canvas', { style: 'flex:1;min-height:0;width:100%;background:#fff;border-radius:10px;border:1px solid var(--border);touch-action:none;cursor:crosshair' });
        const ctx = canvas.getContext('2d');
        let strokes = [], current = null, ink = INKS[0], width = 3, erasing = false;
        const redraw = () => {
          const ratio = window.devicePixelRatio || 1, w = canvas.clientWidth, hgt = canvas.clientHeight;
          if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(hgt * ratio)) { canvas.width = Math.round(w * ratio); canvas.height = Math.round(hgt * ratio); }
          ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
          ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, hgt);
          ctx.lineCap = ctx.lineJoin = 'round';
          for (const s of current ? [...strokes, current] : strokes) {
            ctx.strokeStyle = s.ink; ctx.lineWidth = s.width;
            ctx.beginPath();
            s.points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
            if (s.points.length === 1) ctx.lineTo(s.points[0][0] + 0.01, s.points[0][1]);
            ctx.stroke();
          }
        };
        const at = e => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
        canvas.addEventListener('pointerdown', e => { canvas.setPointerCapture(e.pointerId); current = { ink: erasing ? '#fff' : ink, width: erasing ? width * 5 : width, points: [at(e)] }; redraw(); });
        canvas.addEventListener('pointermove', e => { if (current) { current.points.push(at(e)); redraw(); } });
        const end = () => { if (current) { strokes.push(current); current = null; } };
        canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);
        const inks = h('div', { class: 'tl-row', style: 'gap:5px' });
        const eraser = h('button', { class: 'btn btn-icon btn-sm', title: T('Eraser'), 'aria-label': T('Eraser'), 'aria-pressed': 'false' }, h('i', { class: 'bx bx-eraser' }));
        const mark = () => {
          inks.replaceChildren(...INKS.map(c => h('button', { 'aria-label': c, style: `width:20px;height:20px;padding:0;border-radius:50%;cursor:pointer;background:${c};border:2px solid ${c === ink && !erasing ? 'var(--primary)' : 'transparent'};outline:1px solid var(--border)`, onclick: () => { ink = c; erasing = false; mark(); } })));
          eraser.setAttribute('aria-pressed', String(erasing)); eraser.classList.toggle('btn-accent', erasing);
        };
        eraser.onclick = () => { erasing = !erasing; mark(); };
        const thick = h('input', { type: 'range', min: 1, max: 20, value: width, style: 'width:90px', 'aria-label': T('Width') });
        thick.oninput = () => { width = Number(thick.value); };
        mark();
        body.append(h('div', { class: 'tl-row' }, inks, eraser, thick, h('span', { class: 'tl-grow' }),
            h('button', { class: 'btn btn-icon btn-sm', title: T('Undo'), 'aria-label': T('Undo'), onclick: () => { strokes.pop(); redraw(); } }, h('i', { class: 'bx bx-undo' })),
            h('button', { class: 'btn btn-icon btn-sm', title: T('Clear'), 'aria-label': T('Clear'), onclick: () => { strokes = []; redraw(); } }, h('i', { class: 'bx bx-trash' })),
            h('button', { class: 'btn btn-sm', title: T('Save as a picture'), onclick: () => { redraw(); h('a', { href: canvas.toDataURL('image/png'), download: 'sketch.png' }).click(); } }, h('i', { class: 'bx bx-download' }), ' PNG')),
          canvas);
        new ResizeObserver(redraw).observe(canvas);
        win.show();
        redraw();
      },
    },
  });
})();
