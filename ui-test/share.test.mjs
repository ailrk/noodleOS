// Share links, as they're made and used in the page: who a link lets in,
// with what, how often, and until when. Each visitor is a browser of its own,
// logged in nowhere.
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { Desk, bytesOf, entry, item } from './desk.mjs'

describe('share links, made and used in the page', () => {
  let desk, page

  // report.txt, and private/ (secret.txt) beside it.
  before(async () => {
    desk = await Desk.open(folder => {
      writeFileSync(join(folder, 'report.txt'), 'the report')
      mkdirSync(join(folder, 'private'))
      writeFileSync(join(folder, 'private', 'secret.txt'), 'the secret')
    })
    page = desk.page
    page.sayYes()   // ("Revoke this link?")
  })

  after(() => desk?.close())

  // Make a link to report.txt in the share dialog, set as `choose` sets it; the link.
  const share = async (choose = async () => {}) => {
    await page.evaluate('document.querySelector("#share-created-modal")?.remove()')
    await desk.choose('report.txt', 'bxs-share-alt')
    await page.shown('#share-form')
    await choose()
    await page.click('#share-form button[type=submit]')
    return page.until('document.querySelector("#share-url-input")?.value.includes("/s/") && document.querySelector("#share-url-input").value', 'the link that was made')
  }

  // What the link's page offers a visitor to download, once it shows the file.
  const offered = visitor => visitor.until('document.querySelector("a.shared-download-btn")?.getAttribute("href")', "the shared file, with its download")

  // A visitor is given the report by the link's page.
  const getsTheReport = async visitor => {
    const got = await visitor.get(await offered(visitor))
    assert.equal(got.status, 200)
    assert.equal(bytesOf(got).toString(), 'the report')
  }

  test('behind a passcode, a link asks for it: a wrong one gives nothing, the right one the file', async () => {
    const link = await share(() => page.type('#share-form input[name=passcode]', 'open sesame'))
    const visitor = await desk.visitor()
    await visitor.goto(link)
    await visitor.shown('input[name=passcode]')
    const hash = link.split('/s/')[1]
    assert.notEqual((await visitor.get(`/s/${hash}/file?file=report.txt`)).status, 200, 'the file was given before the passcode')

    await visitor.type('input[name=passcode]', 'open says me')
    await visitor.click('.shared-auth-submit')
    await visitor.shown('.shared-auth-error')
    assert.notEqual((await visitor.get(`/s/${hash}/file?file=report.txt`)).status, 200, 'a wrong passcode gave the file')

    await visitor.type('input[name=passcode]', 'open sesame')
    await visitor.click('.shared-auth-submit')
    await getsTheReport(visitor)
    // What the passcode opened is that visitor's: someone else with the link is asked too.
    const another = await desk.visitor()
    await another.goto(link)
    await another.shown('input[name=passcode]')
  })

  test('a link for one use gives the file to whoever opens it first, and to nobody after', async () => {
    const link = await share(() => page.click('#share-form input[name=linkType][value=singleuse]'))
    const first = await desk.visitor()
    await first.goto(link)
    await getsTheReport(first)

    const second = await desk.visitor()
    await second.goto(link)
    const hash = link.split('/s/')[1]
    assert.notEqual((await second.get(`/s/${hash}/file?file=report.txt`)).status, 200, 'a link for one use was used twice')
    assert.equal(await second.evaluate('!!document.querySelector("a.shared-download-btn")'), false, 'the second visitor was offered the file')
  })

  test("a link gives what it was made for, and never what's beside it", async () => {
    const link = await share()
    const visitor = await desk.visitor()
    await visitor.goto(link)
    await getsTheReport(visitor)
    const hash = link.split('/s/')[1]
    for (const path of ['private%2Fsecret.txt', '..%2Freport.txt', 'private'])
      for (const what of ['file', 'preview']) {
        const got = await visitor.get(`/s/${hash}/${what}?file=${path}`)
        assert.ok(got.status !== 200 || !bytesOf(got).toString().includes('the secret'), `the link gave ${path}`)
      }
  })

  test('a link that is revoked gives nothing from then on', async () => {
    const link = await share()
    const visitor = await desk.visitor()
    await visitor.goto(link)
    const download = await offered(visitor)
    assert.equal((await visitor.get(download)).status, 200)

    await page.evaluate('document.querySelector("#share-created-modal")?.remove()')
    await page.click('#control-panel button[hx-get="/share/links"]')
    const hash = link.split('/s/')[1]
    await page.click(`#share-links-modal button[hx-delete*=${JSON.stringify(hash)}]`)
    await page.until(`!document.querySelector('#share-links-modal button[hx-delete*=${JSON.stringify(hash)}]')`, 'the link to be off the list')
    assert.notEqual((await visitor.get(download)).status, 200, 'a revoked link still gave the file')
    await visitor.goto(link)
    assert.equal(await visitor.evaluate('!!document.querySelector("a.shared-download-btn")'), false, 'a revoked link still offers the file')
  })
})
