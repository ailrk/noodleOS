// The store as plain files (what the website serves: site/build.mjs), used as
// someone uses it: opened in noodleOS's Plugin Store, a plugin of it
// installed, and that plugin then there to use.
//
//   just test_plugins
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { after, before, describe, test } from 'node:test'
import { Desk, item } from '../../ui-test/desk.mjs'

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const sleep = ms => new Promise(done => setTimeout(done, ms))

describe('the store, as plain files', () => {
  let site, address, desk, page

  before(async () => {
    execFileSync('node', [join(repo, 'site/build.mjs')])
    // The files, served as a site serves files: each as it is, to whoever asks (GitHub Pages says so too).
    const top = join(repo, '_site/store')
    site = createServer((req, res) => {
      const path = normalize(join(top, decodeURIComponent(new URL(req.url, 'http://x').pathname)))
      const file = path.startsWith(top) && existsSync(path) && statSync(path).isDirectory() ? join(path, 'index.html') : path
      if (!file.startsWith(top) || !existsSync(file)) { res.writeHead(404).end(); return }
      res.writeHead(200, { 'Access-Control-Allow-Origin': '*', 'Content-Type': file.endsWith('.html') ? 'text/html' : file.endsWith('.js') ? 'text/javascript' : 'application/octet-stream' }).end(readFileSync(file))
    })
    await new Promise(done => site.listen(0, '127.0.0.1', done))
    address = `http://127.0.0.1:${site.address().port}/`
    desk = await Desk.open(folder => writeFileSync(join(folder, 'hello.txt'), 'hello'), { config: `plugin_store = ["${address}"]\n` })
    page = desk.page
  })
  after(async () => { await desk?.close(); site?.close() })

  test("it lists every plugin of plugins/js, each file as it's described", async () => {
    const store = await (await fetch(address + 'api/store')).json()
    assert.ok(store.plugins.length >= 40 && store.plugins.some(p => p.id === 'signals') && store.plugins.some(p => p.id === 'images'))
    for (const { id } of store.plugins) {
      const plugin = await (await fetch(address + 'api/plugins/' + id)).json(), entry = plugin.files.find(f => f.role === 'entry')
      const bytes = Buffer.from(await (await fetch(address + entry.url)).arrayBuffer())
      assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.sha256, `${id}'s file isn't the one described`)
      assert.equal(bytes.length, entry.size)
      assert.ok(bytes.length < 1_000_000, `${id} is too long for noodleOS to take`)
    }
  })

  test('it says what noodleos-plugin-store says of the same folder, answer for answer and byte for byte', async () => {
    assert.ok(process.env.NOODLEOS_STORE_BIN, 'NOODLEOS_STORE_BIN: the noodleos-plugin-store program to compare with (just test_plugins sets it)')
    const port = await new Promise(done => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => done(port)) }) })
    const server = spawn(process.env.NOODLEOS_STORE_BIN, ['--dir', join(repo, 'plugins/js'), '--port', String(port), '--name', 'noodleOS plugins', '--about', 'Plugins made for noodleOS, to add to yours.'], { stdio: 'ignore' })
    try {
      const live = `http://127.0.0.1:${port}/`
      for (let tries = 0; tries < 100; tries++) { try { await fetch(live + 'api/store'); break } catch { await sleep(100) } }
      const both = async path => Promise.all([live, address].map(async at => { const res = await fetch(at + path); assert.equal(res.status, 200, at + path); return res }))
      const [theirs, ours] = await Promise.all((await both('api/store')).map(res => res.json()))
      assert.deepEqual(ours, theirs)
      for (const { id } of theirs.plugins) {
        const [full, written] = await Promise.all((await both('api/plugins/' + id)).map(res => res.json()))
        assert.deepEqual(written, full, id)
        for (const file of full.files) { const [a, b] = await Promise.all((await both(file.url)).map(async res => Buffer.from(await res.arrayBuffer()))); assert.ok(a.equals(b), file.url) }
      }
      assert.equal(await (await fetch(live)).text(), await (await fetch(address)).text())
    } finally { server.kill('SIGKILL') }
  })

  test('a plugin installed from it in the Plugin Store is there to use', async () => {
    const has = () => page.evaluate('window.noodleos._jsPlugins.some(p => p.name === "Checksum")')
    assert.equal(await has(), false)
    await page.click('.target-tab[data-target-type="home"]')
    await page.click('.hlink-icon[data-key="tool:Plugin Store/Plugin Store"]')
    await page.shown('.noodleos-window iframe')
    // The store's page is another site's, in a frame: it's asked things as a page of its own.
    let frame
    for (let tries = 0; tries < 50 && !frame; tries++) { frame = (await desk.browser.send('Target.getTargets')).targetInfos.find(t => t.type === 'iframe' && t.url.startsWith(address)); if (!frame) await sleep(200) }
    assert.ok(frame, "the store's page was opened in the frame")
    const { sessionId } = await desk.browser.send('Target.attachToTarget', { targetId: frame.targetId, flatten: true })
    const inFrame = async expression => (await desk.browser.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId)).result.value
    const untilFrame = async (expression, what) => { for (let tries = 0; tries < 60; tries++) { if (await inFrame(expression)) return; await sleep(150) } assert.fail(`waited for ${what}`) }
    await untilFrame('document.querySelectorAll(".card").length >= 40', "the store's plugins")
    await inFrame('location.hash = "#/checksum"')
    await untilFrame('!![...document.querySelectorAll("button.btn")].find(b => b.textContent.trim() === "Install")', 'Install')
    page.sayYes()        // ("Install "Checksum" from …?")
    await inFrame('[...document.querySelectorAll("button.btn")].find(b => b.textContent.trim() === "Install").click()')
    await untilFrame('/Installed/.test(document.querySelector(".said")?.textContent ?? "")', 'the store to hear it was installed')
    // There for whoever opens the page from now on, and in a file's menu.
    await page.goto(desk.server.url + '/')
    await desk.atDesktop(page)
    assert.equal(await has(), true)
    await desk.openStorage(page)
    await page.click(item('hello.txt'), 'right')
    await page.until('[...document.querySelectorAll("#contextmenu .dropdown-item")].some(e => e.textContent.trim() === "Checksum")', 'Checksum in the menu')
  })
})
