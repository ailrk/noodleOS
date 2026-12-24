// The plugins of this folder that show a file or take one in, each used as
// someone uses it and held to what it's for: that what it shows is what the
// file is, and that what it saves is on disk.
//
//   just test_plugins
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { after, before, describe, test } from 'node:test'
import { Desk, bytesOf, item } from '../../ui-test/desk.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const plugins = ['photo-info', 'code-viewer', 'hex-viewer', 'qr-share', 'music', 'inbox'].map(name => join(here, name, name + '.js'))
const sleep = ms => new Promise(done => setTimeout(done, ms))

// A small JPEG (16 × 16), and the same with EXIF put in: a camera's name, and a place.
const plainJpeg = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCAAQABADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAH/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAABf/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AIAGPv/Z', 'base64')
function withExif(jpeg) {
  const text = s => Buffer.from(s + '\0'), u16 = n => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b }, u32 = n => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b }
  const entry = (tag, type, count, value) => Buffer.concat([u16(tag), u16(type), u32(count), value])
  const rational = (...parts) => Buffer.concat(parts.flatMap(([a, b]) => [u32(a), u32(b)]))
  // The TIFF: its header, the main directory (the make, where the GPS directory is), then what those point at.
  const make = text('TestCam'), mainAt = 8, mainSize = 2 + 2 * 12 + 4, makeAt = mainAt + mainSize, gpsAt = makeAt + make.length
  const gpsSize = 2 + 4 * 12 + 4, latAt = gpsAt + gpsSize, lonAt = latAt + 24
  const tiff = Buffer.concat([
    Buffer.from('MM'), u16(42), u32(mainAt),
    u16(2), entry(0x010F, 2, make.length, u32(makeAt)), entry(0x8825, 4, 1, u32(gpsAt)), u32(0),
    make,
    u16(4), entry(1, 2, 2, Buffer.from('N\0\0\0')), entry(2, 5, 3, u32(latAt)), entry(3, 2, 2, Buffer.from('W\0\0\0')), entry(4, 5, 3, u32(lonAt)), u32(0),
    rational([40, 1], [30, 1], [0, 1]), rational([110, 1], [15, 1], [0, 1]),
  ])
  const body = Buffer.concat([Buffer.from('Exif\0\0'), tiff])
  return Buffer.concat([jpeg.subarray(0, 2), Buffer.from([0xFF, 0xE1]), u16(body.length + 2), body, jpeg.subarray(2)])
}
// A second of silence, as a WAV file.
const wav = (() => { const data = Buffer.alloc(8000), head = Buffer.alloc(44); head.write('RIFF'); head.writeUInt32LE(36 + data.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(8000, 24); head.writeUInt32LE(8000, 28); head.writeUInt16LE(1, 32); head.writeUInt16LE(8, 34); head.write('data', 36); head.writeUInt32LE(data.length, 40); return Buffer.concat([head, data]) })()
const code = '# adds things up\ndef total(xs):\n    return sum(xs) + 42  # and a bit\n\nprint("it\'s", total([1, 2]))\n'

describe('plugins that show a file, or take one in', () => {
  let desk, page

  before(async () => {
    desk = await Desk.open(folder => {
      for (const dir of ['music', 'notes']) mkdirSync(join(folder, dir))
      writeFileSync(join(folder, 'photo.jpg'), withExif(plainJpeg))
      writeFileSync(join(folder, 'main.py'), code)
      writeFileSync(join(folder, 'hello.txt'), 'hello')
      for (const name of ['2 second.wav', '10 tenth.wav', '1 first.wav']) writeFileSync(join(folder, 'music', name), wav)
    }, { plugins })
    page = desk.page
  })
  after(() => desk?.close())

  const pick = async words => {
    await page.until(`[...document.querySelectorAll("#contextmenu .dropdown-item")].some(e => e.textContent.trim() === ${JSON.stringify(words)})`, `"${words}" in the menu`)
    await page.evaluate(`[...document.querySelectorAll("#contextmenu .dropdown-item")].find(e => e.textContent.trim() === ${JSON.stringify(words)}).click()`)
  }
  const onItem = async (name, words) => { await page.click(item(name), 'right'); await pick(words) }
  const inWindow = selector => `.noodleos-window.is-front ${selector}`
  const text = selector => page.until(`document.querySelector(${JSON.stringify(selector)})?.textContent`, selector)
  const closeWindows = () => page.evaluate('document.querySelectorAll(".noodleos-window .noodleos-window-btn.closes-held").forEach(b => b.click())')

  test("Photo info: what's shown is what the photo's EXIF says", async () => {
    await onItem('photo.jpg', 'Photo info')
    assert.equal(await text(inWindow('[data-info="Camera"]')), 'TestCam')
    assert.equal(await text(inWindow('[data-info="Pixels"]')), '16 × 16')
    // 40°30' north, 110°15' west: west is less than nothing.
    assert.equal(await text(inWindow('[data-info="Place"]')), '40.50000, -110.25000')
    await closeWindows()
  })

  test('Code viewer: the text is the file, line for line, with its keywords and comments told apart', async () => {
    await page.click(item('main.py'))
    assert.equal(await text(inWindow('.cv-code')), code)
    assert.equal(await text(inWindow('.cv-nums')), '1\n2\n3\n4\n5')
    const of = kind => page.evaluate(`[...document.querySelectorAll(${JSON.stringify(inWindow('.cv-' + kind))})].map(e => e.textContent)`)
    assert.deepEqual(await of('k'), ['def', 'return'])
    assert.deepEqual(await of('c'), ['# adds things up', '# and a bit'])
    assert.deepEqual(await of('s'), ['"it\'s"'])
    await closeWindows()
  })

  test('Hex viewer: the bytes shown are the file\'s', async () => {
    await onItem('hello.txt', 'View as hex')
    await page.until(`/bytes/.test(document.querySelector(".noodleos-window.is-front")?.textContent ?? "")`, 'the bytes')
    assert.match(await text(inWindow('pre')), /^00000000  68 65 6c 6c 6f +hello$/)
    await closeWindows()
  })

  test('QR for a share link: the code reads as a link that gives the file to anyone', async () => {
    page.sayYes()     // ("…has no share link. Make a public one?")
    await onItem('hello.txt', 'QR code')
    const link = await page.until(`document.querySelector(${JSON.stringify(inWindow('.qr-code'))})?.dataset.link`, 'the link the code is of')
    // Read back by a QR reader, where there is one (zbarimg): the code as the page draws it.
    if (spawnSync('zbarimg', ['--version']).status === 0) {
      const rows = await page.evaluate(`window.noodleosQr.encode(${JSON.stringify(link)})`)
      const side = (rows.length + 8) * 6, pixel = (x, y) => rows[Math.floor(y / 6) - 4]?.[Math.floor(x / 6) - 4] ? '1' : '0'
      const picture = join(desk.server.folder, '..', `noodleos-qr-${process.pid}.pbm`)
      writeFileSync(picture, `P1\n${side} ${side}\n` + Array.from({ length: side }, (_, y) => Array.from({ length: side }, (_, x) => pixel(x, y)).join('')).join('\n'))
      assert.equal(execFileSync('zbarimg', ['-q', '--raw', picture], { encoding: 'utf8' }).trim(), link)
    }
    const visitor = await desk.visitor()
    await visitor.goto(desk.server.url + '/login')
    const got = await visitor.get(link.replace(desk.server.url, ''))
    assert.equal(got.status, 200)
    assert.equal(bytesOf(got).toString(), 'hello')
    await closeWindows()
  })

  test("Music: a folder's songs are its list, in the order of their numbers, and Next goes to the next", async () => {
    await onItem('music', 'Play this folder')
    const songs = () => page.evaluate(`[...document.querySelectorAll(${JSON.stringify(inWindow('[data-song]'))})].map(e => e.dataset.song)`)
    await page.until(`document.querySelectorAll(${JSON.stringify(inWindow('[data-song]'))}).length === 3`, 'the three songs')
    assert.deepEqual(await songs(), ['1 first.wav', '2 second.wav', '10 tenth.wav'])
    const playing = () => page.evaluate(`decodeURIComponent(decodeURIComponent(new URL(document.querySelector(${JSON.stringify(inWindow('audio'))}).src).searchParams.get("file")))`)
    assert.equal(await playing(), 'music/1 first.wav')
    await page.click(inWindow('button[aria-label="Next"]'))
    await page.until(`document.querySelector(${JSON.stringify(inWindow('.music-title'))}).textContent === "2 second.wav"`, 'the second song')
    assert.equal(await playing(), 'music/2 second.wav')
    await closeWindows()
  })

  test('Inbox: a note typed is a file in the folder chosen, with what was typed in it', async () => {
    await page.click('.target-tab[data-target-type="home"]')
    // (The box is opened again if it didn't: Home may still have been drawing when it was clicked.)
    for (let tries = 0; tries < 4 && !await page.evaluate('!!document.querySelector(".home-box-panel .hlink-icon[data-key=\\"tool:Inbox/Inbox\\"]")'); tries++) {
      await page.click('.hlink-icon[data-key="box:default/group/Tools"]')
      await sleep(500)
    }
    await page.click('.home-box-panel .hlink-icon[data-key="tool:Inbox/Inbox"]')
    await page.shown(inWindow('.inbox-where'))
    await desk.openStorage(page)
    await page.click(item('notes'))
    await page.until('document.querySelector("#path-breadcrumb li.active")?.textContent.trim() === "notes"', 'the notes folder')
    await page.click('.noodleos-window .inbox-where + span + button')
    await page.until('/notes/.test(document.querySelector(".noodleos-window .inbox-where").textContent)', 'the folder to be chosen')
    await page.type('.noodleos-window textarea', 'buy noodles')
    await page.click('.noodleos-window .btn-accent')
    await page.until('!!document.querySelector(".noodleos-window [data-kept]")', 'the note to be saved')
    const saved = readdirSync(join(desk.server.folder, 'notes'))
    assert.equal(saved.length, 1)
    assert.match(saved[0], /^note \d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d\.txt$/)
    assert.equal(readFileSync(join(desk.server.folder, 'notes', saved[0]), 'utf8'), 'buy noodles')
  })
})
