// The site's pictures: noodleOS itself, started on a folder of sample files and
// driven in a headless browser (ui-test/browser.mjs), a picture taken at each
// thing worth showing. Run again after the page's look changes:
//
//   just site_shots          (needs Chromium, and ImageMagick for the sample photos: site/demo.sh)
//
// Each picture is a function below; `only` on the command line takes just those.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Browser } from '../ui-test/browser.mjs'
import { settled, item, entry } from '../ui-test/desk.mjs'

const out = new URL('./assets/shots/', import.meta.url).pathname
const demo = process.env.NOODLEOS_DEMO
const only = process.argv.slice(2)
const sleep = ms => new Promise(done => setTimeout(done, ms))
const secret = 'demo-secret'

const freePort = () => new Promise(resolve => {
  const probe = createServer()
  probe.listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)) })
})

// The storage plugins that are there to show (NOODLEOS_PLUGINS: the folder their
// programs are in), and a NAS to show one of them with: a folder served over NFS
// by unfsd, if that's on the PATH.
const plugins = process.env.NOODLEOS_PLUGINS
const kinds = plugins ? ['s3', 'gcs', 'gdrive', 'dropbox', 'onenote', 'webdav', 'sftp', 'smb', 'nfs'].filter(kind => existsSync(join(plugins, 'noodleos-' + kind))) : []
const work = mkdtempSync(join(tmpdir(), 'noodleos-shots-'))
let nas, config = kinds.map(kind => `[[backend_plugin]]\ntype = "${kind}"\ncommand = ["${join(plugins, 'noodleos-' + kind)}"]\n`).join('\n')
if (kinds.includes('nfs') && spawnSync('sh', ['-c', 'command -v unfsd']).status === 0) {
  const [nfsPort, mountPort] = [await freePort(), await freePort()]
  writeFileSync(join(work, 'exports'), `${join(demo, 'remote/nas')} (rw,insecure,no_root_squash)\n`)
  nas = spawn('unfsd', ['-d', '-u', '-t', '-p', '-s', '-l', '127.0.0.1', '-n', nfsPort, '-m', mountPort, '-e', join(work, 'exports')], { stdio: 'ignore' })
  config += `\n[[target]]\ntype = "nfs"\nhost = "127.0.0.1"\nexport = "${join(demo, 'remote/nas')}"\nport = ${nfsPort}\nmount_port = ${mountPort}\n`
  await sleep(1000)
}
writeFileSync(join(work, 'config.toml'), config)

// Plugins that don't come with noodleOS, to show what Home can hold (NOODLEOS_EXTRAS: the folder they're in).
const extras = [...['signals.js', 'chess.js', 'flappy.js'].map(file => join(process.env.NOODLEOS_EXTRAS ?? '', file)),
  // (Photo Filter, of the film, is in the Images plugin.)
  new URL('../store/plugins/images/images.js', import.meta.url).pathname].filter(existsSync)

const port = await freePort()
const url = `http://127.0.0.1:${port}`
const server = spawn(process.env.NOODLEOS_BIN ?? 'noodleos',
  ['--port', String(port), '--state', ':memory:', ...extras.flatMap(file => ['--plugin-js', file]), '--fs', join(demo, 'Photos'), '--fs', join(demo, 'Videos'), '--fs', join(demo, 'Documents'), '--config', join(work, 'config.toml')],
  { cwd: process.env.NOODLEOS_CWD, env: { ...process.env, NOODLEOS_SETUP_SECRET: secret }, stdio: 'ignore' })
for (let tries = 0; tries < 200; tries++) { try { await fetch(url + '/login'); break } catch { await sleep(100) } }

const browser = await Browser.start()
mkdirSync(out, { recursive: true })

// A page of this size (a laptop's, drawn at twice the pixels).
async function page(width = 1280, height = 800, phone = false) {
  const p = await browser.someoneElse()
  p.settled = settled
  await p.size(width, height, 2, phone)
  return p
}

async function shot(p, name) {
  await sleep(700)   // (animations run out, pictures load)
  // (WebP: a tenth of a PNG's size where there are photos in the picture.)
  const { data } = await p.send('Page.captureScreenshot', { format: 'webp', quality: 88 })
  writeFileSync(join(out, name + '.webp'), Buffer.from(data, 'base64'))
  console.log('took', name)
}

