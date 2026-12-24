// The Record plugin (a voice memo, a camera's photo, the screen, a still from
// a video, a part of a sound), with the browser's made-up camera and
// microphone, held to the files it leaves on disk.
//
//   just test_plugins
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { after, before, describe, test } from 'node:test'
import { Desk, item } from '../../ui-test/desk.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const sleep = ms => new Promise(done => setTimeout(done, ms))

// Two seconds of a 440 Hz tone at half strength, one channel, 8000 samples a second.
const tone = () => {
  const n = 16000, out = Buffer.alloc(44 + n * 2)
  out.write('RIFF'); out.writeUInt32LE(36 + n * 2, 4); out.write('WAVEfmt ', 8); out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22)
  out.writeUInt32LE(8000, 24); out.writeUInt32LE(16000, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34); out.write('data', 36); out.writeUInt32LE(n * 2, 40)
  for (let i = 0; i < n; i++) out.writeInt16LE(Math.round(Math.sin(i / 8000 * 2 * Math.PI * 440) * 16383), 44 + i * 2)
  return out
}

describe('the Record plugin', () => {
  let desk, page, folder

  before(async () => {
    desk = await Desk.open(dir => { folder = dir; writeFileSync(join(dir, 'tone.wav'), tone()) }, { plugins: [join(here, 'images/images.js'), join(here, 'record/record.js')] })
    page = desk.page
    await page.size(1500, 1000)
  })
  after(() => desk?.close())

  const launch = async title => {
    await page.click('.target-tab[data-target-type="home"]')
    const icon = `.home-box-panel .hlink-icon[data-key="tool:${title}/${title}"]`
    for (let tries = 0; tries < 4 && !await page.evaluate(`!!document.querySelector(${JSON.stringify(icon)})`); tries++) { await page.click('.hlink-icon[data-key="box:default/group/Record"]'); await sleep(500) }
    await page.click(icon)
    await page.shown('.noodleos-window')
    await desk.openStorage(page)        // (what's recorded goes into the folder shown)
  }
  const menu = async (name, words) => {
    await page.click(item(name), 'right')
    await page.until(`[...document.querySelectorAll("#contextmenu .dropdown-item")].some(e => e.textContent.trim() === ${JSON.stringify(words)})`, `"${words}" in the menu`)
    await page.evaluate(`[...document.querySelectorAll("#contextmenu .dropdown-item")].find(e => e.textContent.trim() === ${JSON.stringify(words)}).click()`)
  }
  const press = words => page.evaluate(`[...document.querySelectorAll(".noodleos-window button")].find(b => b.textContent.trim() === ${JSON.stringify(words)}).click()`)
  const closeAll = async () => { await page.evaluate('document.querySelectorAll(".noodleos-window .noodleos-window-btn.closes-held").forEach(b => b.click())'); await page.until('!document.querySelector(".noodleos-window")', 'the windows to close') }
  const saved = async selector => { await page.until(`!!document.querySelector(${JSON.stringify(selector)})?.dataset.saved`, 'the file to be saved', 30000); return page.evaluate(`document.querySelector(${JSON.stringify(selector)}).dataset.saved`) }
  const record = async title => {
    await launch(title)
    await press('Record')
    await page.until('[...document.querySelectorAll(".noodleos-window button")].some(b => b.textContent.trim() === "Stop and save")', 'the recording to begin')
    await sleep(1500)
    await press('Stop and save')
    const name = await saved('.record-says')
    await closeAll()
    return name
  }

  test('a part of a sound: cut where asked, faded at its ends, as loud as it goes, and a WAV that says so', async () => {
    const out = await page.evaluate(`(() => {
      const whole = Float32Array.from({ length: 1000 }, (_, i) => i < 500 ? 0.25 : -0.5)
      const part = noodleosRecord.trimmed([whole], 100, { from: 2, to: 8, fadeIn: 1, fadeOut: 1, loud: true })[0]
      const file = noodleosRecord.wav([part, part], 100), v = new DataView(file.buffer)
      return { length: part.length, first: part[0], middle: part[300], last: part[part.length - 1], peak: Math.max(...part.map(Math.abs)), untouched: whole[300],
        bytes: file.length, channels: v.getUint16(22, true), rate: v.getUint32(24, true), data: v.getUint32(40, true) }
    })()`)
    assert.equal(out.length, 600); assert.equal(out.first, 0); assert.equal(out.last, 0)
    assert.ok(Math.abs(out.peak - 0.98) < 1e-6 && Math.abs(out.middle + 0.98) < 1e-6, 'the loudest is as loud as it goes')
    assert.equal(out.untouched, 0.25)
    assert.deepEqual([out.bytes, out.channels, out.rate, out.data], [44 + 2400, 2, 100, 2400])
  })

  test('Voice memo and Screen recorder: what was recorded between the two presses is a file in the folder', async () => {
    const memo = await record('Voice memo')
    assert.match(memo, /^memo .*\.(ogg|weba|m4a)$/)
    assert.ok(readFileSync(join(folder, memo)).length > 500, 'the memo has sound in it')
    const screen = await record('Screen recorder')
    assert.match(screen, /^screen .*\.(webm|mp4)$/)
    assert.ok(readFileSync(join(folder, screen)).length > 500, 'the recording has video in it')
  })

  test('Camera snapshot: the photo taken is a JPEG in the folder', async () => {
    await launch('Camera snapshot')
    await page.until('document.querySelector(".noodleos-window .btn-accent")?.disabled === false', 'the camera')
    await press('Take')
    const name = await saved('.snapshot-says')
    assert.deepEqual([...readFileSync(join(folder, name)).subarray(0, 3)], [0xFF, 0xD8, 0xFF])
    await closeAll()
  })

  test('Trim sound: the part asked for is saved beside the sound, as long as it should be', async () => {
    await menu('tone.wav', 'Trim sound…')
    await page.shown('.noodleos-window canvas')
    await page.evaluate(`(() => { const set = (label, v) => { const i = document.querySelector('.noodleos-window input[aria-label="' + label + '"]'); i.value = v; i.dispatchEvent(new Event('input')) }; set('From', 0.5); set('To', 1.5) })()`)
    await press('Save as WAV')
    assert.equal(await saved('.trim-says'), 'tone (trimmed).wav')
    const file = readFileSync(join(folder, 'tone (trimmed).wav'))
    assert.equal(file.toString('latin1', 0, 4), 'RIFF')
    // (A second of it, at whatever rate the browser read the sound at.)
    assert.equal(file.readUInt32LE(40) / 2, file.readUInt32LE(24))
    await closeAll()
  })

  test('Grab a frame: a still of the video, and a few seconds of it as a GIF, beside it', async () => {
    // A video to grab from: the screen recorded a moment ago.
    const video = readdirSync(folder).find(name => name.startsWith('screen '))
    await page.shown(item(video))
    await menu(video, 'Grab a frame…')
    await page.until('document.querySelector(".noodleos-window video")?.readyState >= 2', 'the video to be ready', 30000)
    await press('Save this frame')
    const still = await saved('.grab-says')
    assert.match(still, /\(at [\d.]+s\)\.png$/)
    assert.deepEqual([...readFileSync(join(folder, still)).subarray(0, 4)], [0x89, 0x50, 0x4E, 0x47])
    await page.evaluate('delete document.querySelector(".grab-says").dataset.saved')
    await press('GIF from here')
    const moving = await saved('.grab-says')
    assert.match(moving, /\.gif$/)
    assert.equal(readFileSync(join(folder, moving)).toString('latin1', 0, 6), 'GIF89a')
  })
})
