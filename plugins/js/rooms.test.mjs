// The plugins of this folder that people share (a list, a timer, a poll, pins
// on a picture) and those that pass things along cables (a file picked, shown,
// saved): each used as someone uses it, on two devices where it's shared, and
// held to what it's for.
//
//   just test_plugins
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { after, before, describe, test } from 'node:test'
import { Desk, admin, item } from '../../ui-test/desk.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const plugins = ['checklist', 'room-timer', 'poll', 'pins', 'save', 'file-picker', 'inspector'].map(name => join(here, name, name + '.js'))
const sleep = ms => new Promise(done => setTimeout(done, ms))
// A picture (a red square, as a PNG) to pin things to.
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGP8z8Dwn4EEwESK4lENQ0gDAJ1nAh7wzlVUAAAAAElFTkSuQmCC', 'base64')

describe('plugins people share, and plugins on cables', () => {
  let desk, page, other

  before(async () => {
    desk = await Desk.open(folder => {
      for (const dir of ['in', 'out']) mkdirSync(join(folder, dir))
      writeFileSync(join(folder, 'in', 'a.txt'), 'from a')
      writeFileSync(join(folder, 'in', 'b.txt'), 'from b')
      writeFileSync(join(folder, 'square.png'), png)
    }, { plugins })
    page = desk.page
    await page.size(1500, 1100)   // (room for several windows under the files)
    // The same person on another device: what's shared is on both.
    other = await desk.loggedIn(admin.name, admin.password)
    await other.click('.target-tab[data-target-type="home"]')
  })
  after(() => desk?.close())

  // A window by its title, on either device.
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
  const says = (who, selector) => who.evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].map(e => e.textContent.trim())`)
  // Press on one thing, carry it to another (or to a place), let go: a window by its title, a cable from port to port.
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
  // The port of a window: they're beside it, not in it, each knowing whose it is.
  const port = async (title, side) => {
    const id = await page.evaluate(`document.querySelector(${JSON.stringify(win(title))}).id || document.querySelector(${JSON.stringify(win(title))}).dataset.windowId || ""`)
    return page.until(`(() => {
      const w = document.querySelector(${JSON.stringify(win(title))}).getBoundingClientRect()
      const near = [...document.querySelectorAll(".node-port-${side}")].filter(p => p.getClientRects().length).map(p => { const r = p.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })
        .filter(p => p.y >= w.top - 12 && p.y <= w.bottom + 12).sort((p, q) => Math.abs(${side === 'output' ? 'w.right' : 'w.left'} - p.x) - Math.abs(${side === 'output' ? 'w.right' : 'w.left'} - q.x))[0]
      return near ?? null
    })()`, `the ${side} of ${title}`)
  }
  const cable = async (from, to) => drag(await port(from, 'output'), await port(to, 'input'))

  test("Checklist: what two devices add and tick at once is all there, on both", async () => {
    await tool('Checklist')
    await page.type(`${win('Checklist')} input[type=text]`, 'milk')
    await page.click(`${win('Checklist')} .btn-accent`)
    await name(other, 'Checklist')
    await other.until(`!!document.querySelector(${JSON.stringify(win('Checklist') + ' [data-item="milk"]')})`, 'the other device to have the item')
    // One adds while the other ticks.
    await other.type(`${win('Checklist')} input[type=text]`, 'eggs')
    await Promise.all([other.click(`${win('Checklist')} .btn-accent`), page.click(`${win('Checklist')} [data-item="milk"] input[type=checkbox]`)])
    const list = who => who.evaluate(`[...document.querySelectorAll(${JSON.stringify(win('Checklist') + ' [data-item]')})].map(e => (e.dataset.done === "true" ? "[x] " : "[ ] ") + e.dataset.item).sort()`)
    for (const who of [page, other]) await who.until(`document.querySelectorAll(${JSON.stringify(win('Checklist') + ' [data-item]')}).length === 2 && !!document.querySelector(${JSON.stringify(win('Checklist') + ' [data-item="milk"][data-done="true"]')})`, 'both changes, on both devices')
    assert.deepEqual(await list(page), ['[ ] eggs', '[x] milk'])
    assert.deepEqual(await list(other), ['[ ] eggs', '[x] milk'])
    await closeAll()
  })

  test('Room timer: started on one device, it counts down on the other', async () => {
    await tool('Room timer')
    await page.click(`${win('Room timer')} [data-minutes="5"]`)
    await page.click(`${win('Room timer')} .btn-accent`)
    await name(other, 'Room timer')
    const face = who => who.evaluate(`document.querySelector(${JSON.stringify(win('Room timer') + ' .timer-face')}).textContent`)
    await other.until(`/^04:5\\d$/.test(document.querySelector(${JSON.stringify(win('Room timer') + ' .timer-face')})?.textContent ?? "")`, 'the other device to be counting down from five minutes')
    const [mine, theirs] = [await face(page), await face(other)]
    const seconds = f => Number(f.slice(0, 2)) * 60 + Number(f.slice(3))
    assert.ok(Math.abs(seconds(mine) - seconds(theirs)) <= 1, `the two show ${mine} and ${theirs}`)
    // Paused on the other: it stops for both.
    await other.click(`${win('Room timer')} .btn-accent`)
    await sleep(1600)
    const paused = await face(page)
    await sleep(1200)
    assert.equal(await face(page), paused, 'it went on counting after it was paused elsewhere')
    await closeAll()
  })

  test('Poll: a person has one vote, wherever they cast it, and may change it', async () => {
    await tool('Poll')
    await page.type(`${win('Poll')} input[type=text]`, 'Lunch?')
    await page.type(`${win('Poll')} textarea`, 'ramen\nsoba\nudon')
    await page.click(`${win('Poll')} .btn-accent`)
    await page.click(`${win('Poll')} [data-option="soba"]`)
    await name(other, 'Poll')
    const count = (who, option) => who.until(`document.querySelector(${JSON.stringify(win('Poll'))} + ' [data-option="${option}"]')?.dataset.votes`, `the votes for ${option}`)
    await other.until(`document.querySelector(${JSON.stringify(win('Poll') + ' [data-option="soba"]')})?.dataset.votes === "1"`, 'the vote, on the other device')
    // Changed on the other device: it's moved, not added.
    await other.click(`${win('Poll')} [data-option="ramen"]`)
    await page.until(`document.querySelector(${JSON.stringify(win('Poll') + ' [data-option="ramen"]')})?.dataset.votes === "1"`, 'the changed vote')
    assert.deepEqual([await count(page, 'ramen'), await count(page, 'soba'), await count(page, 'udon')], ['1', '0', '0'])
    await closeAll()
  })

  test('File picker to Save: the file picked is written where Save was told, byte for byte; Inspector says what passed', async () => {
    // (Under the path and the first row of files, which are clicked below.)
    await tool('File picker'); await move('File picker', 420, 300)
    await tool('Save');        await move('Save', 900, 300)
    await tool('Inspector');   await move('Inspector', 900, 620)
    await desk.openStorage(page)
    await page.click('#path-breadcrumb li[data-path="."]')
    await page.click(item('in'))
    await page.until('document.querySelector("#path-breadcrumb li.active")?.textContent.trim() === "in"', 'the folder to pick from')
    await page.click(`${win('File picker')} .picker-where + span + button`)
    await page.shown(`${win('File picker')} [data-file="a.txt"]`)
    await page.click('#path-breadcrumb li[data-path="."]')
    await page.click(item('out'))
    await page.until('document.querySelector("#path-breadcrumb li.active")?.textContent.trim() === "out"', 'the folder to save into')
    await page.click(`${win('Save')} .save-where`)   // (bring it to the front)
    await page.evaluate(`[...document.querySelectorAll(${JSON.stringify(win('Save') + ' button')})].find(b => /folder shown/.test(b.textContent)).click()`)
    await page.until(`/out/.test(document.querySelector(${JSON.stringify(win('Save') + ' .save-where')}).textContent)`, 'Save to know its folder')
    await cable('File picker', 'Save')
    await cable('File picker', 'Inspector')
    await page.evaluate(`document.querySelector(${JSON.stringify(win('File picker') + ' [data-file="b.txt"]')}).click()`)
    await page.until(`/Saved "b.txt"/.test(document.querySelector(${JSON.stringify(win('Save') + ' .save-says')}).textContent)`, 'Save to say it saved')
    assert.equal(readFileSync(join(desk.server.folder, 'out', 'b.txt'), 'utf8'), 'from b')
    assert.equal(readFileSync(join(desk.server.folder, 'in', 'b.txt'), 'utf8'), 'from b')
    assert.match((await says(page, win('Inspector') + ' .inspector-kind'))[0], /^file/)
    assert.match((await says(page, win('Inspector') + ' .inspector-shown'))[0], /"name": "b.txt"/)
    await closeAll()
  })

  test('Pins: a remark pinned to a picture is on the other device, at the same place', async () => {
    await desk.openStorage(page)
    await page.click('#path-breadcrumb li[data-path="."]')
    await page.click(item('square.png'))
    await name(page, 'square.png'); await move('square.png', 380, 300)
    await tool('Pins'); await move('Pins', 1050, 320)
    await cable('square.png', 'Pins')
    await page.shown(`${win('Pins')} img`)
    await page.evaluate('window.prompt = () => "look here"')
    await page.until(`document.querySelector(${JSON.stringify(win('Pins') + ' img')}).naturalWidth > 0`, 'the picture')
    await page.click(`${win('Pins')} img`)
    await page.shown(`${win('Pins')} [data-pin="look here"]`)
    await name(other, 'Pins')
    await other.shown(`${win('Pins')} [data-pin="look here"]`)
    const at = who => who.evaluate(`(() => { const p = document.querySelector(${JSON.stringify(win('Pins') + ' .pin')}); return [p.style.left, p.style.top] })()`)
    assert.deepEqual(await at(other), await at(page))
    // (In the middle, where it was clicked: to a pixel of a small picture.)
    for (const part of await at(page)) assert.ok(Math.abs(parseFloat(part) - 50) < 5, `pinned at ${part}, not the middle`)
  })
})
