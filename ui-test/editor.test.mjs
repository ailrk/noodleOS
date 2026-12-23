// A text file opened in the page is the file: what's shown is what's on
// disk, and what's saved is what's on disk after.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { Desk, item } from './desk.mjs'

describe('a text file, in the editor', () => {
  let desk, page
  const text = 'first line\nsecond line, with é and 字\n'
  const onDisk = () => readFileSync(join(desk.server.folder, 'notes.txt'), 'utf8')
  const editor = '.noodleos-window .editor-text'

  before(async () => {
    desk = await Desk.open(folder => writeFileSync(join(folder, 'notes.txt'), text))
    page = desk.page
  })

  after(() => desk?.close())

  test('opened, it shows what the file holds', async () => {
    await page.click(item('notes.txt'))
    await page.until(`document.querySelector(${JSON.stringify(editor)})?.value === ${JSON.stringify(text)}`, "the file's text, in the editor")
  })

  test("typed in and saved, the file holds what the editor shows; before it's saved, the file is as it was", async () => {
    await page.click(editor)
    await page.evaluate(`document.querySelector(${JSON.stringify(editor)}).setSelectionRange(0, 0)`)
    await page.send('Input.insertText', { text: 'added at the start\n' })
    await page.until(`document.querySelector(${JSON.stringify(editor)}).value.startsWith("added at the start")`, 'what was typed, in the editor')
    assert.equal(onDisk(), text, 'the file changed before anyone saved')

    await page.click('.noodleos-window .editor-save')
    const wanted = 'added at the start\n' + text
    for (let tries = 0; onDisk() !== wanted; tries++) {
      assert.ok(tries < 100, `the file wasn't saved: it holds ${JSON.stringify(onDisk())}`)
      await new Promise(again => setTimeout(again, 50))
    }
    assert.equal(await page.evaluate(`document.querySelector(${JSON.stringify(editor)}).value`), wanted)
  })

  test("on her other device, the window is there too, with what was saved", async () => {
    // (Her desktop goes with her: what's open here is open there.)
    const other = await desk.loggedIn('ann', 'a-long-password-of-anns')
    await desk.openStorage(other)
    await other.until(`document.querySelector(${JSON.stringify(editor)})?.value === ${JSON.stringify('added at the start\n' + text)}`, 'the saved text, in her other browser')
  })
})
