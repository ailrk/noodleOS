// Photo info: what a picture says of itself. Its size in pixels, and from a
// JPEG's EXIF: the camera and lens, when it was taken, how (exposure,
// aperture, ISO, focal length), and where, with a link to that place on a map.
// Read in the browser; nothing is sent anywhere but the map link you click.
(() => {
  const { T, h, open } = window.noodleos.toolkit;
  const F = window.noodleos.files;

  /** A JPEG's EXIF, as { Make, Model, DateTimeOriginal, ExposureTime, FNumber, ISO, FocalLength, LensModel, lat, lon }: what's there of them. */
  function exif(bytes) {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), out = {};
    if (v.getUint16(0) !== 0xFFD8) return out;
    let at = 2;
    while (at + 4 < v.byteLength && v.getUint8(at) === 0xFF) {
      const marker = v.getUint8(at + 1), size = v.getUint16(at + 2);
      if (marker === 0xE1 && v.getUint32(at + 4) === 0x45786966) return tiff(v, at + 10, out);
      if (marker === 0xDA) break;
      at += 2 + size;
    }
    return out;
  }
  function tiff(v, base, out) {
    const little = v.getUint16(base) === 0x4949;
    const u16 = at => v.getUint16(base + at, little), u32 = at => v.getUint32(base + at, little);
    const SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 10: 8 };
    /** A directory's entries: tag → its value (text, a number, or several numbers). */
    const read = dir => {
      const tags = new Map();
      if (!dir || base + dir + 2 > v.byteLength) return tags;
      for (let n = 0, count = u16(dir); n < count; n++) {
        const e = dir + 2 + n * 12, tag = u16(e), type = u16(e + 2), many = u32(e + 4);
        const where = (SIZE[type] ?? 1) * many > 4 ? u32(e + 8) : e + 8;
        if (base + where + (SIZE[type] ?? 1) * many > v.byteLength) continue;
        const one = k => type === 3 ? u16(where + k * 2) : type === 4 ? u32(where + k * 4)
          : type === 5 ? u32(where + k * 8) / (u32(where + k * 8 + 4) || 1)
          : type === 10 ? v.getInt32(base + where + k * 8, little) / (v.getInt32(base + where + k * 8 + 4, little) || 1) : v.getUint8(base + where + k);
        tags.set(tag, type === 2 ? new TextDecoder().decode(new Uint8Array(v.buffer, v.byteOffset + base + where, many)).replace(/\0.*$/, '').trim()
          : many === 1 ? one(0) : Array.from({ length: many }, (_, k) => one(k)));
      }
      return tags;
    };
    const main = read(u32(4)), shot = read(main.get(0x8769)), gps = read(main.get(0x8825));
    const put = (name, value) => { if (value !== undefined && value !== '') out[name] = value; };
    put('Make', main.get(0x010F)); put('Model', main.get(0x0110));
    put('DateTimeOriginal', shot.get(0x9003) ?? main.get(0x0132));
    put('ExposureTime', shot.get(0x829A)); put('FNumber', shot.get(0x829D)); put('ISO', shot.get(0x8827));
    put('FocalLength', shot.get(0x920A)); put('LensModel', shot.get(0xA434));
    const degrees = (parts, ref) => Array.isArray(parts) && parts.length === 3 ? (parts[0] + parts[1] / 60 + parts[2] / 3600) * (/[SW]/.test(ref ?? '') ? -1 : 1) : undefined;
    put('lat', degrees(gps.get(2), gps.get(1))); put('lon', degrees(gps.get(4), gps.get(3)));
    return out;
  }

  async function run(file, ui) {
    const { win, body } = open(ui, T('Photo info') + ': ' + file.fileName, 420, 380);
    const rows = h('div', { style: 'display:grid;grid-template-columns:auto 1fr;gap:6px 14px;align-items:baseline' }, h('span', { class: 'tl-muted' }, T('Reading…')));
    body.append(rows);
    win.show();
    try {
      const bytes = await F.read(file.targetId, file.filePath);
      const about = exif(bytes), lines = [[T('Size'), F.size(bytes.length)]];
      try { const picture = await createImageBitmap(new Blob([bytes])); lines.unshift([T('Pixels'), `${picture.width} × ${picture.height}`]); } catch { /* a kind the browser doesn't draw */ }
      const camera = [about.Make, about.Model].filter(Boolean).join(' ');
      if (camera) lines.push([T('Camera'), camera]);
      if (about.LensModel) lines.push([T('Lens'), about.LensModel]);
      if (about.DateTimeOriginal) lines.push([T('Taken'), about.DateTimeOriginal.replace(/^(\d{4}):(\d\d):(\d\d)/, '$1-$2-$3')]);
      const how = [about.ExposureTime && (about.ExposureTime >= 1 ? about.ExposureTime + ' s' : '1/' + Math.round(1 / about.ExposureTime) + ' s'),
        about.FNumber && 'f/' + Number(about.FNumber.toFixed(1)), about.ISO && 'ISO ' + about.ISO, about.FocalLength && Math.round(about.FocalLength) + ' mm'].filter(Boolean).join(' · ');
      if (how) lines.push([T('Exposure'), how]);
      rows.replaceChildren(...lines.flatMap(([name, value]) => [h('span', { class: 'tl-muted' }, name), h('span', { 'data-info': name, style: 'overflow-wrap:anywhere' }, value)]));
      if (about.lat !== undefined && about.lon !== undefined) {
        const place = `${about.lat.toFixed(5)}, ${about.lon.toFixed(5)}`;
        rows.append(h('span', { class: 'tl-muted' }, T('Place')), h('a', { 'data-info': 'Place', target: '_blank', rel: 'noopener', href: `https://www.openstreetmap.org/?mlat=${about.lat}&mlon=${about.lon}#map=14/${about.lat}/${about.lon}` }, place));
      }
      if (lines.length <= 2) body.append(h('div', { class: 'tl-muted' }, T('This picture says nothing more of itself.')));
    } catch (e) { rows.replaceChildren(h('span', { style: 'color:var(--danger)' }, e.message)); }
  }
  window.noodleos.registerPlugin({
    name: 'Photo info',
    icon: 'bx-info-circle',
    description: T("A picture's size, and from a photo's EXIF the camera, when and how it was taken, and where, on a map."),
    contextMenu: [{ mime: 'image', label: T('Photo info'), script: run }],
  });
})();
