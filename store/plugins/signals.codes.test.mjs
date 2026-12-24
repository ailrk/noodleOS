// The codes of the Signals plugin, held to what a code is for: what's said comes
// back as it was said. Through the plain functions, without a page: whole,
// in pieces of any size (as a cable delivers them), quieter, and with noise.
//
//   node --test store/plugins/signals.codes.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import './signals/signals.js'

const { dtmf, morse, modem, slowscan } = globalThis.noodleosSignalCodes
const RATE = 22050
// The same every run: a test that fails one time in a hundred says nothing.
let seed = 12345
const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32 }
/** Feed samples to a reader in pieces of uneven size, and give back all it heard. */
function heard(decoder, rate, samples, { pieces = true, gain = 1, noise = 0 } = {}) {
  let text = ''
  const take = decoder(rate, said => { text += said })
  const changed = samples.map(v => v * gain + (random() * 2 - 1) * noise)
  for (let at = 0; at < changed.length;) { const size = pieces ? 1 + Math.floor(random() * 3000) : changed.length; take(changed.subarray(at, at + size)); at += size }
  return text
}
const padded = samples => { const out = new Float32Array(samples.length + RATE); out.set(samples); return out }

test('touch-tones: every key comes back, once each, in order', () => {
  assert.equal(heard(dtmf.decoder, RATE, padded(dtmf.encode(dtmf.keys, RATE))), dtmf.keys)
  assert.equal(heard(dtmf.decoder, RATE, padded(dtmf.encode('5551234#', RATE)), { gain: 0.4, noise: 0.03 }), '5551234#')
  assert.equal(heard(dtmf.decoder, 44100, padded(dtmf.encode('0*9', 44100))), '0*9')
})

test('touch-tones: a sound that is no key is none', () => {
  const hum = Float32Array.from({ length: RATE }, (_, i) => Math.sin(2 * Math.PI * 440 * i / RATE) * 0.5)
  assert.equal(heard(dtmf.decoder, RATE, hum), '')
})

test('Morse: text comes back, with its words apart, at more than one speed', () => {
  const said = 'CQ CQ DE NOODLE 73'
  assert.equal(heard(morse.decoder, RATE, padded(morse.encode(said, RATE))).trim(), said)
  assert.equal(heard(morse.decoder, RATE, padded(morse.encode(said, RATE, 0.03))).trim(), said)
  assert.equal(heard(morse.decoder, RATE, padded(morse.encode('SOS E TEA', RATE, 0.1)), { gain: 0.5, noise: 0.02 }).trim(), 'SOS E TEA')
})

test('modem: any text comes back to the letter, in pieces, quieter, through noise, at another rate', () => {
  const said = 'Shoyu ramen: 1 l stock, 2 tbsp soy — ünïcödé ☃ too.\n'
  assert.equal(heard(modem.decoder, RATE, modem.encode(said, RATE)), said)
  assert.equal(heard(modem.decoder, RATE, modem.encode(said, RATE), { gain: 0.3, noise: 0.05 }), said)
  assert.equal(heard(modem.decoder, 44100, modem.encode(said, 44100)), said)
  assert.equal(heard(modem.decoder, 48000, modem.encode('rate 48000', 48000), { pieces: false }), 'rate 48000')
})

test('modem: silence and a plain tone say nothing', () => {
  assert.equal(heard(modem.decoder, RATE, new Float32Array(RATE)), '')
  assert.equal(heard(modem.decoder, RATE, Float32Array.from({ length: RATE }, (_, i) => Math.sin(2 * Math.PI * 2200 * i / RATE) * 0.5)), '')
})

test('slow-scan: a picture comes back, every line, close to what was sent', () => {
  const { width: w, height: h } = slowscan
  // A picture with something in each colour: red rising across, green down, blue in a band.
  const sent = new Float32Array(w * h * 3)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { sent[(y * w + x) * 3] = x / (w - 1) * 2 - 1; sent[(y * w + x) * 3 + 1] = y / (h - 1) * 2 - 1; sent[(y * w + x) * 3 + 2] = x > 20 && x < 40 ? 0.8 : -0.8 }
  for (const [rate, noise] of [[RATE, 0], [44100, 0], [RATE, 0.02]]) {
    const got = new Float32Array(w * h * 3).fill(NaN), lines = []
    const take = slowscan.decoder(rate, (y, row) => { lines.push(y); got.set(row, y * w * 3) })
    const sound = slowscan.encode(sent, w, h, rate).map(v => v + (random() * 2 - 1) * noise)
    for (let at = 0; at < sound.length; at += 1777) take(sound.subarray(at, at + 1777))
    assert.deepEqual(lines, Array.from({ length: h }, (_, y) => y), `every line once, in order (at ${rate} Hz)`)
    let off = 0
    for (let i = 0; i < sent.length; i++) off += Math.abs(got[i] - sent[i])
    // (Each sample is from -1 to 1: within a twentieth of that range on average.)
    assert.ok(off / sent.length < 0.1, `the picture came back ${(off / sent.length).toFixed(3)} off on average (at ${rate} Hz, noise ${noise})`)
  }
})
