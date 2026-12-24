// The tools on Home that keep something or write a file, held to it: a note
// on a calendar's day is on the person's other device, a stroke on the sketch
// pad too, and what the pad saves is a picture on disk.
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
    desk = await Desk.open(folder => {
      writeFileSync(join(folder, 'square.png'), png)
      // A calendar file: a meeting on the 10th of next month at 16:00, with an alarm of its own.
      const d = new Date(), next = new Date(d.getFullYear(), d.getMonth() + 1, 10), day = `${next.getFullYear()}${String(next.getMonth() + 1).padStart(2, '0')}10`
      writeFileSync(join(folder, 'team.ics'), ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', `DTSTART:${day}T160000`, 'SUMMARY:Planning\\, all', '  of us', 'LOCATION:Room 2',
        'BEGIN:VALARM', 'DESCRIPTION:not the title', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n'))
    })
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

  test("Calendar: a calendar file's events are on their days, and those that repeat on every day they fall on", async () => {
    const out = await page.evaluate(`(() => {
      const [weekly, monthly, counted] = noodleosCalendar.parseIcs(['BEGIN:VEVENT', 'DTSTART;VALUE=DATE:20260105', 'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;UNTIL=20260301', 'END:VEVENT',
        'BEGIN:VEVENT', 'DTSTART:20260131T090000Z', 'RRULE:FREQ=MONTHLY', 'END:VEVENT', 'BEGIN:VEVENT', 'DTSTART:20260101T100000', 'RRULE:FREQ=DAILY;COUNT=3', 'END:VEVENT'].join('\\n'))
      const on = (e, y, m, d) => noodleosCalendar.happensOn(e, new Date(y, m - 1, d))
      return { weekly: [on(weekly, 2026, 1, 5), on(weekly, 2026, 1, 7), on(weekly, 2026, 1, 12), on(weekly, 2026, 1, 19), on(weekly, 2026, 1, 20), on(weekly, 2026, 3, 2), on(weekly, 2026, 1, 4)],
        monthly: [on(monthly, 2026, 1, 31), on(monthly, 2026, 2, 28), on(monthly, 2026, 3, 31)], counted: [on(counted, 2026, 1, 1), on(counted, 2026, 1, 3), on(counted, 2026, 1, 4)] }
    })()`)
    assert.deepEqual(out.weekly, [true, true, false, true, false, false, false])
    assert.deepEqual(out.monthly, [true, false, true])
    assert.deepEqual(out.counted, [true, true, false])
    // (The Calendar of the test before is closing: only once it's gone is the new one the one found.)
    await page.until('!document.querySelector(".noodleos-window")', 'the earlier windows to be closed')
    await desk.openStorage(page)
    await page.click(item('team.ics'))
    await name(page, 'Calendar')
    await page.shown(`${win('Calendar')} [data-event="Planning, all of us"]`)
    assert.match(await page.evaluate(`document.querySelector(${JSON.stringify(win('Calendar') + ' [data-event]')}).textContent`), /16:00|4:00.*Planning, all of us · Room 2/)
    assert.match(await page.evaluate(`document.querySelector(${JSON.stringify(win('Calendar') + ' [data-events="1"]')}).dataset.day`), /-10$/)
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
})
