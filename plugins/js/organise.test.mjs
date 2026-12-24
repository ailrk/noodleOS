// The plugins that put files in order (two folders compared and mirrored,
// photos sorted by date, text found in files, a file locked and unlocked,
// what's large, what's starred), each used as someone uses it and held to
// what's on disk afterwards.
//
//   just test_plugins
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, readdirSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { after, before, describe, test } from 'node:test'
import { Desk, item } from '../../ui-test/desk.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const plugins = ['compare-folders', 'sort-by-date', 'find-in-files', 'encrypt', 'big-old-files', 'stars'].map(name => join(here, name, name + '.js'))
const sleep = ms => new Promise(done => setTimeout(done, ms))

// A JPEG as far as its date: the start of one, with an Exif block saying when.
const jpegTaken = when => {
  const exif = Buffer.concat([Buffer.from('Exif\0\0'), Buffer.from('II*\0\x08\0\0\0', 'latin1'), Buffer.from(when + '\0')])
  const size = Buffer.alloc(2); size.writeUInt16BE(exif.length + 2)
  return Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE1]), size, exif, Buffer.from([0xFF, 0xD9])])
}

describe('plugins that put files in order', () => {
  let desk, page, folder

  before(async () => {
    desk = await Desk.open(dir => {
      folder = dir
      for (const d of ['first/deep', 'second', 'photos', 'texts/more']) mkdirSync(join(dir, d), { recursive: true })
      writeFileSync(join(dir, 'first/same.txt'), 'same'); writeFileSync(join(dir, 'second/same.txt'), 'same')
      writeFileSync(join(dir, 'first/changed.txt'), 'new and longer'); writeFileSync(join(dir, 'second/changed.txt'), 'old')
      writeFileSync(join(dir, 'first/deep/new.txt'), 'new'); writeFileSync(join(dir, 'second/theirs.txt'), 'theirs')
      writeFileSync(join(dir, 'photos/a.jpg'), jpegTaken('2021:03:04 10:00:00'))
      writeFileSync(join(dir, 'photos/b.jpg'), jpegTaken('2024:11:30 23:59:59'))
      writeFileSync(join(dir, 'photos/c.png'), Buffer.from([0x89, 0x50, 0x4E, 0x47]))
      utimesSync(join(dir, 'photos/c.png'), new Date('2019-07-15T12:00:00'), new Date('2019-07-15T12:00:00'))
      writeFileSync(join(dir, 'texts/one.txt'), 'nothing here\nthe Needle is here\n')
      writeFileSync(join(dir, 'texts/more/two.md'), '# needle again\n')
      writeFileSync(join(dir, 'texts/big.bin'), Buffer.alloc(5000))
      writeFileSync(join(dir, 'secret.txt'), 'the plan')
    }, { plugins })
    page = desk.page
    await page.size(1500, 1000)
  })
  after(() => desk?.close())

  const menu = async (selector, words) => {
    await page.click(selector, 'right')
    await page.until(`[...document.querySelectorAll("#contextmenu .dropdown-item")].some(e => e.textContent.trim() === ${JSON.stringify(words)})`, `"${words}" in the menu`)
    await page.evaluate(`[...document.querySelectorAll("#contextmenu .dropdown-item")].find(e => e.textContent.trim() === ${JSON.stringify(words)}).click()`)
  }
  const into = async name => { await page.click(item(name)); await page.until(`!document.querySelector(${JSON.stringify(item(name))})`, `to be in ${name}`) }
  const top = async () => { await desk.openStorage(page); await page.click('#path-breadcrumb li[data-path="."]'); await page.shown(item('first')) }
  const press = (words, within = '.noodleos-window') => page.evaluate(`[...document.querySelectorAll(${JSON.stringify(within + ' button')})].find(b => b.textContent.trim() === ${JSON.stringify(words)}).click()`)
  const closeAll = () => page.evaluate('document.querySelectorAll(".noodleos-window .noodleos-window-btn.closes-held").forEach(b => b.click())')
  const until = async (ok, what) => { for (let tries = 0; tries < 60; tries++) { if (ok()) return; await sleep(100) } assert.fail(`waited for ${what}`) }

  test('the ways they tell things apart: two folders, a photo\'s date, a locked file', async () => {
    const out = await page.evaluate(`(async () => {
      const d = noodleosCompareFolders.differences(new Map([['a', { size: 1 }], ['b', { size: 2 }], ['c', { size: 3 }]]), new Map([['b', { size: 2 }], ['c', { size: 9 }], ['d', { size: 1 }]]))
      const jpeg = new Uint8Array([${[...jpegTaken('2021:03:04 10:00:00')]}])
      const locked = await noodleosEncrypt.lock(new TextEncoder().encode('the plan'), 'right')
      const wrong = await noodleosEncrypt.unlock(locked, 'wrong').then(() => 'opened', e => e.message)
      const changed = locked.slice(); changed[changed.length - 1] ^= 1
      return { d, taken: noodleosSortByDate.takenAt(jpeg), none: noodleosSortByDate.takenAt(new Uint8Array([1, 2, 3, 4, 5])),
        back: new TextDecoder().decode(await noodleosEncrypt.unlock(locked, 'right')), wrong, tampered: await noodleosEncrypt.unlock(changed, 'right').then(() => 'opened', () => 'refused'),
        hidden: !new TextDecoder('latin1').decode(locked).includes('the plan') }
    })()`)
    assert.deepEqual(out.d, { onlyFirst: ['a'], onlySecond: ['d'], differ: ['c'], alike: 1 })
    assert.deepEqual(out.taken, [2021, 3]); assert.equal(out.none, null)
    assert.equal(out.back, 'the plan'); assert.equal(out.wrong, "That isn't its passphrase."); assert.equal(out.tampered, 'refused'); assert.equal(out.hidden, true)
  })

  test('Compare and mirror: says what differs, copies what the second lacks, and removes nothing', async () => {
    await page.click('.target-tab[data-target-type="home"]')
    const icon = '.home-box-panel .hlink-icon[data-key="tool:Compare and mirror/Compare and mirror"]'
    for (let tries = 0; tries < 4 && !await page.evaluate(`!!document.querySelector(${JSON.stringify(icon)})`); tries++) { await page.click('.hlink-icon[data-key="box:default/group/Organise"]'); await sleep(500) }
    await page.click(icon)
    await page.shown('.noodleos-window .compare-list')
    await top(); await into('first'); await page.click('.noodleos-window button[data-side="0"]')
    await top(); await into('second'); await page.click('.noodleos-window button[data-side="1"]')
    await press('Compare')
    await page.until('document.querySelector(".compare-says")?.dataset.done === "true"', 'the comparison')
    assert.deepEqual(await page.evaluate('[...document.querySelectorAll("[data-diff]")].map(e => e.dataset.diff)'), ['+ deep/new.txt', '≠ changed.txt', '− theirs.txt'])
    page.sayYes()
    await press('Copy to the second →')
    await page.until('document.querySelector(".compare-says")?.dataset.copied === "2"', 'the copying')
    assert.equal(readFileSync(join(folder, 'second/deep/new.txt'), 'utf8'), 'new')
    assert.equal(readFileSync(join(folder, 'second/changed.txt'), 'utf8'), 'new and longer')
    assert.equal(readFileSync(join(folder, 'second/theirs.txt'), 'utf8'), 'theirs')
    await closeAll()
  })

  test('Sort photos by date: each picture goes to the year and month it was taken (or last changed)', async () => {
    await top(); await into('photos')
    await menu('#table', 'Sort photos by date')
    await page.until('!document.querySelector(".noodleos-window .btn-accent")?.disabled && document.querySelectorAll(".noodleos-window [data-into]").length === 3', 'the plan')
    await press('Move them')
    await until(() => existsSync(join(folder, 'photos/2019/07/c.png')), 'the pictures to be moved')
    assert.deepEqual(readdirSync(join(folder, 'photos')).sort(), ['2019', '2021', '2024'])
    assert.ok(existsSync(join(folder, 'photos/2021/03/a.jpg')) && existsSync(join(folder, 'photos/2024/11/b.jpg')))
  })

  test('Find in files: every line with the words, in the folders below too, whatever the letters\' case', async () => {
    await top(); await into('texts')
    await menu('#table', 'Find in files…')
    await page.type('.noodleos-window input[type=text]', 'needle')
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
    await page.until('document.querySelector(".find-says")?.dataset.done === "2"', 'two lines found')
    assert.deepEqual((await page.evaluate('[...document.querySelectorAll("[data-found]")].map(e => e.dataset.found)')).sort(), ['texts/more/two.md:1', 'texts/one.txt:2'])
    await closeAll()
  })

  test('Large and old files: the largest is first, and only what is ticked is deleted', async () => {
    await menu('#table', 'Large and old files…')
    await page.until('document.querySelector(".big-says")?.dataset.files === "3"', 'the files to be read')
    assert.equal(await page.evaluate('document.querySelector(".noodleos-window [data-file]").dataset.file'), 'texts/big.bin')
    await page.click('.noodleos-window [data-file="texts/big.bin"] input')
    page.sayYes()
    await page.evaluate('[...document.querySelectorAll(".noodleos-window button")].find(b => /Delete the ticked/.test(b.textContent)).click()')
    await until(() => !existsSync(join(folder, 'texts/big.bin')), 'the file to be deleted')
    assert.ok(existsSync(join(folder, 'texts/one.txt')) && existsSync(join(folder, 'texts/more/two.md')))
    await closeAll()
  })

  test("Encrypt: the locked file can't be read, and unlocks to what it was", async () => {
    await top()
    await menu(item('secret.txt'), 'Lock with a passphrase…')
    await page.type('.noodleos-window input[aria-label="Passphrase"]', 'correct horse')
    await page.type('.noodleos-window input[aria-label="Passphrase, once more"]', 'correct horse')
    await press('Lock')
    await until(() => existsSync(join(folder, 'secret.txt.locked')), 'the locked file')
    assert.ok(!readFileSync(join(folder, 'secret.txt.locked')).includes('the plan'))
    await page.shown(item('secret.txt.locked'))
    await menu(item('secret.txt.locked'), 'Unlock…')
    await page.type('.noodleos-window input[aria-label="Passphrase"]', 'correct horse')
    await press('Unlock')
    await until(() => existsSync(join(folder, 'secret (unlocked).txt')), 'the unlocked file')
    assert.equal(readFileSync(join(folder, 'secret (unlocked).txt'), 'utf8'), 'the plan')
  })

  test('Stars: a starred file is on the list, found by its tag, and still there in a new window', async () => {
    await menu(item('secret.txt'), 'Star')
    await page.shown('.noodleos-window [data-star="secret.txt"]')
    await menu(item('first'), 'Star')
    await page.shown('.noodleos-window [data-star="first"]')
    await page.type('.noodleos-window [data-star="secret.txt"] input', 'tax')
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
    await page.shown('.noodleos-window [data-star="secret.txt"] [data-tag="tax"]')
    await page.type('.noodleos-window input[type=search]', 'tax')
    await page.until('document.querySelectorAll(".noodleos-window [data-star]").length === 1', 'the list to narrow to the tag')
    await closeAll()
    await page.until('!document.querySelector(".noodleos-window")', 'the window to be closed')
    await menu(item('texts'), 'Star')
    await page.until('document.querySelectorAll(".noodleos-window [data-star]").length === 3', 'the stars to be back, with the new one')
    assert.equal(await page.evaluate('!!document.querySelector(".noodleos-window [data-star=\\"secret.txt\\"] [data-tag=\\"tax\\"]")'), true)
  })
})
