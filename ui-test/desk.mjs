// What the UI tests share: a noodleOS and a browser for one test file, an
// admin already made and at their desktop, and the handful of things every
// test does there (open the storage, find a file's item, ask for its menu).
//
// Each test file has its own noodleOS on its own empty folder: nothing one
// file does is there for another.
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { Browser } from './browser.mjs'
import { start } from './noodleos.mjs'

export const secret = 'the-setup-secret'
export const admin = { name: 'ann', password: 'a-long-password-of-anns' }

// A file's item in the storage's view.
export const item = name => `#table .table-item[data-name=${JSON.stringify(name)}]`

// One of a menu's entries, by its icon (the words change with the language; the icons don't).
export const entry = icon => `#contextmenu .dropdown-item:has(.${icon})`

export const bytesOf = got => Buffer.from(got.base64, 'base64')

// noodleOS's pages are drawn by htmx, which marks what it's fetching, swapping in
// and has just added until it's done with it (and has wired up what it drew).
export const settled = '!document.querySelector(".htmx-request, .htmx-swapping, .htmx-settling, .htmx-added")'

export class Desk {
  server; browser; page

  // noodleOS on a folder `prepare` has filled (with `plugins`, files of plugins that don't come with it,
  // and `config`, what a config file would say),
  // a browser, and the admin made and looking at the storage.
  static async open(prepare = () => {}, { plugins = [], config = '' } = {}) {
    const desk = new Desk()
    desk.server = await start({ secret, plugins, config })
    try {
      await prepare(desk.server.folder)
      desk.browser = await Browser.start()
      desk.page = await desk.browser.page()
      desk.page.settled = settled
      await desk.page.goto(desk.server.url + '/')
      await desk.page.type('input[name=secret]', secret)
      await desk.page.type('input[name=name]', admin.name)
      await desk.page.type('input[name=password]', admin.password)
      await desk.page.click('button.login-submit')
      await desk.atDesktop(desk.page)
      await desk.openStorage(desk.page)
      return desk
    } catch (error) {
      await desk.close()
      throw error
    }
  }

  async close() {
    // (The server is stopped whatever the browser does: left running, it keeps the tests from ending.)
    try { await this.browser?.close() } finally { await this.server?.stop() }
  }

  // A browser of someone who isn't logged in: a visitor with a link, someone about to log in.
  async visitor() {
    const page = await this.browser.someoneElse()
    page.settled = settled
    return page
  }

  // Someone else's browser, logged in as this person (made beforehand).
  async loggedIn(name, password) {
    const page = await this.visitor()
    await page.goto(this.server.url + '/login')
    await page.type('input[name=username]', name)
    await page.type('input[name=password]', password)
    await page.click('button.login-submit')
    await this.atDesktop(page)
    return page
  }

  // The desktop, loaded: its scripts have run, so what's clicked is heard.
  atDesktop(page) {
    return page.until('location.pathname === "/" && document.readyState === "complete" && !!document.querySelector("#side-bar")', 'the desktop')
  }

  // Show the folder storage (the test's folder), at its top.
  async openStorage(page) {
    await page.click('.target-tab[data-target-type="fs"]')
    await page.until('document.querySelector(".target-tab.current-target")?.dataset.targetType === "fs" && !!document.querySelector("#table")', "the storage's files")
  }

  // The names the view shows, in order of name.
  shown(page = this.page) {
    return page.evaluate('[...document.querySelectorAll("#table .table-item")].map(e => e.dataset.name).sort()')
  }

  // Wait for the view to show exactly these names (in any order).
  showing(names, page = this.page) {
    const wanted = JSON.stringify([...names].sort())
    return page.until(`JSON.stringify([...document.querySelectorAll("#table .table-item")].map(e => e.dataset.name).sort()) === ${JSON.stringify(wanted)}`, `the view to show ${wanted}`)
  }

  // What's in a folder of the storage, on disk (names, sorted).
  onDisk(...path) {
    return readdirSync(join(this.server.folder, ...path)).sort()
  }

  // Ask for a file's menu, and pick the entry with this icon.
  async choose(name, icon, page = this.page) {
    await page.click(item(name), 'right')
    await page.click(entry(icon))
  }
}