const atDesktop = p => p.until('location.pathname === "/" && document.readyState === "complete" && !!document.querySelector("#side-bar")', 'the desktop')

async function login(p) {
  await p.goto(url + '/login')
  if (await p.evaluate('!!document.querySelector("input[name=secret]")')) {
    await p.type('input[name=secret]', secret)
    await p.type('input[name=name]', 'ann')
  } else {
    await p.type('input[name=username]', 'ann')
  }
  await p.type('input[name=password]', 'a-long-password')
  await p.click('button.login-submit')
  await atDesktop(p)
  await sleep(800)
}

const storage = name => `.target-tab[data-target-name=${JSON.stringify(name)}]`
const home = '.target-tab[data-target-type="home"]'
const icon = key => `.hlink-icon[data-key=${JSON.stringify(key)}]`
const taskbar = bx => `.noodleos-taskbar-panel-btn:has(.${bx})`

async function open(p, store, ...path) {
  await p.click(storage(store))
  await p.until(`document.querySelector(".target-tab.current-target")?.dataset.targetName === ${JSON.stringify(store)} && !!document.querySelector("#table")`, store)
  // (A storage is where it was left: back to its top.)
  await p.click('#path-breadcrumb li[data-path="."]')
  await sleep(500)
  // (One click opens a folder, or a file in its window.)
  for (const name of path) { await p.click(item(name)); await sleep(800) }
}

// Every window shut, so the next picture starts from a clear desktop.
async function clear(p) {
  for (let left = 20; left > 0 && await p.evaluate('!!document.querySelector(".noodleos-window")'); left--) {
    await p.evaluate('document.querySelector(".noodleos-window .noodleos-window-btn.closes-held").click()')
    await sleep(250)
  }
  await p.evaluate('document.querySelectorAll(".modal, #contextmenu").forEach(e => e.remove())')
  await p.evaluate('document.querySelector("#control-panel button:has(.bxs-x-square, .bx-x-square, .bxs-message-square-x)")?.click()')
}

