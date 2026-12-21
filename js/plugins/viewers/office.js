// Word and PowerPoint documents (.docx, .pptx), shown in a window: what a
// document says and roughly how it looks, not every feature of it. A Word
// file's text, its headings, lists, tables and pictures; a presentation's
// slides with their text and pictures where they stand. The older formats
// (.doc, .ppt) are another thing altogether, and aren't read.
(() => {
  const T = window.noodleos.t ?? (s => s);
  const { h } = window.noodleos;
  const V = window.noodleos.viewers;
  const { frame, bytesOf, unzip, kids, kid, all, attr, rid, EMU, readable, safeLink } = V;
  document.head.append(h('style', {}, `
    .vw-page { box-sizing: border-box; max-width: 820px; margin: 16px auto; padding: 48px 56px; background: #fff; color: #1c1c1f; box-shadow: var(--shadow-md);
               font: 15px/1.55 Georgia, 'Times New Roman', serif; overflow-wrap: anywhere; }
    .vw-page h1, .vw-page h2, .vw-page h3, .vw-page h4 { font-family: system-ui, sans-serif; line-height: 1.25; margin: 1.1em 0 .4em; }
    .vw-page p { margin: 0 0 .6em; min-height: 1em; white-space: pre-wrap; }
    .vw-page img { max-width: 100%; height: auto; }
    .vw-page table { border-collapse: collapse; margin: .6em 0; }
    .vw-page td, .vw-page th { border: 1px solid #c9c9d1; padding: 4px 8px; vertical-align: top; }
    .vw-page td p:last-child { margin-bottom: 0; }
    .vw-page a { color: #1a5fd0; }
    .vw-page pre, .vw-page code { font: 13px/1.45 ui-monospace, Menlo, Consolas, monospace; background: #f3f3f6; border-radius: 4px; }
    .vw-page code { padding: 1px 4px; } .vw-page pre { padding: 10px 12px; overflow: auto; } .vw-page pre code { padding: 0; background: none; }
    .vw-page blockquote { margin: .6em 0; padding-left: 12px; border-left: 3px solid #c9c9d1; color: #55555f; }
    .vw-page hr { border: 0; border-top: 1px solid #c9c9d1; margin: 1.2em 0; }
    .vw-page :is(h1, h2, h3, h4, h5, h6, p, li, td, th, blockquote) { color: inherit; opacity: 1; }
    .vw-slides { display: flex; flex-direction: column; align-items: center; gap: 16px; padding: 16px; }
    .vw-slide { position: relative; flex: none; overflow: hidden; background: #fff; color: #1c1c1f; box-shadow: var(--shadow-md); }
    .vw-slide > div { position: absolute; left: 0; top: 0; transform-origin: 0 0; }
    .vw-shape { position: absolute; box-sizing: border-box; padding: 4px 8px; font-family: system-ui, sans-serif; display: flex; flex-direction: column; overflow-wrap: anywhere; }
    .vw-slide-table { position: absolute; border-collapse: collapse; font: 16px system-ui, sans-serif; background: #fff; }
    .vw-slide-table td { border: 1px solid #c9c9d1; padding: 4px 8px; vertical-align: top; }
    .vw-slide-table p { margin: 0; }
    .vw-shape p { margin: 0 0 .25em; white-space: pre-wrap; }
  `));

  // ---------------------------------------------------------------------
  // Word
  // ---------------------------------------------------------------------
  async function docx(params, ui) {
    const view = frame(ui, params);
    try {
      const zip = await unzip(await bytesOf(params, view));
      const doc = await zip.xml('word/document.xml');
      if (!doc) throw new Error(T('not a Word document'));
      const links = await zip.rels('word/document.xml');
      // How lists count: numbering.xml says, for each list and depth, bullets or numbers.
      const numbering = await zip.xml('word/numbering.xml');
      const formats = {}, counters = {};
      for (const num of all(numbering, 'num')) {
        const abstract = all(numbering, 'abstractNum').find(a => attr(a, 'abstractNumId') === attr(kid(num, 'abstractNumId'), 'val'));
        for (const lvl of kids(abstract, 'lvl')) formats[`${attr(num, 'numId')}/${attr(lvl, 'ilvl')}`] = attr(kid(lvl, 'numFmt'), 'val');
      }
      // Styles: what a paragraph or a run is said to be ("Heading 1", "Quote") says how it looks,
      // each style on top of the one it's based on. What's written on the text itself comes last.
      const sheet = await zip.xml('word/styles.xml');
      const styles = Object.fromEntries(all(sheet, 'style').map(st => [attr(st, 'styleId'), st]));
      const chain = id => { const out = []; for (let st = styles[id], n = 0; st && n < 12; st = styles[attr(kid(st, 'basedOn'), 'val')], n++) out.unshift(st); return out; };
      const base = all(sheet, 'style').find(st => attr(st, 'type') === 'paragraph' && attr(st, 'default') === '1');
      /** How text looks, from the run properties given, the later over the earlier. */
      const look = (...props) => {
        const f = {};
        for (const p of props) {
          if (!p) continue;
          const on = name => { const e = kid(p, name); if (e) f[name] = !['0', 'false', 'none'].includes(attr(e, 'val') ?? ''); };
          for (const name of ['b', 'i', 'u', 'strike', 'caps']) on(name);
          const color = attr(kid(p, 'color'), 'val'), size = attr(kid(p, 'sz'), 'val'), up = attr(kid(p, 'vertAlign'), 'val');
          if (color) f.color = /^[0-9a-f]{6}$/i.test(color) ? color : null;
          if (size) f.size = Number(size) / 2;
          if (up) f.up = up;
          if (kid(p, 'highlight')) f.highlight = attr(kid(p, 'highlight'), 'val') !== 'none';
        }
        return f;
      };
      const run = async (r, inherited) => {
        const own = kid(r, 'rPr'), span = h('span');
        const f = look(...inherited, ...chain(attr(kid(own, 'rStyle'), 'val')).map(st => kid(st, 'rPr')), own);
        if (f.b) span.style.fontWeight = '700';
        if (f.i) span.style.fontStyle = 'italic';
        if (f.u || f.strike) span.style.textDecoration = [f.u && 'underline', f.strike && 'line-through'].filter(Boolean).join(' ');
        if (f.caps) span.style.textTransform = 'uppercase';
        if (f.color) span.style.color = readable(f.color);
        if (f.size) span.style.fontSize = f.size + 'pt';
        if (f.highlight) span.style.background = '#fff3a3';
        if (f.up === 'superscript' || f.up === 'subscript') { span.style.verticalAlign = f.up === 'superscript' ? 'super' : 'sub'; span.style.fontSize = '0.75em'; }
        for (const c of r.children) {
          if (c.localName === 't') span.append(c.textContent);
          else if (c.localName === 'tab') span.append('\t');
          else if (c.localName === 'br') span.append(attr(c, 'type') === 'page' ? h('hr') : h('br'));
          else if (c.localName === 'drawing' || c.localName === 'pict') {
            const blip = all(c, 'blip')[0], size = all(c, 'extent')[0];
            const src = blip && await zip.picture(links[attr(blip, 'embed')]?.target ?? '');
            if (src) span.append(h('img', { src, alt: '', width: size ? Math.round(attr(size, 'cx') / EMU) : null }));
          }
        }
        return span;
      };
      const paragraph = async p => {
        const pr = kid(p, 'pPr'), of = chain(attr(kid(pr, 'pStyle'), 'val') ?? attr(base, 'styleId'));
        // A heading: by its style's name (whatever language Word was in, the name is English), or by its outline level.
        const names = of.map(st => attr(kid(st, 'name'), 'val') ?? ''), id = attr(kid(pr, 'pStyle'), 'val') ?? '';
        const named = [...names, id].map(n => /^heading\s*([1-6])$/i.exec(n)?.[1] ?? (/^title$/i.test(n) ? '1' : /^subtitle$/i.test(n) ? '2' : null)).find(Boolean);
        const outline = [...of.map(st => kid(st, 'pPr')), pr].map(x => attr(kid(x, 'outlineLvl'), 'val')).filter(v => v != null).pop();
        const heading = named ?? (outline != null && Number(outline) < 6 ? String(Number(outline) + 1) : null);
        const el = h(heading ? 'h' + heading : 'p');
        const inherited = of.map(st => kid(st, 'rPr'));
        const para = name => [...of.map(st => kid(kid(st, 'pPr'), name)), kid(pr, name)].filter(Boolean).pop();
        const align = attr(para('jc'), 'val');
        if (align === 'center' || align === 'right' || align === 'end') el.style.textAlign = align === 'end' ? 'right' : align; else if (align === 'both') el.style.textAlign = 'justify';
        // Set in from the margin (twentieths of a point), as quotes and nested text are.
        const inset = Number(attr(para('ind'), 'left') ?? attr(para('ind'), 'start') ?? 0);
        if (inset > 0 && !kid(pr, 'numPr')) el.style.marginLeft = Math.min(240, inset / 15) + 'px';
        const num = kid(pr, 'numPr');
        if (num) {
          const id = attr(kid(num, 'numId'), 'val'), depth = Number(attr(kid(num, 'ilvl'), 'val') ?? 0), key = `${id}/${depth}`;
          counters[key] = (counters[key] ?? 0) + 1;
          for (const k of Object.keys(counters)) if (k.startsWith(id + '/') && Number(k.split('/')[1]) > depth) delete counters[k];   // deeper levels start again
          el.style.paddingLeft = 24 * (depth + 1) + 'px'; el.style.textIndent = '-18px';
          el.append(formats[key] === 'bullet' || !formats[key] ? '•  ' : counters[key] + '.  ');
        }
        for (const c of p.children) {
          if (c.localName === 'r') el.append(await run(c, inherited));
          else if (c.localName === 'hyperlink') {
            const to = safeLink(links[rid(c)]?.target ?? ''), a = h(to ? 'a' : 'span', to ? { href: to, target: '_blank', rel: 'noopener noreferrer' } : {});
            for (const r of kids(c, 'r')) a.append(await run(r, inherited));
            el.append(a);
          }
        }
        return el;
      };
      const block = async parent => {
        const out = [];
        for (const c of parent.children) {
          if (c.localName === 'p') out.push(await paragraph(c));
          else if (c.localName === 'tbl') {
            const rows = [];
            for (const tr of kids(c, 'tr')) {
              const cells = [];
              for (const tc of kids(tr, 'tc')) cells.push(h('td', { colspan: attr(kid(kid(tc, 'tcPr'), 'gridSpan'), 'val') }, ...await block(tc)));
              rows.push(h('tr', {}, ...cells));
            }
            out.push(h('table', {}, ...rows));
          }
        }
        return out;
      };
      view.body.replaceChildren(h('div', { class: 'vw-page' }, ...await block(kid(doc.documentElement, 'body'))));
    } catch (e) { view.fail(e); }
  }

  // ---------------------------------------------------------------------
  // PowerPoint
  // ---------------------------------------------------------------------
  async function pptx(params, ui) {
    const view = frame(ui, params, { width: 900, height: 640 });
    try {
      const zip = await unzip(await bytesOf(params, view));
      const deck = await zip.xml('ppt/presentation.xml');
      if (!deck) throw new Error(T('not a PowerPoint presentation'));
      const parts = await zip.rels('ppt/presentation.xml');
      const size = all(deck, 'sldSz')[0], W = attr(size, 'cx') / EMU, H = attr(size, 'cy') / EMU;
      const list = h('div', { class: 'vw-slides' });
      const box = el => { const off = all(el, 'off')[0], ext = all(el, 'ext')[0]; return off && ext ? { x: attr(off, 'x') / EMU, y: attr(off, 'y') / EMU, w: attr(ext, 'cx') / EMU, h: attr(ext, 'cy') / EMU } : null; };
      for (const id of all(deck, 'sldId')) {
        const part = parts[rid(id)]?.target, slide = await zip.xml(part), links = await zip.rels(part);
        // Where a placeholder stands, when the slide leaves that to its layout.
        const layoutPart = Object.values(links).find(r => /slideLayout/.test(r.target))?.target;
        const layout = layoutPart ? await zip.xml(layoutPart) : null;
        const fromLayout = sp => {
          const ph = all(sp, 'ph')[0];
          if (!ph || !layout) return null;
          const same = all(layout, 'sp').find(l => { const p = all(l, 'ph')[0]; return p && ((attr(p, 'idx') ?? '') === (attr(ph, 'idx') ?? '') && (attr(p, 'type') ?? 'body') === (attr(ph, 'type') ?? 'body')); })
                    ?? all(layout, 'sp').find(l => attr(all(l, 'ph')[0], 'type') === attr(ph, 'type'));
          return same ? box(kid(same, 'spPr')) : null;
        };
        const inner = h('div', { style: `width:${W}px;height:${H}px` });
        let flow = 40;      // for what says nowhere where it stands: one under the other
        /** The words of a text body, a paragraph each. `scale`: PowerPoint shrank the text by this to fit its box. */
        const words = (body, into, scale, centred) => {
          for (const p of kids(body, 'p')) {
            const line = h('p'), depth = Number(attr(kid(p, 'pPr'), 'lvl') ?? 0), align = attr(kid(p, 'pPr'), 'algn');
            if (align === 'ctr' || (!align && centred)) line.style.textAlign = 'center'; else if (align === 'r') line.style.textAlign = 'right';
            if (depth) line.style.paddingLeft = depth * 28 + 'px';
            for (const r of p.children) {
              if (r.localName === 'br') { line.append(h('br')); continue; }
              if (r.localName !== 'r' && r.localName !== 'fld') continue;
              const pr = kid(r, 'rPr'), span = h('span', {}, kid(r, 't')?.textContent ?? '');
              const sz = attr(pr, 'sz'), color = attr(all(kid(pr, 'solidFill'), 'srgbClr')[0], 'val');
              if (sz) span.style.fontSize = Number(sz) / 100 * (96 / 72) * scale + 'px';
              if (attr(pr, 'b') === '1') span.style.fontWeight = '700';
              if (attr(pr, 'i') === '1') span.style.fontStyle = 'italic';
              if (attr(pr, 'u') && attr(pr, 'u') !== 'none') span.style.textDecoration = 'underline';
              if (/^[0-9a-f]{6}$/i.test(color ?? '')) span.style.color = '#' + color;
              line.append(span);
            }
            into.append(line);
          }
        };
        /**
         * Put one thing of the slide on it. `at` turns where it says it is into where that is
         * on the slide: what's in a group says so in the group's own measure.
         */
        const put = async (el, at) => {
          if (el.localName === 'grpSp') {
            // A group: its place and size on the slide, and the measure its children use inside it.
            const x = kid(kid(el, 'grpSpPr'), 'xfrm'), n = name => kid(x, name);
            const [off, ext, chOff, chExt] = [n('off'), n('ext'), n('chOff'), n('chExt')];
            const inside = !off || !chExt || !Number(attr(chExt, 'cx')) || !Number(attr(chExt, 'cy')) ? at : b => {
              const kx = attr(ext, 'cx') / attr(chExt, 'cx'), ky = attr(ext, 'cy') / attr(chExt, 'cy');
              return at({ x: attr(off, 'x') / EMU + (b.x - attr(chOff, 'x') / EMU) * kx, y: attr(off, 'y') / EMU + (b.y - attr(chOff, 'y') / EMU) * ky, w: b.w * kx, h: b.h * ky });
            };
            for (const child of el.children) await put(child, inside);
          } else if (el.localName === 'pic') {
            const b = box(kid(el, 'spPr')), src = await zip.picture(links[attr(all(el, 'blip')[0], 'embed')]?.target ?? '');
            if (b && src) { const p = at(b); inner.append(h('img', { src, alt: '', style: `position:absolute;left:${p.x}px;top:${p.y}px;width:${p.w}px;height:${p.h}px` })); }
          } else if (el.localName === 'graphicFrame' && all(el, 'tbl')[0]) {
            // A table: its rows and cells, where its frame is.
            const b = box(el) ?? { x: 48, y: flow, w: W - 96, h: null }, p = at(b);
            const table = h('table', { class: 'vw-slide-table', style: `left:${p.x}px;top:${p.y}px;width:${p.w}px` });
            for (const tr of all(el, 'tr')) {
              const row = h('tr');
              for (const tc of kids(tr, 'tc')) {
                if (attr(tc, 'hMerge') === '1' || attr(tc, 'vMerge') === '1') continue;
                const fill = attr(all(kid(kid(tc, 'tcPr'), 'solidFill'), 'srgbClr')[0], 'val');
                const cell = h('td', { colspan: attr(tc, 'gridSpan'), rowspan: attr(tc, 'rowSpan'), style: /^[0-9a-f]{6}$/i.test(fill ?? '') ? `background:#${fill}` : null });
                words(kid(tc, 'txBody'), cell, 1, false);
                row.append(cell);
              }
              table.append(row);
            }
            inner.append(table);
          } else if (el.localName === 'sp' || el.localName === 'cxnSp') {
            const pr = kid(el, 'spPr'), body = kid(el, 'txBody');
            const kind = attr(all(el, 'ph')[0], 'type'), title = kind === 'title' || kind === 'ctrTitle';
            const fill = attr(all(kid(pr, 'solidFill'), 'srgbClr')[0], 'val'), line = attr(all(kid(pr, 'ln'), 'srgbClr')[0], 'val');
            const b = box(pr) ?? fromLayout(el);
            if (!body?.textContent.trim() && !(b && (fill || line))) return;       // nothing of it shows
            const p = at(b ?? { x: 48, y: flow, w: W - 96, h: null });
            // Where the text stands in its box, top to bottom; and how far PowerPoint shrank it to fit.
            const bodyPr = kid(body, 'bodyPr'), anchor = attr(bodyPr, 'anchor') ?? (title ? 'ctr' : 't');
            const scale = Number(attr(kid(bodyPr, 'normAutofit'), 'fontScale') ?? 100000) / 100000;
            const shape = h('div', { class: 'vw-shape', style: `left:${p.x}px;top:${p.y}px;width:${p.w}px;${p.h ? `min-height:${p.h}px;` : ''}font-size:${(title ? 40 : 22) * scale}px;`
              + `${title ? 'font-weight:600;' : ''}justify-content:${anchor === 'ctr' ? 'center' : anchor === 'b' ? 'flex-end' : 'flex-start'};`
              + (/^[0-9a-f]{6}$/i.test(fill ?? '') ? `background:#${fill};` : '') + (/^[0-9a-f]{6}$/i.test(line ?? '') ? `border:1px solid #${line};` : '') + (attr(kid(pr, 'prstGeom'), 'prst') === 'ellipse' ? 'border-radius:50%;' : '') });
            if (body) words(body, shape, scale, kind === 'ctrTitle' || kind === 'subTitle');
            inner.append(shape);
            if (!b) flow += 60 + 30 * shape.children.length;
          }
        };
        for (const el of all(slide, 'spTree')[0]?.children ?? []) await put(el, b => b);
        list.append(h('div', { class: 'vw-slide' }, inner));
      }
      // Each slide as wide as the window lets it be, what's on it scaled with it; and as tall
      // as what's on it, where that runs past the slide's own foot (text that was too long for its box).
      const fit = () => {
        for (const s of list.children) {
          const w = Math.min(W, view.body.clientWidth - 32), k = w / W, inner = s.firstChild;
          const tall = Math.max(H, ...[...inner.children].map(c => c.offsetTop + c.offsetHeight));
          s.style.width = w + 'px'; s.style.height = tall * k + 'px';
          inner.style.transform = `scale(${k})`;
        }
      };
      view.body.replaceChildren(list.children.length ? list : h('div', { class: 'vw-note' }, T('This presentation has no slides.')));
      fit();
      new ResizeObserver(fit).observe(view.body);
    } catch (e) { view.fail(e); }
  }

  window.noodleos.registerPlugin({
    name: 'Word and PowerPoint',
    icon: 'bx-file-find',
    description: T('Opens Word and PowerPoint files (.docx, .pptx) in a window. Nothing is sent anywhere: the files are read in the browser.'),
    viewer: [
      { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml', ext: ['docx'], script: docx },
      { mime: 'application/vnd.openxmlformats-officedocument.presentationml', ext: ['pptx'], script: pptx },
    ],
  });
})();
