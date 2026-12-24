// The plugins a room uses together (slides, a shared text, a board, a queue,
// a video watched at once), each on two devices and held to what it's for:
// what one does, the other has.
//
//   just test_plugins
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { after, before, describe, test } from 'node:test'
import { Desk, admin, item } from '../../ui-test/desk.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const plugins = ['watch-together', 'slides', 'shared-document', 'board', 'queue'].map(name => join(here, name, name + '.js'))
const sleep = ms => new Promise(done => setTimeout(done, ms))

describe('plugins a room uses together', () => {
  let desk, page, other

  before(async () => {
    desk = await Desk.open(folder => {
      writeFileSync(join(folder, 'talk.md'), '# One\n\nfirst\n\n---\n\n# Two\n\nsecond\n\n---\n\n# Three\n')
      writeFileSync(join(folder, 'clip.mp4'), Buffer.alloc(64))
    }, { plugins })
    page = desk.page
    await page.size(1500, 1000)
    other = await desk.loggedIn(admin.name, admin.password)
    await other.click('.target-tab[data-target-type="home"]')
  })
  after(() => desk?.close())

  const win = title => `.noodleos-window[data-shot=${JSON.stringify(title)}]`
  const named = (who, title) => who.until(`(() => {
    const w = [...document.querySelectorAll(".noodleos-window")].find(w => w.querySelector(".noodleos-window-title")?.textContent === ${JSON.stringify(title)})
    if (w) w.dataset.shot = ${JSON.stringify(title)}
    return !!w
  })()`, `the ${title} window`)
  const tool = async title => {
    await page.click('.target-tab[data-target-type="home"]')
    const icon = `.home-box-panel .hlink-icon[data-key="tool:${title}/${title}"]`
    for (let tries = 0; tries < 4 && !await page.evaluate(`!!document.querySelector(${JSON.stringify(icon)})`); tries++) { await page.click('.hlink-icon[data-key="box:default/group/Together"]'); await sleep(500) }
    await page.click(icon)
    await named(page, title)
  }
  const fromMenu = async (name, words, title) => {
    await desk.openStorage(page)
    await page.click(item(name), 'right')
    await page.until(`[...document.querySelectorAll("#contextmenu .dropdown-item")].some(e => e.textContent.trim() === ${JSON.stringify(words)})`, `"${words}" in the menu`)
    await page.evaluate(`[...document.querySelectorAll("#contextmenu .dropdown-item")].find(e => e.textContent.trim() === ${JSON.stringify(words)}).click()`)
  }
  const closeAll = () => page.evaluate('document.querySelectorAll(".noodleos-window .noodleos-window-btn.closes-held").forEach(b => b.click())')
  const text = (who, selector) => who.evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent`)
  const frontmost = who => who.evaluate('[...document.querySelectorAll(".noodleos-window")].forEach(w => { w.dataset.shot = w.querySelector(".noodleos-window-title")?.textContent })')

  test('Slides: the file is cut into its slides, and a page turned on one device is turned on the other', async () => {
    await fromMenu('talk.md', 'Present as slides')
    await page.until('document.querySelector(".noodleos-window .slides-says")?.dataset.at === "1"', 'the first slide')
    await frontmost(page)
    assert.equal(await text(page, '.noodleos-window .slides-says'), '1 / 3')
    assert.match(await text(page, '.noodleos-window .slides-slide'), /One\s*first/)
    await other.until('document.querySelector(".noodleos-window .slides-says")?.dataset.at === "1"', 'the deck on the other device')
    await page.click('.noodleos-window button[aria-label="Next"]')
    await other.until('document.querySelector(".noodleos-window .slides-says")?.dataset.at === "2"', 'the other device to be on the second slide')
    assert.match(await text(other, '.noodleos-window .slides-slide'), /Two\s*second/)
    await closeAll()
  })

  test('Shared document: what two devices write is one text, and Save writes it to a file', async () => {
    await tool('Shared document')
    await page.type(`${win('Shared document')} textarea`, 'from the first. ')
    await named(other, 'Shared document')
    await other.until(`document.querySelector(${JSON.stringify(win('Shared document') + ' textarea')})?.value === "from the first. "`, 'the text on the other device')
    await other.evaluate(`(a => { a.focus(); a.setSelectionRange(a.value.length, a.value.length) })(document.querySelector(${JSON.stringify(win('Shared document') + ' textarea')}))`)
    await other.send('Input.insertText', { text: 'from the second.' })
    await page.until(`document.querySelector(${JSON.stringify(win('Shared document') + ' textarea')})?.value === "from the first. from the second."`, 'both, on the first device')
    await desk.openStorage(page)
    await page.evaluate(`[...document.querySelectorAll(${JSON.stringify(win('Shared document') + ' button')})].find(b => /Save/.test(b.textContent)).click()`)
    for (let tries = 0; tries < 50 && !existsSync(join(desk.server.folder, 'shared document.md')); tries++) await sleep(100)
    assert.equal(readFileSync(join(desk.server.folder, 'shared document.md'), 'utf8'), 'from the first. from the second.')
    await closeAll()
  })

  test("Board and Queue: a card added, and a hand raised, are on the other device; taken away there, they're gone here", async () => {
    await tool('Board')
    await page.type(`${win('Board')} [data-column="To do"] input`, 'write the docs')
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
    await named(other, 'Board')
    await other.shown(`${win('Board')} [data-column="To do"] [data-card="write the docs"]`)
    await other.click(`${win('Board')} [data-card="write the docs"] button`)
    await page.until(`!document.querySelector(${JSON.stringify(win('Board') + ' [data-card]')})`, 'the card to be gone on the first device')
    await closeAll()
    await tool('Queue')
    await page.click(`${win('Queue')} .btn-accent`)
    await named(other, 'Queue')
    await other.shown(`${win('Queue')} [data-waiting="${admin.name}"]`)
    await other.evaluate(`[...document.querySelectorAll(${JSON.stringify(win('Queue') + ' button')})].find(b => b.textContent === "Next").click()`)
    await page.until(`!document.querySelector(${JSON.stringify(win('Queue') + ' [data-waiting]')})`, 'the line to be empty on the first device')
    await closeAll()
  })

  test('Watch together: the video one device chose is the one the other has, paused where it is', async () => {
    await fromMenu('clip.mp4', 'Watch together')
    await page.until('document.querySelector(".noodleos-window .watch-says")?.dataset.playing === "false"', 'the video to be chosen')
    await other.until('/clip\\.mp4/.test(document.querySelector(".noodleos-window .watch-says")?.textContent ?? "")', 'the same video on the other device')
    assert.equal(await other.evaluate('document.querySelector(".noodleos-window .watch-says").dataset.playing'), 'false')
    assert.match(await other.evaluate('document.querySelector(".noodleos-window video").src'), /clip\.mp4/)
  })
})