// A film of the page while `act` goes on, as an MP4 (needs ffmpeg). The pointer
// is drawn into the page, since a headless browser has none to film: `act` is
// given a hand that moves it (`over`), clicks (`click`) and drags (`drag`).
async function film(p, name, act) {
  await p.evaluate(`(() => {
    const dot = Object.assign(document.createElement("div"), { id: "shot-pointer" })
    dot.style.cssText = "position:fixed;z-index:99999;left:640px;top:400px;width:26px;height:26px;margin:-3px 0 0 -4px;pointer-events:none;transition:left .5s ease,top .5s ease,transform .1s;" +
      "background:url('data:image/svg+xml;utf8,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 22 22%22><path d=%22M3 2l14 7-6 2-2 6z%22 fill=%22white%22 stroke=%22black%22 stroke-width=%221.5%22 stroke-linejoin=%22round%22/></svg>')"
    document.body.append(dot)
  })()`)
  const middle = selector => p.until(`(() => {
    const e = document.querySelector(${JSON.stringify(selector)})
    if (!e || e.getClientRects().length === 0) return null
    e.scrollIntoView({ block: "nearest" })
    const r = e.getBoundingClientRect()
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
  })()`, selector + ' to point at')
  const move = async ({ x, y }, pause = 600) => {
    await p.evaluate(`Object.assign(document.querySelector("#shot-pointer").style, { left: "${x}px", top: "${y}px" })`)
    await sleep(pause)
  }
  // The camera and the hand take turns: a click sent while a frame is being taken lands somewhere else.
  let turn = Promise.resolve()
  const alone = act => { const done = turn.then(act); turn = done.catch(() => {}); return done }
  const press = on => p.evaluate(`document.querySelector("#shot-pointer").style.transform = "${on ? 'scale(.8)' : ''}"`)
  const hand = {
    over: async (selector, pause) => move(await middle(selector), pause),
    async click(selector, times = 1, button = 'left') {
      await hand.over(selector)
      await press(true)
      await alone(() => p.click(selector, button, times))
      await sleep(120)
      await press(false)
    },
    // Press on one thing (or at a place), carry it to another, let go.
    async drag(from, to) {
      const [start, end] = [typeof from === 'string' ? await middle(from) : from, typeof to === 'string' ? await middle(to) : to]
      await move(start)
      await press(true)
      await alone(() => p.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...start, button: 'left', clickCount: 1 }))
      await p.evaluate('document.querySelector("#shot-pointer").style.transition = "transform .1s"')
      // (A few steps: under a second, as a hand does it.)
      for (let step = 1; step <= 8; step++) {
        const at = { x: start.x + (end.x - start.x) * step / 8, y: start.y + (end.y - start.y) * step / 8 }
        await p.evaluate(`Object.assign(document.querySelector("#shot-pointer").style, { left: "${at.x}px", top: "${at.y}px" })`)
        await alone(() => p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at, button: 'left', buttons: 1 }))
      }
      await sleep(80)
      await alone(() => p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...end, button: 'left', clickCount: 1 }))
      await p.evaluate('document.querySelector("#shot-pointer").style.transition = "left .5s ease,top .5s ease,transform .1s"')
      await press(false)
    },
  }
  const frames = join(work, name)
  mkdirSync(frames)
  let filming = true
  const list = []
  const camera = (async () => {
    for (let n = 0; filming; n++) {
      const at = Date.now(), file = join(frames, `${n}.jpg`)
      const { data } = await alone(() => p.send('Page.captureScreenshot', { format: 'jpeg', quality: 93 }))
      writeFileSync(file, Buffer.from(data, 'base64'))
      list.push({ file, at })
    }
  })()
  try { await act(hand) } finally { filming = false; await camera }
  const shown = list.map((frame, n) => `file '${frame.file}'\nduration ${(((list[n + 1]?.at ?? frame.at + 100) - frame.at) / 1000).toFixed(3)}`).join('\n')
  writeFileSync(join(frames, 'list.txt'), shown + `\nfile '${list.at(-1).file}'\n`)
  const made = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', join(frames, 'list.txt'),
    '-vf', 'fps=24,scale=1920:-2:flags=lanczos', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '23', '-preset', 'slow', '-movflags', '+faststart', join(out, name + '.mp4')], { encoding: 'utf8' })
  if (made.status !== 0) throw new Error('ffmpeg: ' + made.stderr)
  writeFileSync(join(out, name + '.jpg'), readFileSync(list[Math.min(8, list.length - 1)].file))
  await p.evaluate('document.querySelector("#shot-pointer")?.remove()')
  console.log('filmed', name, list.length, 'frames')
}

// Put a window where the picture wants it, by its title.
const place = (p, title, left, top, width, height) => p.evaluate(`(() => {
  const w = [...document.querySelectorAll(".noodleos-window")].find(w => w.querySelector(".noodleos-window-title")?.textContent === ${JSON.stringify(title)})
  if (w) Object.assign(w.style, { left: "${left}px", top: "${top}px", width: "${width}px", height: "${height}px" })
})()`)

async function tool(p, box, name, title = name) {
  const it = icon(`tool:${name}/${title}`)
  if (!await p.evaluate(`!!document.querySelector(${JSON.stringify(it)})`)) await p.click(icon(`box:default/group/${box}`))
  await p.click(it)
  await sleep(600)
}

