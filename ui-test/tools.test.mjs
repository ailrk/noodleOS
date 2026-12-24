// The tools on Home that keep something or write a file, held to it: a note
// on a calendar's day is on the person's other device, a stroke on the sketch
// pad too, and what Photo Filter and the pad save is a picture on disk.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { Desk, admin, item } from './desk.mjs'

const sleep = ms => new Promise(done => setTimeout(done, ms))
// A red square, 16 by 16, as a PNG.
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGP8z8Dwn4EEwESK4lENQ0gDAJ1nAh7wzlVUAAAAAElFTkSuQmCC', 'base64')
// A PNG's width and height, from its header.
const sizeOf = bytes => { assert.equal(bytes.subarray(1, 4).toString(), 'PNG'); return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)] }

describe('tools that keep something, or write a file', () => {
  let desk, page, other

  before(async () => {
    desk = await Desk.open(folder => writeFileSync(join(folder, 'square.png'), png))
    page = desk.page
    await page.size(1500, 1100)
    other = await desk.loggedIn(admin.name, admin.password)
    await other.click('.target-tab[data-target-type="home"]')
  })
  after(() => desk?.close())

  const win = title => `.noodleos-window[data-shot=${JSON.stringify(title)}]`
  const name = (who, title) => who.until(`(() => {
    const w = [...document.querySelectorAll(".noodleos-window")].find(w => w.querySelector(".noodleos-window-title")?.textContent === ${JSON.stringify(title)})
    if (w) w.dataset.shot = ${JSON.stringify(title)}
    return !!w
  })()`, `the ${title} window`)
  const tool = async title => {
    await page.click('.target-tab[data-target-type="home"]')
    // (The box is opened again if it didn't: Home may still have been drawing when it was clicked.)
    const icon = `.home-box-panel .hlink-icon[data-key="tool:${title}/${title}"]`
    for (let tries = 0; tries < 4 && !await page.evaluate(`!!document.querySelector(${JSON.stringify(icon)})`); tries++) {
      await page.click('.hlink-icon[data-key="box:default/group/Tools"]')
      await sleep(500)
    }
    await page.click(icon)
    await name(page, title)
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
  const onDisk = async (...path) => { for (let tries = 0; tries < 50 && !existsSync(join(desk.server.folder, ...path)); tries++) await sleep(100); return readFileSync(join(desk.server.folder, ...path)) }

  test("Calendar: a note on a day is there on the person's other device", async () => {
    await tool('Calendar')
    const today = await page.evaluate('(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` })()')
    await page.type(`${win('Calendar')} textarea`, 'dentist at four')
    await name(other, 'Calendar')
    await other.until(`document.querySelector(${JSON.stringify(win('Calendar') + ` [data-day="${today}"]`)})?.dataset.noted === "true"`, 'the day to be marked on the other device')
    assert.equal(await other.evaluate(`document.querySelector(${JSON.stringify(win('Calendar') + ' textarea')}).value`), 'dentist at four')
    await closeAll()
  })

  test("Sketch Pad: a stroke drawn is on the other device's sheet, and Save writes the sheet as a picture", async () => {
    await tool('Sketch Pad')
    await desk.openStorage(page)                    // (Save writes into the folder shown)
    const sheet = `${win('Sketch Pad')} canvas`, at = await middle(sheet)
    await drag({ x: at.x - 80, y: at.y - 40 }, { x: at.x + 80, y: at.y + 40 })
    await name(other, 'Sketch Pad')
    // Ink where there was none: some pixel of the other's sheet isn't white.
    await other.until(`(() => {
      const c = document.querySelector(${JSON.stringify(sheet)}); if (!c || !c.width) return false
      const px = c.getContext("2d").getImageData(0, 0, c.width, c.height).data
      for (let i = 0; i < px.length; i += 4) if (px[i] < 200) return true
      return false
    })()`, 'the stroke on the other device')
    await page.evaluate(`[...document.querySelectorAll(${JSON.stringify(win('Sketch Pad') + ' button')})].find(b => /Save/.test(b.textContent)).click()`)
    assert.deepEqual(sizeOf(await onDisk('sketch.png')), [1200, 800])
    await closeAll()
  })

  test('Photo Filter: the copy it saves is a picture beside the first, of its size, with the look in its name', async () => {
    await desk.openStorage(page)
    await page.click(item('square.png'))
    await name(page, 'square.png')
    await drag(`${win('square.png')} .noodleos-window-title`, { x: 420, y: 400 })
    await tool('Photo Filter')
    await drag(`${win('Photo Filter')} .noodleos-window-title`, { x: 1100, y: 360 })
    const ports = side => page.evaluate(`[...document.querySelectorAll(".node-port-${side}")].filter(p => p.getClientRects().length).map(p => { const r = p.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })`)
    // The picture's output (the one on the left) into the filter's input.
    await drag((await ports('output')).sort((a, b) => a.x - b.x)[0], (await ports('input'))[0])
    await page.until(`document.querySelector(${JSON.stringify(win('Photo Filter') + ' img')})?.naturalWidth > 0`, 'the picture in the filter')
    await page.evaluate(`[...document.querySelectorAll(${JSON.stringify(win('Photo Filter') + ' button')})].find(b => b.textContent === "Sepia").click()`)
    await page.evaluate(`[...document.querySelectorAll(${JSON.stringify(win('Photo Filter') + ' button')})].find(b => /Save a copy/.test(b.textContent)).click()`)
    const copy = await onDisk('square (sepia).png')
    assert.deepEqual(sizeOf(copy), [16, 16])
    assert.ok(!copy.equals(png), 'the copy is the first picture, unchanged')
    assert.ok(readFileSync(join(desk.server.folder, 'square.png')).equals(png), 'the first picture was changed')
  })
})
