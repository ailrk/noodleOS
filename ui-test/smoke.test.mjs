// noodleOS as someone uses it: the real program, in a real browser, through
// the page's own controls. One walk through what a person first does, each
// step held to what they'd rely on:
//
//   - only the setup secret makes the first admin;
//   - a storage shows exactly the files its folder holds;
//   - a file uploaded arrives whole, and one downloaded is the file's bytes;
//   - a share link gives its file to someone who isn't logged in, and nothing else;
//   - logged out, nothing is reachable; only the right password lets back in.
//
// What's checked is what's on disk and what the browser is given, never how
// the page looks: a restyled page passes, a page that loses someone's bytes
// doesn't. (The pieces behind it have their own tests: this is that they're
// put together, and that the page's JavaScript does its part.)
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { Browser } from './browser.mjs'
import { settled } from './desk.mjs'
import { start } from './noodleos.mjs'

const secret = 'the-setup-secret'
const password = 'a-long-password-of-anns'

describe('noodleOS, as someone uses it', () => {
  let server, browser, page
  let downloadOfTop   // where the page says top.txt is downloaded from

  // The folder as it is before anyone comes: docs/ (a.txt) and top.txt.
  before(async () => {
    server = await start({ secret })
    mkdirSync(join(server.folder, 'docs'))
    writeFileSync(join(server.folder, 'docs', 'a.txt'), 'in docs')
    writeFileSync(join(server.folder, 'top.txt'), 'at the top')
    browser = await Browser.start()
    page = await browser.page()
    page.settled = settled
  })

  after(async () => {
    await browser?.close()
    await server?.stop()
  })

  // The names the storage's view shows, in the page.
  const shownFiles = () => page.evaluate('[...document.querySelectorAll("#table .table-item")].map(e => e.dataset.name).sort()')
  const item = name => `#table .table-item[data-name=${JSON.stringify(name)}]`
  const bytesOf = got => Buffer.from(got.base64, 'base64')

  test('only the setup secret makes the first admin', async () => {
    await page.goto(server.url + '/')
    // Nobody is anyone yet: whatever is asked for, it's the setup page.
    await page.shown('input[name=secret]')
    await page.type('input[name=secret]', 'not-the-secret')
    await page.type('input[name=name]', 'mallory')
    await page.type('input[name=password]', password)
    await page.click('button.login-submit')
    await page.until('document.querySelector("#login-error")?.innerText.trim().length > 0', 'the wrong secret to be refused')
    assert.notEqual((await page.get('/')).status, 200, 'a wrong secret let someone in')

    await page.goto(server.url + '/')
    await page.type('input[name=secret]', secret)
    await page.type('input[name=name]', 'ann')
    await page.type('input[name=password]', password)
    await page.click('button.login-submit')
    await page.until('location.pathname === "/" && document.readyState === "complete" && !!document.querySelector("#side-bar")', 'the desktop, after setup')
    // The secret has done its work: the setup page is gone for good.
    const elsewhere = await browser.someoneElse()
    elsewhere.settled = settled
    await elsewhere.goto(server.url + '/')
    await elsewhere.shown('input[name=username]')
    assert.equal(await elsewhere.evaluate('!!document.querySelector("input[name=secret]")'), false, 'the setup page is still offered')
  })

  test('a storage shows exactly the files its folder holds', async () => {
    await page.click('.target-tab[data-target-type="fs"]')
    await page.shown(item('top.txt'))
    assert.deepEqual(await shownFiles(), readdirSync(server.folder).sort())
  })

  test('a file uploaded arrives whole, and is shown', async () => {
    const sent = randomBytes(300 * 1024 + 17)
    const from = join(server.folder, '..', `noodleos-ui-upload-${process.pid}.bin`)
    writeFileSync(from, sent)
    try {
      await page.choose('#file-input', [from])
      await page.shown(item(`noodleos-ui-upload-${process.pid}.bin`))
    } finally { rmSync(from, { force: true }) }
    assert.ok(readFileSync(join(server.folder, `noodleos-ui-upload-${process.pid}.bin`)).equals(sent), "what's on disk isn't what was sent")
    assert.deepEqual(await shownFiles(), readdirSync(server.folder).sort())
  })

  test("what a file's Download gives is the file's bytes", async () => {
    await page.click(item('top.txt'), 'right')
    downloadOfTop = await page.until('document.querySelector("a[href^=\'/download?\']")?.getAttribute("href")', "the file's menu, with Download in it")
    const got = await page.get(downloadOfTop)
    assert.equal(got.status, 200)
    assert.equal(bytesOf(got).toString(), 'at the top')
  })

  test("a share link gives its file to someone who isn't logged in, and nothing else", async () => {
    // (The file's menu is still open, from the test before.)
    await page.click('#contextmenu .dropdown-item:has(.bxs-share-alt)')
    await page.click('#share-form button[type=submit]')
    const link = await page.until('document.querySelector("#share-url-input")?.value', 'the link that was made')
    // Someone with the link and nothing else: another browser, with no cookie of this one's.
    const visitor = await browser.someoneElse()
    visitor.settled = settled
    await visitor.goto(link)
    const offered = await visitor.until('document.querySelector("a.shared-download-btn")?.getAttribute("href")', "the shared file, with its download")
    const got = await visitor.get(offered)
    assert.equal(got.status, 200)
    assert.equal(bytesOf(got).toString(), 'at the top')
    // The link is to that file: it gives no other, and the visitor is no one anywhere else.
    const other = await visitor.get(offered.replace('file=top.txt', 'file=docs%2Fa.txt'))
    assert.ok(other.status !== 200 || bytesOf(other).toString() !== 'in docs', 'the link gave a file it was not made for')
    for (const path of [downloadOfTop, '/', '/download?file=docs%2Fa.txt'])
      assert.notEqual((await visitor.get(path)).status, 200, `someone not logged in was given ${path}`)
  })

  test('logged out, nothing is reachable; only the right password lets back in', async () => {
    await page.evaluate('document.querySelector("#share-created-modal")?.remove()')
    page.sayYes()   // ("Log out?")
    await page.click('.noodleos-taskbar-logout')
    await page.shown('input[name=username]')
    for (const path of ['/', downloadOfTop])
      assert.notEqual((await page.get(path)).status, 200, `after logging out, ${path} was still given`)

    await page.type('input[name=username]', 'ann')
    await page.type('input[name=password]', 'not-her-password')
    await page.click('button.login-submit')
    await page.until('document.querySelector("#login-error")?.innerText.trim().length > 0', 'the wrong password to be refused')
    assert.notEqual((await page.get('/')).status, 200, 'a wrong password let someone in')

    await page.goto(server.url + '/login')
    await page.type('input[name=username]', 'ann')
    await page.type('input[name=password]', password)
    await page.click('button.login-submit')
    await page.until('location.pathname === "/" && document.readyState === "complete" && !!document.querySelector("#side-bar")', 'the desktop, after logging in')
    assert.equal((await page.get(downloadOfTop)).status, 200)
  })
})
