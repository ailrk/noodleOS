// noodleOS itself, for the UI tests: the real program, started on a folder of
// the test's own, with nothing kept after (its state is in memory).
//
// Which program: NOODLEOS_BIN, else `noodleos` on the PATH. (A development
// build reads its pages' files from where it's run: NOODLEOS_CWD says where.)
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const sleep = ms => new Promise(done => setTimeout(done, ms))

// A port nothing listens on.
function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)) })
  })
}

// Start noodleOS serving a new, empty folder, asking for logins (`secret`
// makes the first admin), with these plugin files besides its own (`plugins`)
// and what `config` says, as a config file would.
// What comes back: where it is (`url`), the folder
// (`folder`), and `stop`, which ends it and removes the folder.
export async function start({ secret, plugins = [], config = '' }) {
  const home = mkdtempSync(join(tmpdir(), 'noodleos-ui-files-'))
  const port = await freePort()
  const settings = join(home, '..', `noodleos-ui-config-${port}.toml`)
  if (config) writeFileSync(settings, config)
  let said = ''
  const child = spawn(process.env.NOODLEOS_BIN ?? 'noodleos', ['--port', String(port), '--fs', home, '--state', ':memory:', ...plugins.flatMap(file => ['--plugin-js', file]), ...(config ? ['--config', settings] : [])],
    { cwd: process.env.NOODLEOS_CWD, env: { ...process.env, NOODLEOS_SETUP_SECRET: secret }, stdio: ['ignore', 'pipe', 'pipe'] })
  child.stdout.on('data', chunk => { said += chunk })
  child.stderr.on('data', chunk => { said += chunk })
  const ended = new Promise(resolve => child.once('exit', resolve))
  // (Asked to end, and made to if it hasn't within a few seconds: a test isn't held up by a program that won't go.)
  const stop = async () => {
    child.kill()
    const made = setTimeout(() => child.kill('SIGKILL'), 5000)
    await ended
    clearTimeout(made)
    rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    rmSync(settings, { force: true })
  }
  const url = `http://127.0.0.1:${port}`
  // It's there when it answers.
  for (let tries = 0; ; tries++) {
    if (child.exitCode !== null || tries > 300) {
      await stop()
      throw new Error(`noodleOS didn't start:\n${said.slice(-1500)}`)
    }
    try { await fetch(url + '/login', { redirect: 'manual' }); break } catch { await sleep(100) }
  }
  return { url, folder: home, stop, said: () => said }
}
