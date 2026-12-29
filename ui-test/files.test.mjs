// What's done to files through the page is done to the files: after each
// thing someone does (make, go in, rename, copy, move, delete), the folder on
// disk is what they'd expect, and the page shows what's on disk.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { Desk, item, entry } from './desk.mjs'

describe('files, through the page', () => {
  let desk, page

  // docs/ (a.txt) and top.txt.
  before(async () => {
    desk = await Desk.open(folder => {
      mkdirSync(join(folder, 'docs'))
      writeFileSync(join(folder, 'docs', 'a.txt'), 'in docs')
      writeFileSync(join(folder, 'top.txt'), 'at the top')
    })
    page = desk.page
    page.sayYes()   // ("Delete this?")
  })

  after(() => desk?.close())

  test('a folder made in the page is made on disk, and can be gone into', async () => {
    await page.click('.btn-new')
    await page.click(entry('bxs-folder-plus'))
    await page.type('#new-folder-modal input[name="new-folder"]', 'plans')
    await page.click('#new-folder-modal button[type=submit]')
    await desk.showing(['docs', 'plans', 'top.txt'])
    assert.deepEqual(desk.onDisk(), ['docs', 'plans', 'top.txt'])

    await page.click(item('docs'))
    await desk.showing(['a.txt'])
  })

  test("a file made in a folder is made in that folder, empty", async () => {
    await page.click('.btn-new')
    await page.click(entry('bxs-file-plus'))
    await page.type('#new-file-modal input[name="new-file"]', 'notes.txt')
    await page.click('#new-file-modal button[type=submit]')
    await desk.showing(['a.txt', 'notes.txt'])
    assert.deepEqual(desk.onDisk('docs'), ['a.txt', 'notes.txt'])
    assert.equal(readFileSync(join(desk.server.folder, 'docs', 'notes.txt'), 'utf8'), '')
  })

  test('a renamed file keeps its bytes under its new name, and the old name is gone', async () => {
    await desk.choose('a.txt', 'bxs-rename')
    await page.evaluate('document.querySelector("#rename-modal input[name=new]").value = ""')
    await page.type('#rename-modal input[name=new]', 'b.txt')
    await page.click('#rename-modal button[type=submit]')
    await desk.showing(['b.txt', 'notes.txt'])
    assert.deepEqual(desk.onDisk('docs'), ['b.txt', 'notes.txt'])
    assert.equal(readFileSync(join(desk.server.folder, 'docs', 'b.txt'), 'utf8'), 'in docs')
  })

  // (From here: docs/ has b.txt and notes.txt; plans/ is empty; top.txt is at the top.)
  const top = async () => { await page.click('#path-breadcrumb li[data-path="."]'); await desk.showing(desk.onDisk()) }
  const into = async name => { await page.click(item(name)); await desk.showing(desk.onDisk(name)) }
  const paste = () => page.click('#control-panel button[hx-post="/files/paste"]')
  const read = (...path) => readFileSync(join(desk.server.folder, ...path), 'utf8')

  test('a copied file is in both places, with the same bytes', async () => {
    await desk.choose('b.txt', 'bxs-copy-alt')
    await top()
    await into('plans')
    await paste()
    await desk.showing(['b.txt'])
    assert.equal(read('plans', 'b.txt'), 'in docs')
    assert.equal(read('docs', 'b.txt'), 'in docs')
  })

  test("a file moved onto a name that's taken gets a name of its own: nothing is written over, nothing is lost", async () => {
    writeFileSync(join(desk.server.folder, 'plans', 'top.txt'), 'already in plans')
    await top()
    await desk.choose('top.txt', 'bx-cut')
    await into('plans')
    await paste()
    await desk.showing(['b.txt', 'top (1).txt', 'top.txt'])
    assert.equal(read('plans', 'top.txt'), 'already in plans')
    assert.equal(read('plans', 'top (1).txt'), 'at the top')
    assert.deepEqual(desk.onDisk(), ['docs', 'plans'])
  })

  test('typing in the search box shows the files with that in their name, and only those', async () => {
    await page.type('#search-bar input[name=search]', 'top')
    await desk.showing(['top (1).txt', 'top.txt'])
    await page.evaluate('(() => { const box = document.querySelector("#search-bar input[name=search]"); box.value = ""; box.dispatchEvent(new Event("input", { bubbles: true })) })()')
    await desk.showing(['b.txt', 'top (1).txt', 'top.txt'])
  })

  test('the list and the thumbnails show the same files; sorted by name, they are in the order of their names', async () => {
    const before = await desk.shown()
    await page.click('#control-panel button[hx-get^="/layout"]')
    await page.until('!!document.querySelector("#table.list-view, table#table, #table:not(.thumbnail-view)")', 'the other layout')
    assert.deepEqual(await desk.shown(), before)
    await page.click('#control-panel .control-panel-dropdown-btn > button')
    await page.click('#control-panel [data-sort-field="name"]')
    const inOrder = () => page.evaluate('[...document.querySelectorAll("#table .table-item")].map(e => e.dataset.name)')
    const sorted = [...before].sort((a, b) => a.localeCompare(b))
    await page.until(`(() => { const names = JSON.stringify([...document.querySelectorAll("#table .table-item")].map(e => e.dataset.name)); return names === ${JSON.stringify(JSON.stringify(sorted))} || names === ${JSON.stringify(JSON.stringify([...sorted].reverse()))} })()`, 'the files in the order of their names')
    assert.equal((await inOrder()).length, before.length)
  })

  test('a deleted file is gone from disk; a deleted folder goes with all that was in it', async () => {
    await desk.choose('b.txt', 'bxs-trash')
    await desk.showing(['top (1).txt', 'top.txt'])
    assert.deepEqual(desk.onDisk('plans'), ['top (1).txt', 'top.txt'])
    await top()
    await desk.choose('plans', 'bxs-trash')
    await desk.showing(['docs'])
    assert.deepEqual(desk.onDisk(), ['docs'])
  })

  test("what's put in the folder from outside shows up without anyone reloading", async () => {
    // (Someone else, a moment later: a notice that comes within a second of the page's own last
    // look at the folder is taken to be about that look, and isn't acted on.)
    await new Promise(later => setTimeout(later, 1200))
    writeFileSync(join(desk.server.folder, 'from-outside.txt'), 'hello')
    await page.until(`!!document.querySelector(${JSON.stringify(item('from-outside.txt'))})`, 'the file made outside to be shown', 20000)
    rmSync(join(desk.server.folder, 'from-outside.txt'))
    await page.until(`!document.querySelector(${JSON.stringify(item('from-outside.txt'))})`, 'the file removed outside to be gone', 20000)
  })

  test("a menu someone has open stays open while the page fetches something by itself", async () => {
    await page.click('.btn-new')
    await page.shown(entry('bxs-folder-plus'))
    // (What the page does when it hears the folder changed.)
    await page.evaluate(`htmx.ajax('GET', '/view', { target: 'body', swap: 'none' })`)
    await new Promise(later => setTimeout(later, 400))   // (a menu that closes takes a moment to go)
    await page.click(entry('bxs-folder-plus'))
    await page.shown('#new-folder-modal')
  })
})
