// Who an admin lets in, and to what, as it's set in the Users tool and met
// by the person it's set for: in their own browser they see, and are given,
// what they were granted and nothing else; and what's taken away is gone.
import assert from 'node:assert/strict'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { Desk, bytesOf, item } from './desk.mjs'

describe('users and what they may do, set in the Users tool', () => {
  let desk, page, bo
  const password = 'a-password-of-bos'
  const card = '.users-card[data-search="bo"]'
  const save = card + ' .users-card-foot button.btn-accent'

  // docs/ (a.txt), private/ (secret.txt) and top.txt.
  before(async () => {
    desk = await Desk.open(folder => {
      for (const dir of ['docs', 'private']) mkdirSync(join(folder, dir))
      writeFileSync(join(folder, 'docs', 'a.txt'), 'in docs')
      writeFileSync(join(folder, 'private', 'secret.txt'), 'the secret')
      writeFileSync(join(folder, 'top.txt'), 'at the top')
    })
    page = desk.page
    page.sayYes()   // ("Remove bo?")
    // The Users tool, from Home.
    await page.click('.target-tab[data-target-type="home"]')
    await page.click('.hlink-icon[data-key="tool:Users/Users"]', 'left', 2)
    await page.shown('.users-new')
  })

  after(() => desk?.close())

  test('someone just added can log in, and is given nothing', async () => {
    await page.type('.users-new input[aria-label="Name"]', 'bo')
    await page.type('.users-new input[type=password]', password)
    await page.click('.users-new button.btn-accent')
    await page.shown(card)

    bo = await desk.loggedIn('bo', password)
    assert.equal(await bo.evaluate('document.querySelectorAll(".target-tab[data-target-type=fs]").length'), 0, 'a storage is shown to someone with no access')
    for (const file of ['top.txt', 'docs%2Fa.txt'])
      assert.notEqual((await bo.get(`/download?file=${file}`)).status, 200, `${file} was given to someone with no access`)
  })

  test('given a folder to read, they see that folder and read its files: nothing beside it, and they change nothing', async () => {
    await page.click(card + ' .users-card-foot button.btn-secondary')
    await page.type(card + ' .users-grant-path', 'docs')
    await page.click(save)
    await page.until(`document.querySelector(${JSON.stringify(save)})?.disabled === true`, 'the access to be saved')

    await bo.goto(desk.server.url + '/')
    await desk.atDesktop(bo)
    await desk.openStorage(bo)
    // The way down to what's theirs, and nothing else at the top.
    await desk.showing(['docs'], bo)
    await bo.click(item('docs'))
    await desk.showing(['a.txt'], bo)
    const target = await bo.evaluate('document.querySelector(".target-tab.current-target").dataset.targetId')
    const read = await bo.get(`/download?file=docs%2Fa.txt&target=${target}`)
    assert.equal(read.status, 200)
    assert.equal(bytesOf(read).toString(), 'in docs')
    for (const file of ['top.txt', 'private%2Fsecret.txt', 'docs%2F..%2Ftop.txt']) {
      const got = await bo.get(`/download?file=${file}&target=${target}`)
      assert.ok(got.status !== 200 || !/at the top|the secret/.test(bytesOf(got).toString()), `${file} was given to someone who may only read docs`)
    }
    // Reading isn't writing: nothing they do in the page changes the folder.
    // (An upload tried all the same, through the page's own file picker, is answered with a refusal.)
    const from = join(desk.server.folder, '..', `noodleos-ui-reader-${process.pid}.txt`)
    writeFileSync(from, 'not allowed in')
    try {
      await bo.evaluate('window.answered = new Promise(done => document.body.addEventListener("htmx:afterRequest", e => done(e.detail.xhr.status), { once: true })), 0')
      await bo.choose('#file-input', [from])
      const status = await bo.evaluate('window.answered')
      assert.ok(status >= 400, `an upload by someone who may only read was answered ${status}`)
    } finally { rmSync(from, { force: true }) }
    assert.deepEqual(desk.onDisk('docs'), ['a.txt'])
  })

  test('removed, they are let in nowhere, at once', async () => {
    const target = await bo.evaluate('document.querySelector(".target-tab.current-target").dataset.targetId')
    await page.click(card + ' .users-card-foot button.btn-urgent')
    await page.until(`!document.querySelector(${JSON.stringify(card)})`, 'bo to be gone from the list')
    assert.notEqual((await bo.get(`/download?file=docs%2Fa.txt&target=${target}`)).status, 200, 'someone removed was still given a file')
    const again = await desk.visitor()
    await again.goto(desk.server.url + '/login')
    await again.type('input[name=username]', 'bo')
    await again.type('input[name=password]', password)
    await again.click('button.login-submit')
    await again.until('document.querySelector("#login-error")?.innerText.trim().length > 0', 'the login of someone removed to be refused')
  })
})
