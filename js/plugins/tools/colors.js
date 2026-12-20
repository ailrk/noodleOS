// Colour Picker: pick a colour (or type one), and take it away as hex, RGB
// or HSL. Lighter and darker shades of it are under it, and how readable
// black or white text is on it.
(() => {
  const { T, h, copyButton, open } = window.noodleos.toolkit;
  const toRgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  const toHex = rgb => '#' + rgb.map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
  const toHsl = ([r, g, b]) => {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
    if (!d) return [0, 0, l * 100];
    const s = d / (1 - Math.abs(2 * l - 1)), hue = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [(hue * 60 + 360) % 360, s * 100, l * 100];
  };
  const fromHsl = ([hue, s, l]) => {
    s /= 100; l /= 100;
    const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((hue / 60) % 2 - 1)), m = l - c / 2;
    const [r, g, b] = hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x] : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x];
    return [r, g, b].map(v => (v + m) * 255);
  };
  /** How far apart two colours are for reading (WCAG's contrast: 1 none, 21 black on white). */
  const contrast = (a, b) => {
    const light = rgb => { const [r, g, bl] = rgb.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * bl; };
    const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };
  window.noodleos.registerPlugin({
    name: 'Colour Picker',
    icon: 'bx-palette',
    description: T('Pick a colour and copy it as hex, RGB or HSL, with its shades and how readable text is on it.'),
    desktop: {
      group: 'Tools',
      run(ui) {
        const { win, body } = open(ui, T('Colour Picker'), 300, 400);
        let hsl = [14, 62, 47];
        const swatch = h('div', { style: 'height:70px;border-radius:12px;border:1px solid var(--border);display:grid;place-items:center;font-weight:600' });
        const native = h('input', { type: 'color', 'aria-label': T('Pick a colour'), style: 'width:40px;height:32px;padding:0;border:0;background:none;cursor:pointer' });
        const typed = h('input', { type: 'text', class: 'tl-mono tl-grow', 'aria-label': T('Hex'), spellcheck: 'false' });
        const sliders = [[T('Hue'), 360], [T('Saturation'), 100], [T('Lightness'), 100]].map(([label, max], i) => {
          const range = h('input', { type: 'range', min: 0, max, style: 'flex:1', 'aria-label': label });
          range.oninput = () => { hsl[i] = Number(range.value); draw(); };
          return [h('div', { class: 'tl-row' }, h('span', { class: 'tl-muted', style: 'width:74px' }, label), range), range];
        });
        const out = [h('code', { class: 'tl-grow tl-mono' }), h('code', { class: 'tl-grow tl-mono' }), h('code', { class: 'tl-grow tl-mono' })];
        const shades = h('div', { style: 'display:flex;border-radius:8px;overflow:hidden;height:28px' });
        const draw = () => {
          const rgb = fromHsl(hsl).map(Math.round), hex = toHex(rgb);
          const onWhite = contrast(rgb, [255, 255, 255]), onBlack = contrast(rgb, [0, 0, 0]);
          swatch.style.background = hex; swatch.style.color = onWhite >= onBlack ? '#fff' : '#000';
          swatch.textContent = `${T('Text on it')}: ${Math.max(onWhite, onBlack).toFixed(1)} : 1`;
          native.value = hex; if (document.activeElement !== typed) typed.value = hex;
          sliders.forEach(([, range], i) => { range.value = Math.round(hsl[i]); });
          out[0].textContent = hex; out[1].textContent = `rgb(${rgb.join(', ')})`; out[2].textContent = `hsl(${Math.round(hsl[0])}, ${Math.round(hsl[1])}%, ${Math.round(hsl[2])}%)`;
          shades.replaceChildren(...[92, 80, 68, 56, 44, 32, 20, 10].map(l => h('button', { title: toHex(fromHsl([hsl[0], hsl[1], l])), style: `flex:1;border:0;padding:0;cursor:pointer;background:${toHex(fromHsl([hsl[0], hsl[1], l]))}`, onclick: () => { hsl[2] = l; draw(); } })));
        };
        const take = hex => { if (/^#[0-9a-f]{6}$/i.test(hex)) { hsl = toHsl(toRgb(hex)); draw(); } };
        native.oninput = () => take(native.value);
        typed.oninput = () => take(typed.value.trim().replace(/^([0-9a-f]{6})$/i, '#$1'));
        body.append(swatch, h('div', { class: 'tl-row' }, native, typed), ...sliders.map(s => s[0]), shades,
          h('div', { class: 'tl-card', style: 'display:flex;flex-direction:column;gap:4px' }, ...out.map(o => h('div', { class: 'tl-row' }, o, copyButton(() => o.textContent)))));
        draw();
        win.show();
      },
    },
  });
})();
