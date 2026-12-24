// A browser to drive, for the UI tests: headless Chromium, spoken to over the
// Chrome DevTools Protocol (a WebSocket, which Node has). Nothing else: no
// test framework, no packages. What a test needs of a page is here, each a
// few lines: go somewhere, wait for something, click, type, give a file,
// read what's shown.
//
// A `Browser` is one Chromium; a `Page` is one tab in it. `browser.someoneElse()`
// is a tab that shares nothing with the others (cookies, storage): another
// person's browser, as far as the server can tell.
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const sleep = ms => new Promise(done => setTimeout(done, ms))

// How long Chromium has to answer what it's asked.
const ANSWER_MS = 60000

// Where Chromium is: NOODLEOS_CHROMIUM, else the usual names on the PATH.
const programs = [process.env.NOODLEOS_CHROMIUM, 'chromium', 'chromium-browser', 'google-chrome'].filter(Boolean)

export class Browser {
  #child; #socket; #profile; #waiting = new Map(); #listeners = []; #last = 0; #gone = null

  // Start Chromium, and connect to it.
  static async start() {
    const browser = new Browser()
    browser.#profile = mkdtempSync(join(tmpdir(), 'noodleos-ui-'))
    let lastError
    for (const program of programs) {
      try {
        browser.#socket = await browser.#launch(program)
        return browser
      } catch (error) { lastError = error }
    }
    rmSync(browser.#profile, { recursive: true, force: true })
    throw new Error(`no Chromium to run (tried ${programs.join(', ')}; set NOODLEOS_CHROMIUM): ${lastError?.message}`)
  }

  // Run it, wait for it to say where it listens, and connect there.
  #launch(program) {
    return new Promise((resolve, reject) => {
      // (--no-sandbox: the only pages opened are noodleOS's own, and CI machines don't allow Chromium's sandbox.)
      const child = spawn(program, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${this.#profile}`,
        // (--disable-dev-shm-usage: CI machines give /dev/shm little room, and a page that runs out of it stalls.)
        '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage', '--window-size=1280,900',
        // (A made-up camera, microphone and screen, given without asking: for what records.)
        '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--auto-select-desktop-capture-source=Entire screen', 'about:blank'],
        // (A group of its own, so that closing takes the processes it starts with it.)
        { stdio: ['ignore', 'ignore', 'pipe'], detached: true })
      let said = ''
      const giveUp = setTimeout(() => { child.kill(); reject(new Error(`${program} didn't say where it listens: ${said.slice(-300)}`)) }, 30000)
      child.once('error', error => { clearTimeout(giveUp); reject(error) })
      child.stderr.on('data', chunk => {
        said += chunk
        const at = /DevTools listening on (ws:\/\/\S+)/.exec(said)
        if (!at || this.#child) return
        clearTimeout(giveUp)
        this.#child = child
        const socket = new WebSocket(at[1])
        socket.addEventListener('open', () => resolve(socket), { once: true })
        socket.addEventListener('error', () => reject(new Error(`couldn't connect to ${program}`)), { once: true })
        socket.addEventListener('message', event => this.#heard(JSON.parse(event.data)))
        // Gone (it crashed, or was closed): whoever is waiting for an answer is told, and nothing more is asked.
        const gone = why => () => {
          this.#gone ??= why
          for (const [id, waiting] of this.#waiting) { this.#waiting.delete(id); waiting.reject(new Error(`${waiting.method}: ${why}`)) }
        }
        socket.addEventListener('close', gone('the connection to Chromium closed'))
        child.once('exit', code => gone(`Chromium ended (${code}): ${said.slice(-300)}`)())
      })
    })
  }

  #heard(message) {
    if (message.id !== undefined) {
      const waiting = this.#waiting.get(message.id)
      this.#waiting.delete(message.id)
      if (message.error) waiting?.reject(new Error(`${waiting.method}: ${message.error.message}`))
      else waiting?.resolve(message.result)
    } else {
      for (const listener of this.#listeners) listener(message)
    }
  }

  // Ask Chromium something (of a tab, by its session; or of the browser).
  send(method, params = {}, sessionId) {
    const id = ++this.#last
    return new Promise((resolve, reject) => {
      // Not for ever: a browser that has stalled, or gone, would otherwise hold a test (and a CI machine) up without end.
      const late = setTimeout(() => { this.#waiting.delete(id); reject(new Error(`${method}: Chromium didn't answer in ${ANSWER_MS / 1000} s`)) }, ANSWER_MS)
      const done = settle => value => { clearTimeout(late); settle(value) }
      this.#waiting.set(id, { resolve: done(resolve), reject: done(reject), method })
      if (this.#gone) { this.#waiting.delete(id); done(reject)(new Error(`${method}: ${this.#gone}`)); return }
      this.#socket.send(JSON.stringify({ id, method, params, sessionId }))
    })
  }

  // What Chromium says unasked: `listener` hears each; call what's returned to stop.
  listen(listener) {
    this.#listeners.push(listener)
    return () => { this.#listeners = this.#listeners.filter(l => l !== listener) }
  }

  // A new tab. `context`: whose browser it's in (none: the one everyone shares).
  async page(context) {
    const { targetId } = await this.send('Target.createTarget', { url: 'about:blank', browserContextId: context })
    const { sessionId } = await this.send('Target.attachToTarget', { targetId, flatten: true })
    const page = new Page(this, sessionId)
    await page.send('Page.enable')
    await page.send('Runtime.enable')
    return page
  }

  // A tab in a browser of its own: no cookie or storage of the others'.
  async someoneElse() {
    const { browserContextId } = await this.send('Target.createBrowserContext')
    return this.page(browserContextId)
  }

  async close() {
    try { await this.send('Browser.close') } catch { /* it may be gone already */ }
    // It and every process it started, and not before they're gone: one left behind goes on writing to the profile.
    const child = this.#child
    if (child) {
      const gone = child.exitCode !== null || child.signalCode !== null ? Promise.resolve() : new Promise(done => child.once('exit', done))
      try { process.kill(-child.pid, 'SIGKILL') } catch { child.kill('SIGKILL') }
      await Promise.race([gone, sleep(5000)])
    }
    // (A profile that won't go is left in the temporary folder: that's no reason for a test to fail.)
    try { rmSync(this.#profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }) } catch { /* left there */ }
  }
}

export class Page {
  #browser; #session

  // When the page is done with what it was last asked (a JavaScript expression,
  // true then): nothing is clicked or given a file before. A page that wires up
  // what it has just drawn a moment after drawing it doesn't hear a click that
  // comes in between, which nobody at a mouse is quick enough to make. Whoever
  // knows the page says how to tell (ui-test/desk.mjs).
  settled = 'true'

  constructor(browser, session) { this.#browser = browser; this.#session = session }

  send(method, params) { return this.#browser.send(method, params, this.#session) }

  // Run JavaScript in the page; what it comes to (a promise is waited for).
  async evaluate(expression) {
    const { result, exceptionDetails } = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (exceptionDetails) throw new Error(`in the page: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`)
    return result.value
  }

  // Go to an address, and wait for the page to have loaded.
  async goto(url) {
    const loaded = this.#event('Page.loadEventFired')
    const { errorText } = await this.send('Page.navigate', { url })
    if (errorText) throw new Error(`${url}: ${errorText}`)
    await loaded
  }

  // Wait until the page says so (a JavaScript expression that comes to something true); what it came to.
  async until(expression, what = expression, patience = 10000) {
    const end = Date.now() + patience
    for (;;) {
      // (A page that's between two documents can't be asked: it's asked again.)
      const value = await this.evaluate(expression).catch(() => undefined)
      if (value) return value
      if (Date.now() > end) throw new Error(`waited ${patience / 1000} s for: ${what}\nthe page (${await this.address()}) shows:\n${(await this.text()).slice(0, 600)}`)
      await sleep(50)
    }
  }

  // Wait for something to be there and shown (a CSS selector).
  shown(selector, patience) {
    return this.until(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); return !!e && e.getClientRects().length > 0 })()`, `${selector} to be shown`, patience)
  }

  // Click what a selector finds, as a mouse would: in its middle, once nothing
  // is in the way there (a notice that's passing over it, a menu closing).
  // `button`: 'right' asks for its menu. `times`: 2 is a double click.
  // (`held`: the keys held down meanwhile, as CDP counts them: 2 is Ctrl, 8 is Shift.)
  async click(selector, button = 'left', times = 1, held = 0) {
    const { x, y } = await this.until(`(() => {
      const e = document.querySelector(${JSON.stringify(selector)})
      if (!e || e.getClientRects().length === 0 || !(${this.settled})) return null
      e.scrollIntoView({ block: 'center' })
      const r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2
      const under = document.elementFromPoint(x, y)
      return under && (under === e || e.contains(under)) ? { x, y } : null
    })()`, `${selector} to be there to click, with nothing over it and the page settled`)
    for (let count = 1; count <= times; count++)
      for (const type of ['mousePressed', 'mouseReleased'])
        await this.send('Input.dispatchMouseEvent', { type, x, y, button, clickCount: count, modifiers: held })
  }

  // Type into a field, as a keyboard would.
  async type(selector, text) {
    await this.click(selector)
    await this.send('Input.insertText', { text })
  }

  // Give a file field these files (paths on this machine), as choosing them would.
  async choose(selector, files) {
    await this.until(`!!document.querySelector(${JSON.stringify(selector)}) && (${this.settled})`, `${selector} to be there to give files to, and the page settled`)
    const { result } = await this.send('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(selector)})` })
    if (!result.objectId) throw new Error(`no ${selector} to give files to`)
    await this.send('DOM.setFileInputFiles', { files, objectId: result.objectId })
  }

  // From now on, say yes to whatever the page asks before it goes on ("Log out?"): as someone who means it would.
  sayYes() {
    this.#browser.listen(message => {
      if (message.method === 'Page.javascriptDialogOpening' && message.sessionId === this.#session)
        this.send('Page.handleJavaScriptDialog', { accept: true }).catch(() => { /* answered already */ })
    })
  }

  // How big the page is, as a screen: its size, how many pixels to a point, and whether it's a phone's.
  size(width, height, scale = 1, phone = false) {
    return this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: phone })
  }

  // A picture of the page as it is now, as PNG bytes.
  async picture() {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' })
    return Buffer.from(data, 'base64')
  }

  // The page's text, as someone reading it would have it.
  text() { return this.evaluate('document.body ? document.body.innerText : ""') }

  address() { return this.evaluate('location.href') }

  // What `fetch` gets from the page's own site, with the page's cookies: the status, and the bytes as base64.
  get(path) {
    return this.evaluate(`fetch(${JSON.stringify(path)}, { redirect: 'manual' }).then(async r => ({ status: r.status, type: r.type,
      base64: btoa(String.fromCharCode(...new Uint8Array(await r.arrayBuffer()))) }))`)
  }

  // The next time Chromium says this, of this tab.
  #event(method) {
    return new Promise(resolve => {
      const stop = this.#browser.listen(message => {
        if (message.method === method && message.sessionId === this.#session) { stop(); resolve(message.params) }
      })
    })
  }
}
