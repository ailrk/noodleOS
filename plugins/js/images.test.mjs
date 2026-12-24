// The Images plugin, held to what each tool is for. What's done to pictures
// is tried on pictures made for it (a red half and a blue half says at once
// whether the right part was kept), and the windows by using them: what a
// copy is called, where it lands, and that it's the picture it should be.
//
//   just test_plugins
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'
import { after, before, describe, test } from 'node:test'
import { Desk, item } from '../../ui-test/desk.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const sleep = ms => new Promise(done => setTimeout(done, ms))
/** A PNG file: `colour(x, y)` gives each pixel's [red, green, blue]. */
function png(w, h, colour) {
  const crcs = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n >>> 0 })
  const crc = bytes => { let c = ~0; for (const b of bytes) c = crcs[(c ^ b) & 255] ^ (c >>> 8); return ~c >>> 0 }
  const chunk = (kind, data) => { const out = Buffer.alloc(12 + data.length); out.writeUInt32BE(data.length); out.write(kind, 4); data.copy(out, 8); out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length); return out }
  const head = Buffer.alloc(13); head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head.set([8, 2, 0, 0, 0], 8)
  const rows = Buffer.alloc(h * (1 + w * 3))
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rows.set(colour(x, y), y * (1 + w * 3) + 1 + x * 3)
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))])
}
const halves = png(40, 20, x => x < 20 ? [255, 0, 0] : [0, 0, 255])          // red on the left, blue on the right
const sizeOf = bytes => bytes.subarray(1, 4).toString() === 'PNG' ? [bytes.readUInt32BE(16), bytes.readUInt32BE(20)] : null
// A small JPEG that says what camera took it (EXIF), to be stripped of that.
const jpeg = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCAAQABADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAH/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAABf/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AIAGPv/Z', 'base64')
const exif = (() => { const body = Buffer.concat([Buffer.from('Exif\0\0MM\0*\0\0\0\x08', 'latin1'), Buffer.from([0, 1, 0x01, 0x0F, 0, 2, 0, 0, 0, 4]), Buffer.from('Cam\0'), Buffer.from([0, 0, 0, 0])]); const size = Buffer.alloc(2); size.writeUInt16BE(body.length + 2); return Buffer.concat([jpeg.subarray(0, 2), Buffer.from([0xFF, 0xE1]), size, body, jpeg.subarray(2)]) })()

