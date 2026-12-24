// The Signals plugin's windows, cabled together in the page as someone would
// and held to what each is for: a tuner names the note it's sent, a meter
// reads the level, a modem's text arrives, a picture sent as sound comes back
// line for line, and what a recorder saves is a sound file of what it heard.
// (The codes themselves are tried without a page: signals.codes.test.mjs.)
//
//   just test_plugins
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { after, before, describe, test } from 'node:test'
import { Desk } from '../../ui-test/desk.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const sleep = ms => new Promise(done => setTimeout(done, ms))

describe('Signals', () => {
  let desk, page

  before(async () => {
    desk = await Desk.open(folder => writeFileSync(join(folder, 'notes.txt'), 'a folder to save into'), { plugins: [join(here, 'signals', 'signals.js')] })
    page = desk.page
    await page.size(1600, 1100)
  })
  after(() => desk?.close())

  const win = title => `.noodleos-window[data-shot=${JSON.stringify(title)}]`
  const tool = async title => {
    await page.click('.target-tab[data-target-type="home"]')
    // (The box is opened again if it didn't: Home may still have been drawing when it was clicked.)
    const icon = `.home-box-panel .hlink-icon[data-key="tool:${title}/${title}"]`
    for (let tries = 0; tries < 4 && !await page.evaluate(`!!document.querySelector(${JSON.stringify(icon)})`); tries++) {
      await page.click('.hlink-icon[data-key="box:default/group/Signals"]')
      await sleep(500)
    }
    await page.click(icon)
    await page.until(`(() => {
      const w = [...document.querySelectorAll(".noodleos-window:not([data-shot])")].find(w => w.querySelector(".noodleos-window-title")?.textContent === ${JSON.stringify(title)})
      if (w) w.dataset.shot = ${JSON.stringify(title)}
      return !!w
    })()`, `the ${title} window`)
  }
  const closeAll = () => page.evaluate('document.querySelectorAll(".noodleos-window .noodleos-window-btn.closes-held").forEach(b => b.click())')
  const middle = selector => page.until(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e || !e.getClientRects().length) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`, selector)
  const drag = async (from, to) => {
    const [a, b] = [typeof from === 'string' ? await middle(from) : from, typeof to === 'string' ? await middle(to) : to]
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...a })
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...a, button: 'left', clickCount: 1 })
    for (let step = 1; step <= 6; step++) await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: a.x + (b.x - a.x) * step / 6, y: a.y + (b.y - a.y) * step / 6, button: 'left', buttons: 1 })
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...b, button: 'left', clickCount: 1 })
    await sleep(300)
  }
  const move = (title, x, y) => drag(`${win(title)} .noodleos-window-title`, { x, y })
  // A window's port: they're beside it, not in it. The one level with it and nearest its side.
  const port = (title, side) => page.until(`(() => {
    const w = document.querySelector(${JSON.stringify(win(title))}).getBoundingClientRect(), edge = ${side === 'output' ? 'w.right' : 'w.left'}
    return [...document.querySelectorAll(".node-port-${side}")].filter(p => p.getClientRects().length).map(p => { const r = p.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })
      .filter(p => p.y >= w.top - 12 && p.y <= w.bottom + 12 && Math.abs(p.x - edge) < 40).sort((p, q) => Math.abs(edge - p.x) - Math.abs(edge - q.x))[0] ?? null
  })()`, `the ${side} of ${title}`)
  const cable = async (from, to) => drag(await port(from, 'output'), await port(to, 'input'))
  const of = (title, selector, what) => page.evaluate(`(e => e && (${what}))(document.querySelector(${JSON.stringify(win(title) + ' ' + selector)}))`)

  test('every window of it is there, and none failed to load', async () => {
    await page.click('.target-tab[data-target-type="home"]')
    const names = await page.evaluate('window.noodleos._jsPlugins.filter(p => p.desktop?.group === "Signals").map(p => p.name)')
    assert.equal(names.length, 28, names.join(', '))
    assert.deepEqual(await page.evaluate('(window.noodleos._pluginErrors ?? []).map(e => e.message)'), [])
  })

  test('Tone generator into Tuner and Level meter: the note it is, and as loud as it was set', async () => {
    await tool('Tone generator'); await move('Tone generator', 420, 80)       // (440 Hz, at half level, as it opens)
    await tool('Tuner');          await move('Tuner', 950, 80)
    await tool('Level meter');    await move('Level meter', 950, 360)
    await cable('Tone generator', 'Tuner')
    await cable('Tone generator', 'Level meter')
    await page.until(`!!document.querySelector(${JSON.stringify(win('Tuner') + ' .tuner-note')})?.dataset.hz`, 'the tuner to hear a pitch', 15000)
    assert.equal(await of('Tuner', '.tuner-note', 'e.textContent'), 'A4')
    assert.ok(Math.abs(Number(await of('Tuner', '.tuner-note', 'e.dataset.hz')) - 440) < 2, 'the pitch heard is 440 Hz')
    await page.until(`!!document.querySelector(${JSON.stringify(win('Level meter') + ' .level-row')})?.dataset.peak`, 'the meter to read a level')
    await sleep(500)
    const peak = Number(await of('Level meter', '.level-row', 'e.dataset.peak')), average = Number(await of('Level meter', '.level-row', 'e.dataset.average'))
    // A sine at half level: it peaks at a half, and its average (root of the mean square) is that over the root of two.
    assert.ok(peak > 0.42 && peak <= 0.5, `the peak read is ${peak}`)
    assert.ok(Math.abs(average - 0.5 / Math.SQRT2) < 0.03, `the average read is ${average}`)
    await closeAll()
  })

  test("Modem sender into Modem receiver: the text arrives as it was written", async () => {
    await tool('Modem sender');   await move('Modem sender', 420, 80)
    await tool('Modem receiver'); await move('Modem receiver', 950, 80)
    await cable('Modem sender', 'Modem receiver')
    const said = 'ramen at 8? ünï ☃'
    await page.type(`${win('Modem sender')} textarea`, said)
    await page.click(`${win('Modem sender')} button[aria-label="Send"]`)
    await page.until(`document.querySelector(${JSON.stringify(win('Modem receiver') + ' .signal-heard')})?.textContent === ${JSON.stringify(said)}`, 'the text to arrive', 20000)
    await closeAll()
  })

  test('Test card, as sound, and back: a Slow-scan receiver draws every line of it', async () => {
    await tool('Test card');          await move('Test card', 400, 60)
    await tool('Slow-scan sender');   await move('Slow-scan sender', 400, 420)
    await tool('Slow-scan receiver'); await move('Slow-scan receiver', 950, 420)
    await cable('Test card', 'Slow-scan sender')
    await cable('Slow-scan sender', 'Slow-scan receiver')
    await sleep(1500)                                      // (a picture of the card has been scanned in)
    await page.click(`${win('Slow-scan sender')} button[aria-label="Send what's shown"]`)
    await page.until(`document.querySelector(${JSON.stringify(win('Slow-scan receiver') + ' .slowscan-shown')})?.dataset.lines === "48"`, 'all 48 lines', 30000)
    // Colour bars: white at the left, yellow next (no blue), blue near the right (no red or green), black last.
    const pixel = x => page.evaluate(`[...document.querySelector(${JSON.stringify(win('Slow-scan receiver') + ' .slowscan-shown')}).getContext("2d").getImageData(${x}, 24, 1, 1).data].slice(0, 3)`)
    const [white, yellow, blue, black] = [await pixel(3), await pixel(11), await pixel(51), await pixel(60)]
    assert.ok(white.every(v => v > 200), `white came back as ${white}`)
    assert.ok(yellow[0] > 200 && yellow[1] > 200 && yellow[2] < 60, `yellow came back as ${yellow}`)
    assert.ok(blue[0] < 60 && blue[1] < 60 && blue[2] > 200, `blue came back as ${blue}`)
    assert.ok(black.every(v => v < 60), `black came back as ${black}`)
    await closeAll()
  })

  test('Recorder: what it saves is a sound file of the tone it heard, as long as it listened', async () => {
    await tool('Tone generator'); await move('Tone generator', 420, 420)
    await tool('Recorder');       await move('Recorder', 950, 420)
    await desk.openStorage(page)                             // (it saves into the folder shown)
    await cable('Tone generator', 'Recorder')
    const button = `${win('Recorder')} button[aria-label="Record, or stop and save"]`
    await page.until(`/record/.test(document.querySelector(${JSON.stringify(win('Recorder') + ' .recorder-told')}).textContent)`, 'the recorder to have a signal')
    await page.click(button)
    await page.until(`Number(document.querySelector(${JSON.stringify(win('Recorder') + ' .recorder-told')}).dataset.seconds) >= 1`, 'a second to be recorded')
    await page.click(button)
    const name = await page.until(`document.querySelector(${JSON.stringify(win('Recorder') + ' .recorder-told')}).dataset.saved`, 'the file to be saved')
    for (let tries = 0; tries < 50 && !existsSync(join(desk.server.folder, name)); tries++) await sleep(100)
    const wav = readFileSync(join(desk.server.folder, name))
    assert.equal(wav.subarray(0, 4).toString() + wav.subarray(8, 12).toString(), 'RIFFWAVE')
    assert.deepEqual([wav.readUInt16LE(22), wav.readUInt32LE(24), wav.readUInt16LE(34)], [1, 44100, 16], 'one channel, 44100 Hz, 16 bits')
    const samples = (wav.length - 44) / 2, seconds = samples / 44100
    assert.ok(seconds >= 0.9 && seconds < 3, `it holds ${seconds.toFixed(2)} s`)
    // The tone, not silence: it reaches near half level, and crosses nothing 880 times a second (440 Hz).
    let most = 0, crossings = 0
    for (let i = 1; i < samples; i++) { const a = wav.readInt16LE(44 + (i - 1) * 2), b = wav.readInt16LE(44 + i * 2); most = Math.max(most, Math.abs(b)); if ((a < 0) !== (b < 0)) crossings++ }
    assert.ok(most > 13000 && most < 17000, `its loudest sample is ${most}`)
    assert.ok(Math.abs(crossings / seconds - 880) < 12, `it crosses nothing ${Math.round(crossings / seconds)} times a second`)
    assert.deepEqual(readdirSync(desk.server.folder).sort(), ['notes.txt', name].sort())
  })
})
