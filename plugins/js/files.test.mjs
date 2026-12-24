// The plugins of this folder that work on files, each used as someone uses it
// (ui-test/: the real program, a real browser) and held to what it's for:
// what's on disk afterwards, and what it says of what's there.
//
//   just test_plugins
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { after, before, describe, test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { Desk, entry, item } from '../../ui-test/desk.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const plugins = ['checksum', 'batch-rename', 'folder-sizes', 'duplicates', 'zip'].map(name => join(here, name, name + '.js'))
const sleep = ms => new Promise(done => setTimeout(done, ms))

describe('plugins that work on files', () => {
  let desk, page
  const big = randomBytes(40_000), twin = randomBytes(9_000)

  before(async () => {
    desk = await Desk.open(folder => {
      for (const dir of ['photos', 'photos/old', 'docs']) mkdirSync(join(folder, dir))
      writeFileSync(join(folder, 'photos', 'IMG_1.jpg'), big)
      writeFileSync(join(folder, 'photos', 'IMG_2.jpg'), twin)
      writeFileSync(join(folder, 'photos', 'old', 'copy of 2.jpg'), twin)
      writeFileSync(join(folder, 'photos', 'old', 'another 2.jpg'), twin)
      writeFileSync(join(folder, 'docs', 'a.txt'), 'alpha')
      writeFileSync(join(folder, 'docs', 'b.txt'), 'beta')
      writeFileSync(join(folder, 'hello.txt'), 'hello')
    }, { plugins })
    page = desk.page
  })
  after(() => desk?.close())

  const top = () => page.click('#path-breadcrumb li[data-path="."]')
  const into = async name => { await page.click(item(name)); await page.shown(`#path-breadcrumb li.active`); await sleep(400) }
  // A plugin's entry in a menu, by its words (they're the plugin's own).
  const pick = async words => {
    await page.until(`[...document.querySelectorAll("#contextmenu .dropdown-item")].some(e => e.textContent.trim() === ${JSON.stringify(words)})`, `"${words}" in the menu`)
    await page.evaluate(`[...document.querySelectorAll("#contextmenu .dropdown-item")].find(e => e.textContent.trim() === ${JSON.stringify(words)}).click()`)
  }
  const onSpace = async words => { await page.click('#view', 'right'); await pick(words) }
  const onItem = async (name, words) => { await page.click(item(name), 'right'); await pick(words) }
  const inWindow = selector => `.noodleos-window.is-front ${selector}`
  const closeWindows = () => page.evaluate('document.querySelectorAll(".noodleos-window .noodleos-window-btn.closes-held").forEach(b => b.click())')

  test("Checksum: a file's SHA-256 is its SHA-256, and a pasted one is told from a wrong one", async () => {
    await onItem('hello.txt', 'Checksum')
    const shown = await page.until(`document.querySelector(${JSON.stringify(inWindow('[data-sum="SHA-256"]'))})?.textContent`, 'the SHA-256')
    assert.equal(shown, createHash('sha256').update('hello').digest('hex'))
    await page.type(inWindow('input[type=text]'), createHash('sha1').update('hello').digest('hex'))
    await page.until(`/SHA-1/.test(document.querySelector(".noodleos-window.is-front").textContent)`, 'the pasted SHA-1 to be recognised')
    await closeWindows()
  })

  test('Folder sizes: a folder is given the size of everything under it', async () => {
    await onItem('photos', 'Folder sizes')
    const row = name => inWindow(`[data-name=${JSON.stringify(name)}]`)
    await page.shown(row('old'))
    // (To the tenth of a KB it shows: 2 × 9000 bytes.)
    assert.match(await page.evaluate(`document.querySelector(${JSON.stringify(row('old'))}).textContent`), /17\.6 KB/)
    assert.match(await page.evaluate(`document.querySelector(${JSON.stringify(row('IMG_1.jpg'))}).textContent`), /39\.1 KB/)
    await closeWindows()
  })

  test('Find duplicates: the same bytes are a group, and deleting the ticked leaves one of them', async () => {
    await onItem('photos', 'Find duplicates')
    await page.until(`document.querySelectorAll(${JSON.stringify(inWindow('[data-group] input[type=checkbox]'))}).length === 3`, 'the three copies, in one group')
    page.sayYes()
    await page.click(inWindow('button.btn-urgent'))
    await page.until(`!document.querySelector(".noodleos-window")`, 'the window to close when done')
    const left = [...readdirSync(join(desk.server.folder, 'photos')).map(n => 'photos/' + n), ...readdirSync(join(desk.server.folder, 'photos', 'old')).map(n => 'photos/old/' + n)]
      .filter(p => !p.endsWith('/old') && readFileSync(join(desk.server.folder, p)).equals(twin))
    assert.equal(left.length, 1, `one copy is to be left, and there are ${left.length}`)
    assert.ok(readFileSync(join(desk.server.folder, 'photos', 'IMG_1.jpg')).equals(big), 'a file that had no copy was touched')
  })

  test('Rename many: every file gets the name it was shown, and none is lost', async () => {
    await top(); await into('docs')
    await onSpace('Rename many…')
    await page.type(inWindow('input[aria-label="Add before"]'), 'note-')
    await page.click(inWindow('.btn-accent'))
    await page.until(`!document.querySelector(".noodleos-window")`, 'the window to close when done')
    assert.deepEqual(desk.onDisk('docs'), ['note-a.txt', 'note-b.txt'])
    assert.equal(readFileSync(join(desk.server.folder, 'docs', 'note-a.txt'), 'utf8'), 'alpha')
  })

  test('Rename many: nothing is renamed while two would get one name', async () => {
    await onSpace('Rename many…')
    await page.type(inWindow('input[aria-label="Find"]'), '-a')
    await page.type(inWindow('input[aria-label="Replace with"]'), '-b')
    await page.until(`document.querySelector(${JSON.stringify(inWindow('.btn-accent'))}).disabled`, 'Rename to be off while names clash')
    await closeWindows()
    assert.deepEqual(desk.onDisk('docs'), ['note-a.txt', 'note-b.txt'])
  })

  test("Zip: a folder's archive holds its files as they are, and unzipped they're the same again", async () => {
    await top()
    await onItem('docs', 'Zip this folder')
    await page.shown(item('docs.zip'))
    const listed = execFileSync('python3', ['-c', 'import sys, zipfile, json; z = zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print(json.dumps({n: z.read(n).decode() for n in z.namelist()}))', join(desk.server.folder, 'docs.zip')], { encoding: 'utf8' })
    assert.deepEqual(JSON.parse(listed), { 'docs/note-a.txt': 'alpha', 'docs/note-b.txt': 'beta' })
    await onItem('docs.zip', 'Unzip here')
    await page.shown(item('docs (1)'))
    // (Beside the folder that's there: under another name, and the same inside.)
    assert.equal(readFileSync(join(desk.server.folder, 'docs (1)', 'docs', 'note-b.txt'), 'utf8'), 'beta')
    assert.ok(existsSync(join(desk.server.folder, 'docs', 'note-a.txt')))
  })
})