describe('Images', () => {
  let desk, page

  before(async () => {
    desk = await Desk.open(folder => {
      mkdirSync(join(folder, 'album'))
      writeFileSync(join(folder, 'halves.png'), halves)
      writeFileSync(join(folder, 'shot.jpg'), exif)
      for (const [name, rgb] of [['1 red.png', [255, 0, 0]], ['2 green.png', [0, 200, 0]], ['3 blue.png', [0, 0, 255]]]) writeFileSync(join(folder, 'album', name), png(64, 48, () => rgb))
    }, { plugins: [join(here, 'images', 'images.js')] })
    page = desk.page
    await page.size(1500, 1100)
    // For trying what's done to pictures: one made here, and what a canvas holds as numbers.
    await page.evaluate(`(() => {
      const I = window.noodleosImages
      window.made = (w, h, colour) => { const c = I.sheet(w, h), p = c.getContext('2d'); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { p.fillStyle = 'rgb(' + colour(x, y).join(',') + ')'; p.fillRect(x, y, 1, 1) } return c }
      window.pixel = (c, x, y) => [...c.getContext('2d').getImageData(x, y, 1, 1).data].slice(0, 3)
      window.twoHalves = () => made(40, 20, x => x < 20 ? [255, 0, 0] : [0, 0, 255])
    })()`)
  })
  after(() => desk?.close())

  const ask = code => page.evaluate(`(async () => { const I = window.noodleosImages; return (${code}) })()`)
  const win = title => `.noodleos-window[data-shot=${JSON.stringify(title)}]`
  const named = title => page.until(`(() => {
    const w = [...document.querySelectorAll(".noodleos-window")].find(w => w.querySelector(".noodleos-window-title")?.textContent === ${JSON.stringify(title)})
    if (w) w.dataset.shot = ${JSON.stringify(title)}
    return !!w
  })()`, `the ${title} window`)
  const pick = async words => {
    await page.until(`[...document.querySelectorAll("#contextmenu .dropdown-item")].some(e => e.textContent.trim() === ${JSON.stringify(words)})`, `"${words}" in the menu`)
    await page.evaluate(`[...document.querySelectorAll("#contextmenu .dropdown-item")].find(e => e.textContent.trim() === ${JSON.stringify(words)}).click()`)
  }
  const onItem = async (name, words) => { await page.click(item(name), 'right'); await pick(words) }
  const press = (title, words) => page.evaluate(`[...document.querySelectorAll(${JSON.stringify(win(title) + ' button')})].find(b => (b.getAttribute("aria-label") ?? b.textContent).trim() === ${JSON.stringify(words)}).click()`)
  const setTo = (title, key, value) => page.evaluate(`(e => { e.value = ${JSON.stringify(String(value))}; e.dispatchEvent(new Event(e.tagName === "SELECT" || e.type !== "range" ? "change" : "input", { bubbles: true })) })(document.querySelector(${JSON.stringify(win(title) + ` [data-key="${key}"]`)}))`)
  const ready = title => page.until(`!!document.querySelector(${JSON.stringify(win(title) + ' .images-says')})?.dataset.width`, `${title} to have made its picture`)
  const closeAll = () => page.evaluate('document.querySelectorAll(".noodleos-window .noodleos-window-btn.closes-held").forEach(b => b.click())')
  const onDisk = async (...path) => { for (let tries = 0; tries < 60 && !existsSync(join(desk.server.folder, ...path)); tries++) await sleep(100); return readFileSync(join(desk.server.folder, ...path)) }
  const top = () => page.click('#path-breadcrumb li[data-path="."]')

  test('crop keeps the part asked for, after turning', async () => {
    assert.deepEqual(await ask('(c => [c.width, c.height, pixel(c, 2, 2), pixel(c, 17, 17)])(I.crop(twoHalves(), { box: [0.5, 0, 0.5, 1] }))'), [20, 20, [0, 0, 255], [0, 0, 255]])
    // Turned a quarter to the right, the red half (which was on the left) is on top.
    assert.deepEqual(await ask('(c => [c.width, c.height, pixel(c, 10, 5), pixel(c, 10, 35)])(I.crop(twoHalves(), { turns: 1 }))'), [20, 40, [255, 0, 0], [0, 0, 255]])
    assert.deepEqual(await ask('(c => [pixel(c, 5, 5), pixel(c, 35, 5)])(I.crop(twoHalves(), { flip: true }))'), [[0, 0, 255], [255, 0, 0]])
  })

  test('adjust: brighter is brighter, no colour is grey, and nothing set changes nothing', async () => {
    const mean = canvas => `(c => { const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2]; return s / (d.length / 4 * 3) })(${canvas})`
    const grey = 'made(16, 16, (x, y) => [60 + x * 8, 90, 120 - y * 4])'
    const [before, up, down] = [await ask(mean(grey)), await ask(mean(`I.adjust(${grey}, { exposure: 50 })`)), await ask(mean(`I.adjust(${grey}, { exposure: -50 })`))]
    assert.ok(up > before + 20 && down < before - 20, `${down} < ${before} < ${up}`)
    assert.ok((await ask(`pixel(I.adjust(${grey}, { saturation: -100 }), 3, 3)`)).every((v, _, all) => Math.abs(v - all[0]) <= 1))
    assert.deepEqual(await ask(`pixel(I.adjust(${grey}, {}), 5, 7)`), await ask(`pixel(${grey}, 5, 7)`))
  })

  test('coarser, and as seen without colour: only the colours they should have', async () => {
    const colours = canvas => `(c => { const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data, seen = new Set(); for (let i = 0; i < d.length; i += 4) seen.add(d[i] + "," + d[i + 1] + "," + d[i + 2]); return [...seen].sort() })(${canvas})`
    const ramp = 'made(32, 32, (x, y) => [x * 8, y * 8, 128])'
    assert.deepEqual(await ask(colours(`I.coarse(${ramp}, "two colours")`)), ['0,0,0', '255,255,255'])
    // A mosaic of 8: the 32 by 32 picture is 16 blocks, each of one colour.
    assert.equal((await ask(colours(`I.coarse(${ramp}, "mosaic", 8)`))).length, 16)
    assert.ok((await ask(`pixel(I.seenAs(${ramp}, "Achromatopsia (no colour)"), 20, 9)`)).every((v, _, all) => v === all[0]))
  })

  test('palette and difference: two halves are two colours, half and half; a picture differs from itself nowhere', async () => {
    const found = await ask('I.palette(twoHalves(), 2)')
    assert.deepEqual(found.map(c => c.hex).sort(), ['#0000ff', '#ff0000'])
    assert.ok(found.every(c => Math.abs(c.share - 0.5) < 0.05))
    assert.equal(await ask('I.difference(twoHalves(), twoHalves()).share'), 0)
    assert.equal(await ask('I.difference(twoHalves(), made(40, 20, () => [255, 0, 0])).share'), 0.5)
  })

  test('a GIF made of frames is one a browser reads, with every frame as it was', async () => {
    const read = await ask(`(async () => {
      const bytes = I.gif([made(24, 16, () => [255, 0, 0]), made(24, 16, () => [0, 200, 0]), made(24, 16, (x) => x < 12 ? [0, 0, 255] : [255, 255, 0])], 20)
      const decoder = new ImageDecoder({ data: bytes, type: 'image/gif' })
      await decoder.tracks.ready
      const frames = []
      for (let n = 0; n < decoder.tracks.selectedTrack.frameCount; n++) { const { image } = await decoder.decode({ frameIndex: n }), c = I.sheet(image.displayWidth, image.displayHeight); c.getContext('2d').drawImage(image, 0, 0); frames.push([c.width, c.height, pixel(c, 3, 3), pixel(c, 20, 3)]) }
      return frames
    })()`)
    const near = (got, want) => got.every((v, i) => Math.abs(v - want[i]) <= 8)       // (a GIF's colours are told apart to 5 bits each)
    assert.equal(read.length, 3)
    assert.ok(read.every(f => f[0] === 24 && f[1] === 16))
    assert.ok(near(read[0][2], [255, 0, 0]) && near(read[1][2], [0, 200, 0]) && near(read[2][2], [0, 0, 255]) && near(read[2][3], [255, 255, 0]), JSON.stringify(read))
  })

  test('a PDF made of pictures has a page each, and says truly where its parts are', async () => {
    const bytes = Buffer.from(await ask(`(async () => { const page = async c => ({ jpeg: new Uint8Array(await (await I.encoded(c, 'image/jpeg', 0.8)).arrayBuffer()), width: c.width, height: c.height }); return [...I.pdf([await page(twoHalves()), await page(made(30, 60, () => [9, 9, 9]))])] })()`))
    const text = bytes.toString('latin1')
    assert.ok(text.startsWith('%PDF-1.4') && text.trimEnd().endsWith('%%EOF'))
    assert.equal(text.match(/\/Type \/Page /g).length, 2)
    // Its table says where each numbered part starts: at each such place there is that part.
    const table = Number(/startxref\n(\d+)/.exec(text)[1]), places = [...text.slice(table).matchAll(/(\d{10}) 00000 n/g)].map(m => Number(m[1]))
    assert.equal(places.length, 8)
    places.forEach((at, n) => assert.ok(text.startsWith(`${n + 1} 0 obj`, at), `part ${n + 1} isn't where the table says`))
  })

  test('Crop and rotate, from a picture\'s menu: the copy is beside it, named for what was done, turned', async () => {
    await onItem('halves.png', 'Crop and rotate')
    await named('Crop and rotate'); await ready('Crop and rotate')
    await press('Crop and rotate', 'Turn right')
    await page.until(`document.querySelector(${JSON.stringify(win('Crop and rotate') + ' .images-says')}).dataset.width === "20"`, 'it to be turned')
    await press('Crop and rotate', 'Save a copy')
    assert.deepEqual(sizeOf(await onDisk('halves (cropped).png')), [20, 40])
    assert.ok(readFileSync(join(desk.server.folder, 'halves.png')).equals(halves), 'the picture itself was changed')
    await closeAll()
  })

  test('Resize and convert: half the size, and the kind of file asked for', async () => {
    await onItem('halves.png', 'Resize and convert')
    await named('Resize and convert'); await ready('Resize and convert')
    await setTo('Resize and convert', 'percent', 50)
    await page.until(`document.querySelector(${JSON.stringify(win('Resize and convert') + ' .images-says')}).dataset.width === "20"`, 'it to be half as wide')
    await press('Resize and convert', 'Save a copy')
    const copy = await onDisk('halves (50%).jpg')
    assert.deepEqual([copy[0], copy[1], copy[2]], [0xFF, 0xD8, 0xFF], 'a JPEG')
    assert.deepEqual(await ask(`(async () => { const b = await createImageBitmap(await (await fetch(window.noodleos.files.url(${JSON.stringify(await page.evaluate('new URL(location).searchParams.get("target")'))}, "halves%20(50%25).jpg"))).blob()); return [b.width, b.height] })()`), [20, 10])
    await closeAll()
  })

  test('Strip metadata: the copy says nothing of the camera, and is the same picture', async () => {
    assert.equal(await ask(`I.telling(Uint8Array.from(${JSON.stringify([...exif])}))`), true)
    await onItem('shot.jpg', 'Strip metadata')
    await named('Strip metadata'); await ready('Strip metadata')
    await press('Strip metadata', 'Save a copy')
    const copy = await onDisk('shot (no metadata).jpg')
    assert.equal(copy.includes('Exif'), false)
    assert.equal(await ask(`I.telling(Uint8Array.from(${JSON.stringify([...copy])}))`), false)
    assert.ok(readFileSync(join(desk.server.folder, 'shot.jpg')).includes('Exif'), 'the picture itself was changed')
    await closeAll()
  })

  test('a chain: what Photo Filter saves, cabled from Crop, is beside the first picture', async () => {
    await onItem('halves.png', 'Crop and rotate')
    await named('Crop and rotate'); await ready('Crop and rotate')
    const drag = async (from, to) => {
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...from })
      await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...from, button: 'left', clickCount: 1 })
      for (let step = 1; step <= 6; step++) await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x + (to.x - from.x) * step / 6, y: from.y + (to.y - from.y) * step / 6, button: 'left', buttons: 1 })
      await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...to, button: 'left', clickCount: 1 })
      await sleep(300)
    }
    const middle = selector => page.until(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e || !e.getClientRects().length) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`, selector)
    await drag(await middle(`${win('Crop and rotate')} .noodleos-window-title`), { x: 380, y: 300 })
    await page.click('.target-tab[data-target-type="home"]')
    for (let tries = 0; tries < 4 && !await page.evaluate('!!document.querySelector(".home-box-panel .hlink-icon[data-key=\\"tool:Photo Filter/Photo Filter\\"]")'); tries++) { await page.click('.hlink-icon[data-key="box:default/group/Images"]'); await sleep(500) }
    await page.click('.home-box-panel .hlink-icon[data-key="tool:Photo Filter/Photo Filter"]')
    await named('Photo Filter')
    await drag(await middle(`${win('Photo Filter')} .noodleos-window-title`), { x: 1150, y: 320 })
    const ports = side => page.evaluate(`[...document.querySelectorAll(".node-port-${side}")].filter(p => p.getClientRects().length).map(p => { const r = p.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })`)
    // Crop's output (the one on the left) into the filter's input (the one on the right).
    await drag((await ports('output')).sort((a, b) => a.x - b.x)[0], (await ports('input')).sort((a, b) => b.x - a.x)[0])
    await ready('Photo Filter')
    await press('Photo Filter', 'Sepia')
    await sleep(600)
    await press('Photo Filter', 'Save a copy')
    const copy = await onDisk('halves (cropped) (sepia).png')
    assert.deepEqual(sizeOf(copy), [40, 20])
    await closeAll()
  })

  test('many at once: a batch, a contact sheet, a PDF and a GIF of a folder\'s pictures, each what it says', async () => {
    await desk.openStorage(page); await top(); await page.click(item('album'))
    await page.until('document.querySelector("#path-breadcrumb li.active")?.textContent.trim() === "album"', 'the album')
    const make = async (menu, title, settings = {}) => {
      await page.click('#view', 'right'); await pick(menu)
      await named(title)
      for (const [key, value] of Object.entries(settings)) await setTo(title, key, value)
      await press(title, 'Make it')
      await page.until(`document.querySelector(${JSON.stringify(win(title) + ' .many-says')})?.dataset.done === "true"`, `${title} to be done`, 30000)
      await closeAll()
    }
    await make('Images: batch…', 'Batch', { most: 32, kind: 'PNG', mark: '' })
    assert.deepEqual(readdirSync(join(desk.server.folder, 'album', 'resized')).sort(), ['1 red.png', '2 green.png', '3 blue.png'])
    assert.deepEqual(sizeOf(await onDisk('album', 'resized', '3 blue.png')), [32, 24])
    await make('Images: to a PDF', 'Photos to PDF')
    const pdf = (await onDisk('album', 'pictures.pdf')).toString('latin1')
    assert.ok(pdf.startsWith('%PDF-') && pdf.match(/\/Type \/Page /g).length === 3, 'a PDF of three pages')
    await make('Images: to a GIF', 'GIF maker', { most: 32, seconds: 0.1 })
    const gif = await onDisk('album', 'animation.gif')
    assert.equal(gif.subarray(0, 6).toString(), 'GIF89a')
    assert.deepEqual([gif.readUInt16LE(6), gif.readUInt16LE(8)], [32, 24])
    // (Last: a sheet is a picture too, and would be a page and a frame of the others.)
    await make('Images: contact sheet', 'Contact sheet', { columns: 3, cell: 60, names: 'no' })
    assert.deepEqual((await onDisk('album', 'contact sheet.jpg')).subarray(0, 3), Buffer.from([0xFF, 0xD8, 0xFF]))
    // (The pictures themselves are as they were.)
    assert.deepEqual(sizeOf(readFileSync(join(desk.server.folder, 'album', '1 red.png'))), [64, 48])
  })
})
