// What's on the desktop itself: the Desk clock plugin on Home, and a picture
// made the wallpaper from its menu.
//
//   just test_plugins
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { after, before, describe, test } from 'node:test'
import { Desk, item } from '../../ui-test/desk.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGP8z8Dwn4EEwESK4lENQ0gDAJ1nAh7wzlVUAAAAAElFTkSuQmCC', 'base64')

describe('on the desktop', () => {
  let desk, page

  before(async () => {
    desk = await Desk.open(folder => writeFileSync(join(folder, 'square.png'), png), { plugins: [join(here, 'desk-clock/desk-clock.js')] })
    page = desk.page
  })
  after(() => desk?.close())

  test('Desk clock: the time is on Home, and not over the files', async () => {
    await page.click('.target-tab[data-target-type="home"]')
    await page.until('(c => !!c && c.style.display !== "none" && /\\d{1,2}.\\d{2}/.test(c.firstChild.textContent))(document.querySelector(".desk-clock"))', 'the clock on Home')
    await desk.openStorage(page)
    await page.until('document.querySelector(".desk-clock").style.display === "none"', 'the clock to be away over the files', 5000)
  })

  test("a picture's menu makes it the wallpaper", async () => {
    assert.equal(await page.evaluate('document.documentElement.classList.contains("has-wallpaper")'), false)
    await page.click(item('square.png'), 'right')
    await page.until('[...document.querySelectorAll("#contextmenu .dropdown-item")].some(e => e.textContent.trim() === "Set as wallpaper")', '"Set as wallpaper" in the menu')
    await page.evaluate('[...document.querySelectorAll("#contextmenu .dropdown-item")].find(e => e.textContent.trim() === "Set as wallpaper").click()')
    await page.until('document.documentElement.classList.contains("has-wallpaper")', 'the wallpaper')
  })
})