// The pictures, taken in this order by one person at one desktop.
const pictures = {
  async login(p) {
    const visitor = await page()
    await visitor.goto(url + '/login')
    await visitor.shown('input[name=username]')
    await shot(visitor, 'login')
  },
  // The front page's film: looking through the photos for one, putting it on
  // Home, and there giving it a look with the Photo Filter tool.
  async hero(p) {
    await open(p, 'Photos')
    await p.size(1280, 800, 1.5)
    const pinned = '.hlink-icon:not([data-key^="tool:"]):not([data-key^="box:"])'
    await film(p, 'hero', async hand => {
      await sleep(700)
      await hand.click(item('Glacier'))
      await p.shown(item('aurora.jpg'))
      await sleep(700)
      await hand.over(item('aurora.jpg'), 900)
      await hand.click('#path-breadcrumb li[data-path="."]')
      await p.shown(item('Arches'))
      await hand.click(item('Arches'))
      await p.shown(item('delicate-arch.jpg'))
      await sleep(700)
      await hand.click(item('delicate-arch.jpg'), 1, 'right')
      await p.shown(entry('bxs-home'))
      await sleep(400)
      await hand.click(entry('bxs-home'))
      await sleep(700)
      await hand.click(home)
      await p.shown(pinned)
      await sleep(500)
      await hand.click(pinned)
      await p.shown('.noodleos-window')
      await sleep(1000)
      await hand.click(icon('box:default/group/Images'))
      await hand.click(icon('tool:Photo Filter/Photo Filter'))
      await sleep(600)
      // Out from over the photo, to the right of it.
      await hand.drag('.noodleos-window.is-front .noodleos-window-title', { x: 900, y: 330 })
      await sleep(500)
      await hand.drag('.node-port-output', '.node-port-input')
      await sleep(1200)
      for (const n of [3, 2, 6, 4]) { await hand.click(`.noodleos-window.is-front .tl-row button:nth-child(${n})`); await sleep(1300) }
      await sleep(900)
    })
    await p.size(1280, 800, 2)
    await p.click('.noodleos-window.is-front .tl-row button:nth-child(3)')
    await shot(p, 'filter')
  },
  async storages(p) {
    await p.click('.sidebar-add-target')
    await p.shown('.settings-window-body select')
    console.log(await p.evaluate('[...document.querySelectorAll(".settings-window-body select option")].map(o => o.value + "=" + o.textContent.trim()).join(", ")'))
    await p.evaluate(`(() => {
      const kind = document.querySelector(".settings-window-body select")
      kind.value = [...kind.options].find(o => /s3/i.test(o.value + o.textContent))?.value ?? kind.value
      kind.dispatchEvent(new Event("change", { bubbles: true }))
    })()`)
    await sleep(1000)
    await shot(p, 'storages')
  },
  async select(p) {
    await open(p, 'Photos', 'Arches')
    for (const name of ['salt-valley.jpg', 'double-o-snow.jpg', 'la-sal-mountains.jpg']) await p.click(item(name), 'left', 1, 2)
    await sleep(1200)
    await shot(p, 'select')
    await p.click('#control-panel button:has(.bxs-copy-alt)')
    await open(p, 'nas')
    await p.click('#control-panel button[hx-post="/files/paste"]')
    await p.shown(item('salt-valley.jpg'))
    await sleep(1500)
    await shot(p, 'nas')
  },
  // The documents as a list, and a file's menu.
  async list(p) {
    await open(p, 'Documents')
    await p.click('#control-panel button[hx-get^="/layout"]')
    await p.click(item('trip-budget.csv'), 'right')
    await p.shown('#contextmenu .dropdown-item')
    await shot(p, 'list')
    await p.evaluate('document.querySelector("#contextmenu")?.remove()')
    await p.click('#control-panel button[hx-get^="/layout"]')
  },
  // Two files of the storage open beside each other, each in the window its kind opens in.
  ...Object.fromEntries([
    ['docs',   ['Documents', ['itinerary.pdf'], 'Documents', ['trip-budget.csv']]],
    ['media',  ['Photos', ['Glacier', 'avalanche-lake.jpg'], 'Videos', ['ear-spring.mp4']]],
    ['text',   ['Documents', ['Recipes', 'shoyu-ramen.md'], 'Documents', ['gear.json']]],
    ['office', ['Documents', ['packing-list.docx'], 'Documents', ['arches-photos.zip']]],
  ].map(([name, [store, path, otherStore, otherPath]]) => [name, async p => {
    await open(p, store, ...path)
    // (The first one's window is over the files now: it's put aside for the second to be clicked.)
    await p.evaluate('document.querySelectorAll(".noodleos-window").forEach(w => { w.style.left = "-2000px" })')
    await open(p, otherStore, ...otherPath)
    await sleep(1500)
    await place(p, path.at(-1), 250, 40, 500, 600)
    await place(p, otherPath.at(-1), 765, 90, 500, 600)
    await sleep(1200)
    await shot(p, name)
  }])),
  // Search everywhere (Ctrl+K): files of every storage, and settings.
  async search(p) {
    await p.click(home)
    await p.click(taskbar('bx-search'))
    await sleep(600)
    await p.send('Input.insertText', { text: 'arch' })
    await sleep(1500)
    await shot(p, 'search')
    await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  },
  // Home, with things going on: a game of chess, Flappy Bird, a note, a photo.
  async desktop(p) {
    await open(p, 'Photos', 'Glacier', 'avalanche-lake.jpg')
    await p.click(home)
    await sleep(800)
    // (The two that don't come with noodleOS, where they've been given: NOODLEOS_EXTRAS.)
    for (const name of ['Chess', 'Flappy Bird']) if (await p.evaluate(`!!document.querySelector(${JSON.stringify(icon(`tool:${name}/${name}`))})`)) { await p.click(icon(`tool:${name}/${name}`)); await sleep(900) }
    await tool(p, 'Tools', 'Note')
    await p.type('.noodleos-window.is-front textarea', 'Sat: hike to Avalanche Lake\nSun: ramen')
    await place(p, 'avalanche-lake.jpg', 250, 30, 470, 360)
    await place(p, 'Chess', 560, 250, 420, 470)
    await place(p, 'Flappy Bird', 250, 400, 300, 340)
    await place(p, 'Note', 740, 40, 250, 200)
    await sleep(800)
    console.log(await p.evaluate('[...document.querySelectorAll(".noodleos-window-title")].map(e => e.textContent).join(", ")'))
    await shot(p, 'desktop')
  },
  async share(p) {
    await open(p, 'Photos')
    await p.click(item('moraine-lake.jpg'), 'right')
    await p.click(entry('bxs-share-alt'))
    await p.shown('#share-form')
    await shot(p, 'share')
    await p.click('#share-form button[type=submit]')
    const link = await p.until('document.querySelector("#share-url-input")?.value', 'the link')
    const visitor = await page()
    await visitor.goto(link)
    await visitor.shown('a.shared-download-btn')
    await shot(visitor, 'shared')
  },
  async users(p) {
    await p.click(home)
    await p.click(icon('tool:Users/Users'))
    await sleep(1200)
    await shot(p, 'users')
  },
  async settings(p) {
    await p.click(taskbar('bx-cog'))
    await sleep(1200)
    await shot(p, 'settings')
  },
  async light(p) {
    await open(p, 'Photos', 'Arches')
    await p.click(taskbar('bxs-sun'))
    await sleep(800)
    await shot(p, 'light')
    await p.click(taskbar('bxs-moon'))
  },
  async phone() {
    const phone = await browser.someoneElse()
    phone.settled = settled
    await phone.send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' })
    await phone.size(390, 780, 2)
    await phone.goto(url + '/login')
    // (Typed by the page itself: at this width the form's fields move as they're focused.)
    await phone.evaluate(`(() => {
      document.querySelector("input[name=username]").value = "ann"
      document.querySelector("input[name=password]").value = "a-long-password"
      document.querySelector("button.login-submit").click()
    })()`)
    await sleep(3000)
    await shot(phone, 'phone')
  },
  // Three people in a room at one Mahjong table: each at their own computer,
  // each seeing their own tiles and the backs of the others', talking as they play.
  async together(p) {
    const api = (who, method, path, body) => who.evaluate(`fetch(${JSON.stringify(path)}, { method: ${JSON.stringify(method)}, headers: { "Content-Type": "application/json" }, body: ${JSON.stringify(body === undefined ? null : JSON.stringify(body))} ?? undefined }).then(r => r.text())`)
    const room = 'Game night'
    for (const name of ['bo', 'cy']) await api(p, 'PUT', '/admin/users', { name, password: 'a-long-password', admin: false, grants: [] })
    await api(p, 'PUT', '/admin/rooms', { name: room, grants: [] })
    const people = JSON.parse(await api(p, 'GET', '/admin/state')).users
    for (const person of people) await api(p, 'PUT', `/admin/rooms/${encodeURIComponent(room)}/members/${person.id}`)
    const others = []
    for (const name of ['bo', 'cy']) {
      const theirs = await page()
      await theirs.goto(url + '/login')
      await theirs.type('input[name=username]', name)
      await theirs.type('input[name=password]', 'a-long-password')
      await theirs.click('button.login-submit')
      await atDesktop(theirs)
      others.push(theirs)
    }
    for (const who of [p, ...others]) {
      await api(who, 'PUT', '/room', { room })
      await who.goto(url + '/')
      await atDesktop(who)
      await who.click(home)
    }
    await sleep(1500)
    const key = (who, name, code, held = 0) => who.send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code: name, windowsVirtualKeyCode: code, modifiers: held })
    const say = async (who, words, click = selector => who.click(selector)) => {
      await click(taskbar('bx-message-rounded-dots'))
      await sleep(300)
      await who.send('Input.insertText', { text: words })
      await sleep(500)
      await key(who, 'Enter', 13)
    }
    // What someone would do at their hand now, marked to be clicked: win, draw, or discard a tile.
    const move = who => who.evaluate(`(() => {
      document.querySelector("#shot-move")?.removeAttribute("id")
      const buttons = [...document.querySelectorAll(".noodleos-window .bg-btn:not([disabled])")]
      const picks = [...document.querySelectorAll(".noodleos-window .bg-pick")]
      const it = buttons.find(b => /Win/.test(b.textContent)) ?? buttons.find(b => /Draw/.test(b.textContent)) ?? picks[Math.floor(picks.length / 2)]
      if (it) it.id = "shot-move"
      return !!it
    })()`)
    // The hands, numbered from the left (the same windows on everyone's screen).
    const mark = who => who.evaluate(`[...document.querySelectorAll(".noodleos-window")].filter(w => /Hand/.test(w.querySelector(".noodleos-window-title").textContent))
      .sort((a, b) => a.getBoundingClientRect().x - b.getBoundingClientRect().x).forEach((w, n) => { w.dataset.shotHand = n })`)
    const seatOf = n => `.noodleos-window[data-shot-hand="${n}"] .noodleos-seat`
    await p.size(1280, 800, 1.5)
    await film(p, 'together', async hand => {
      await sleep(600)
      await hand.click(icon('box:default/group/Games'))
      await hand.click(icon('tool:Mahjong Table/Mahjong'))
      await sleep(700)
      // The table up and smaller, to leave room under it for the hands.
      await hand.drag('.noodleos-window .noodleos-window-title', { x: 660, y: 28 })
      const corner = await p.evaluate('(() => { const r = document.querySelector(".noodleos-window").getBoundingClientRect(); return { x: r.right - 4, y: r.bottom - 4 } })()')
      await hand.drag(corner, { x: 1120, y: 300 })
      await sleep(400)
      for (let n = 0; n < 3; n++) { await hand.click('.noodleos-window .bg-btn.is-plain'); await sleep(250) }
      await mark(p)
      await sleep(600)
      // The hand on the right down a little, from over the middle one's title.
      await hand.drag(`${seatOf(2).replace(' .noodleos-seat', '')} .noodleos-window-title`, { x: 1010, y: 520 })
      // Everyone sits down, left to right: the two others at their own computers.
      await mark(p)
      await hand.click(seatOf(0))
      for (const [n, who] of others.entries()) { await mark(who); await who.evaluate(`document.querySelector(${JSON.stringify(seatOf(n + 1))}).click()`); await sleep(700) }
      await sleep(600)
      await hand.click('.noodleos-window .bg-row .bg-btn:not(.is-plain)')
      await sleep(1500)
      for (let turn = 0; turn < 10; turn++) {
        if (turn === 3) await say(others[0], 'who dealt this?!')
        if (turn === 6) await say(p, 'my grandma plays faster', selector => hand.click(selector))
        if (await move(p)) await hand.click('#shot-move')
        for (const who of others) if (await move(who)) await who.evaluate('document.querySelector("#shot-move").click()')
        await sleep(500)
      }
      await sleep(1200)
    })
    await p.size(1280, 800, 2)
    writeFileSync(join(out, 'together-bo.webp'), Buffer.from((await others[0].send('Page.captureScreenshot', { format: 'webp', quality: 88 })).data, 'base64'))
  },
}

try {
  const p = await page()
  await login(p)
  for (const [name, take] of Object.entries(pictures)) {
    if (only.length && !only.includes(name)) continue
    try { await clear(p); await take(p) } catch (error) {
      console.log('FAILED', name, String(error.message).slice(0, 300))
      // (What it looked like then, for whoever is finding out why.)
      if (process.env.NOODLEOS_SHOT_FAILED) writeFileSync(join(process.env.NOODLEOS_SHOT_FAILED, name + '.png'), await p.picture())
    }
  }
} finally {
  await browser.close()
  server.kill()
  nas?.kill()
  rmSync(work, { recursive: true, force: true })
}
