// The plugins for data (a chart of a table, JSON asked and compared, a
// notebook of code, a log followed, a contact file), each held to what it
// says of the data given it.
//
//   just test_plugins
import assert from 'node:assert/strict'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { after, before, describe, test } from 'node:test'
import { Desk, item } from '../../ui-test/desk.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const plugins = ['chart', 'json-tools', 'notebook', 'log-viewer', 'contacts'].map(name => join(here, name, name + '.js'))
const sleep = ms => new Promise(done => setTimeout(done, ms))

describe('plugins for data', () => {
  let desk, page, folder

  before(async () => {
    desk = await Desk.open(dir => {
      folder = dir
      writeFileSync(join(dir, 'sales.csv'), 'month,north,south,note\nJan,10,4,a\nFeb,30,8,b\nMar,20,"1,200",c\n')
      writeFileSync(join(dir, 'app.log'), '10:00 INFO started\n10:01 WARN disk is filling\n10:02 ERROR disk full\n')
      writeFileSync(join(dir, 'people.vcf'), ['BEGIN:VCARD', 'VERSION:3.0', 'N:Lovelace;Ada;;;', 'FN:Ada Lovelace', 'ORG:Analytical Engines', 'TEL;TYPE=CELL:+44 20 7946 0000', 'item1.EMAIL;TYPE=INTERNET:ada@example.org',
        'NOTE:first line\\nsecond', 'END:VCARD', 'BEGIN:VCARD', 'VERSION:2.1', 'N:Hopper;Grace', 'TEL;WORK;VOICE:555-0100', 'END:VCARD'].join('\r\n'))
      writeFileSync(join(dir, 'sums.jsnb'), JSON.stringify({ cells: [{ kind: 'text', source: '# Sums' }, { kind: 'code', source: 'scope.rows = [{ n: 1 }, { n: 2 }, { n: 39 }]' },
        { kind: 'code', source: 'print("adding");\nconst text = new TextDecoder().decode(await files.read(folder.target, files.join(folder.path, "sales.csv")));\nreturn scope.rows.reduce((sum, r) => sum + r.n, 0) + text.split("\\n").length' },
        { kind: 'code', source: 'nothing.here' }] }))
    }, { plugins })
    page = desk.page
    await page.size(1500, 1000)
  })
  after(() => desk?.close())

  const menu = async (name, words) => {
    await page.click(item(name), 'right')
    await page.until(`[...document.querySelectorAll("#contextmenu .dropdown-item")].some(e => e.textContent.trim() === ${JSON.stringify(words)})`, `"${words}" in the menu`)
    await page.evaluate(`[...document.querySelectorAll("#contextmenu .dropdown-item")].find(e => e.textContent.trim() === ${JSON.stringify(words)}).click()`)
  }
  const tool = async title => {
    await page.click('.target-tab[data-target-type="home"]')
    const icon = `.home-box-panel .hlink-icon[data-key="tool:${title}/${title}"]`
    for (let tries = 0; tries < 4 && !await page.evaluate(`!!document.querySelector(${JSON.stringify(icon)})`); tries++) { await page.click('.hlink-icon[data-key="box:default/group/Data"]'); await sleep(500) }
    await page.click(icon)
    await page.shown('.noodleos-window')
    await desk.openStorage(page)
  }
  const press = words => page.evaluate(`[...document.querySelectorAll(".noodleos-window button")].find(b => b.textContent.trim() === ${JSON.stringify(words)}).click()`)
  const closeAll = async () => { await page.evaluate('document.querySelectorAll(".noodleos-window .noodleos-window-btn.closes-held").forEach(b => b.click())'); await page.until('!document.querySelector(".noodleos-window")', 'the windows to close') }
  const onDisk = async name => { for (let tries = 0; tries < 50 && !existsSync(join(folder, name)); tries++) await sleep(100); return readFileSync(join(folder, name), 'utf8') }

  test('what they make of data: a table\'s series, an axis\'s marks, a path into JSON, two compared, a table of objects, a log\'s lines, a card', async () => {
    const out = await page.evaluate(`(() => {
      const table = noodleosChart.seriesOf([['month', 'north', 'south', 'note'], ['Jan', '10', '4', 'a'], ['Feb', '30', '', 'b'], ['Mar', '20', '1,200', 'c']])
      const data = { users: [{ name: 'ada', tags: ['x'] }, { name: 'grace', tags: [] }], count: 2 }
      const rows = noodleosJson.toRows([{ a: 1, b: { c: 2 } }, { a: 'x, y', d: true }])
      return { table, ticks: [noodleosChart.ticks(0, 97), noodleosChart.ticks(-3, 12), noodleosChart.ticks(0.2, 0.9)], rows: noodleosChart.rowsOf([{ a: 1 }, { b: 2 }]),
        names: noodleosJson.query(data, 'users[*].name'), one: noodleosJson.query(data, 'users[1].name'), dotted: noodleosJson.query(data, '$.users.0.tags'), none: noodleosJson.query(data, 'users[5].name') === undefined,
        differ: noodleosJson.differences({ a: 1, b: [1, 2], gone: true }, { a: 1, b: [1, 3], came: null }),
        rows2: rows, back: noodleosJson.fromRows(noodleosJson.toRows([{ a: 1, b: 'two', c: true, d: null }])),
        levels: ['12:00 ERROR no', 'warning: low', 'x DEBUG y', 'an errorless line', 'Traceback (most recent call last):'].map(noodleosLog.levelOf),
        narrowed: ['GET /a 200', 'GET /b 500', 'get /c 200'].filter(noodleosLog.wanted('/ 5\\\\d\\\\d$/')).concat(['GET /a', 'get /b', 'put'].filter(noodleosLog.wanted('get'))) }
    })()`)
    assert.deepEqual(out.table, { labels: ['Jan', 'Feb', 'Mar'], series: [{ name: 'north', values: [10, 30, 20] }, { name: 'south', values: [4, null, 1200] }] })
    assert.deepEqual(out.ticks, [[0, 20, 40, 60, 80, 100], [-5, 0, 5, 10, 15], [0.2, 0.4, 0.6, 0.8, 1]])
    assert.deepEqual(out.rows, [['a', 'b'], [1, null], [null, 2]].map(r => r.map(v => v ?? undefined)).map(r => JSON.parse(JSON.stringify(r))))
    assert.deepEqual([out.names, out.one, out.dotted, out.none], [['ada', 'grace'], 'grace', ['x'], true])
    assert.deepEqual(out.differ, [{ path: 'b[1]', was: 2, now: 3 }, { path: 'gone', was: true }, { path: 'came', now: null }])
    assert.deepEqual(out.rows2, [['a', 'b', 'd'], [1, '{"c":2}', ''], ['x, y', '', true]])
    assert.deepEqual(out.back, [{ a: 1, b: 'two', c: true, d: '' }])
    assert.deepEqual(out.levels, ['error', 'warn', 'debug', '', 'error'])
    assert.deepEqual(out.narrowed, ['GET /b 500', 'GET /a', 'get /b'])
  })

  test('Chart: a CSV from its menu is drawn with a mark for every number, and saved as a picture', async () => {
    await menu('sales.csv', 'Chart')
    await page.until('document.querySelector(".chart-says")?.dataset.series === "north,south"', 'the chart')
    assert.equal(await page.evaluate('document.querySelectorAll(".chart-stage svg circle").length'), 6)
    await page.evaluate('(s => { s.value = "bar"; s.dispatchEvent(new Event("change")) })(document.querySelector(".noodleos-window select"))')
    await page.until('document.querySelectorAll(".chart-stage svg path").length === 6', 'six bars')
    await press('Save as SVG')
    const svg = await onDisk('sales (chart).svg')
    assert.match(svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/); assert.equal(svg.match(/<path /g).length, 6)
    await closeAll()
  })

  test('JSON tools: a path typed gives what is there, and a list of objects is saved as CSV', async () => {
    await tool('JSON tools')
    await page.type('.noodleos-window textarea[aria-label="a"]', '[{"name":"ada","born":1815},{"name":"grace","born":1906}]')
    await page.type('.noodleos-window input[aria-label="Path"]', '[*].born')
    await page.until('document.querySelector(".json-out")?.textContent.replace(/\\s/g, "") === "[1815,1906]"', 'the answer')
    await page.evaluate('(s => { s.value = "csv"; s.dispatchEvent(new Event("change")) })(document.querySelector(".noodleos-window select"))')
    await page.until('document.querySelector(".json-out")?.dataset.done === "csv"', 'the table')
    await press('Save')
    assert.equal(await onDisk('table.csv'), 'name,born\nada,1815\ngrace,1906\n')
    await closeAll()
  })

  test('Notebook: a notebook file opens as its cells; run, each shows what it made, a later one using an earlier one\'s, and a mistake says so', async () => {
    await page.click(item('sums.jsnb'))
    await page.until('document.querySelectorAll(".noodleos-window .notebook-cell").length === 4', 'the four cells')
    assert.equal(await page.evaluate('document.querySelector(".notebook-cell[data-kind=text] .notebook-read h1")?.textContent'), 'Sums')
    await press('Run all')
    await page.until('document.querySelector(".notebook-says")?.dataset.ran === "all"', 'the cells to run')
    const outs = await page.evaluate('[...document.querySelectorAll(".notebook-out")].map(o => [o.dataset.ran, o.textContent])')
    assert.equal(outs[0][0], 'ok'); assert.match(outs[0][1], /n\s*1\s*2\s*39/)
    assert.deepEqual(outs[1], ['ok', 'adding47'])           // (1 + 2 + 39, and the five lines the CSV splits into)
    assert.equal(outs[2][0], 'error'); assert.match(outs[2][1], /nothing is not defined/)
    await press('Save')
    await page.until('document.querySelector(".notebook-says")?.dataset.saved === "sums.jsnb"', 'the notebook to be saved')
    assert.equal(JSON.parse(readFileSync(join(folder, 'sums.jsnb'), 'utf8')).cells.length, 4)
    await closeAll()
  })

  test('Log viewer: the lines there are shown by how grave they are, and a line written later appears', async () => {
    await page.click(item('app.log'))
    await page.until('document.querySelector(".log-says")?.dataset.lines === "3"', 'the three lines')
    assert.deepEqual(await page.evaluate('[...document.querySelectorAll(".log-lines div")].map(d => d.dataset.level)'), ['', 'warn', 'error'])
    appendFileSync(join(folder, 'app.log'), '10:03 ERROR still full\n')
    await page.until('document.querySelector(".log-says")?.dataset.lines === "4"', 'the new line', 15000)
    assert.equal(await page.evaluate('document.querySelector(".log-lines").lastChild.textContent'), '10:03 ERROR still full')
    await page.evaluate('(s => { s.value = "error"; s.dispatchEvent(new Event("change")) })(document.querySelector(".noodleos-window select"))')
    await page.until('document.querySelector(".log-says")?.dataset.lines === "2"', 'the errors only')
    await closeAll()
  })

  test('Contacts: everyone in a contact file, whichever way it was written, found by what is typed', async () => {
    await page.click(item('people.vcf'))
    await page.until('document.querySelector(".contacts-says")?.dataset.people === "2"', 'the two people')
    const cards = await page.evaluate('[...document.querySelectorAll("[data-contact]")].map(c => c.textContent)')
    assert.match(cards[0], /Ada Lovelace.*Analytical Engines.*\+44 20 7946 0000\s*cell.*ada@example\.org.*first line\nsecond/s)
    assert.match(cards[1], /Grace Hopper.*555-0100\s*work/s)
    await page.type('.noodleos-window input[type=search]', '0100')
    await page.until('document.querySelector(".contacts-says")?.dataset.people === "1"', 'the one with that number')
  })
})
