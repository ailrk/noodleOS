// Encrypt: a file locked with a passphrase, in the browser. "Lock with a
// passphrase…" writes "name.locked" beside the file; "Unlock…" on that
// writes the file back. The passphrase goes nowhere: the storage only ever
// has what can't be read without it. Lose it and the file is lost.
//
// AES-256-GCM, its key from the passphrase by PBKDF2 (SHA-256, 600000
// rounds). The file: "NOODLOCK1", 16 bytes of salt, 12 of nonce, the rest.
(() => {
  const { T, h, open } = window.noodleos.toolkit;
  const F = window.noodleos.files;
  const MARK = new TextEncoder().encode('NOODLOCK1'), ROUNDS = 600000;
  const keyOf = async (passphrase, salt) => crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ROUNDS },
    await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']), { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  async function lock(bytes, passphrase) {
    const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    const locked = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyOf(passphrase, salt), bytes));
    const out = new Uint8Array(MARK.length + 28 + locked.length);
    out.set(MARK); out.set(salt, MARK.length); out.set(iv, MARK.length + 16); out.set(locked, MARK.length + 28);
    return out;
  }
  /** The file back. Throws if it isn't one of these, or the passphrase isn't its own (or it was changed since). */
  async function unlock(bytes, passphrase) {
    if (bytes.length < MARK.length + 28 || MARK.some((b, n) => bytes[n] !== b)) throw new Error(T("This isn't a file locked here."));
    const salt = bytes.subarray(MARK.length, MARK.length + 16), iv = bytes.subarray(MARK.length + 16, MARK.length + 28);
    try { return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await keyOf(passphrase, salt), bytes.subarray(MARK.length + 28))); }
    catch { throw new Error(T("That isn't its passphrase.")); }
  }
  window.noodleosEncrypt = { lock, unlock };
  const ANY = ['application', 'text', 'image', 'video', 'audio', 'font', 'model'];
  const ask = locking => (file, ui) => {
    const { win, body } = open(ui, (locking ? T('Lock') : T('Unlock')) + ': ' + file.fileName, 360, locking ? 250 : 190);
    const first = h('input', { type: 'password', placeholder: T('Passphrase'), 'aria-label': T('Passphrase'), autocomplete: 'off' });
    const again = h('input', { type: 'password', placeholder: T('Once more'), 'aria-label': T('Passphrase, once more'), autocomplete: 'off' });
    const says = h('div', { class: 'tl-muted encrypt-says' }, locking ? T("There's no way back in without it.") : '');
    const go = h('button', { class: 'btn btn-accent' }, locking ? T('Lock') : T('Unlock'));
    go.onclick = async () => {
      if (!first.value) return;
      if (locking && first.value !== again.value) { says.textContent = T("The two aren't the same."); return; }
      go.disabled = true; says.textContent = T('Working…');
      try {
        const bytes = await F.read(file.targetId, file.filePath), dir = F.parent(file.filePath);
        const name = locking ? file.fileName + '.locked' : file.fileName.replace(/\.locked$/, '');
        const taken = new Set((await F.list(file.targetId, dir)).map(f => f.name));
        // (Never over a file that's there: "notes (unlocked).txt".)
        const free = taken.has(name) ? name.replace(/(\.[^.]*)?$/, (ext = '') => ` (${locking ? 'locked' : 'unlocked'})${ext}`) : name;
        await F.write(file.targetId, F.join(dir, free), locking ? await lock(bytes, first.value) : await unlock(bytes, first.value));
        ui.notify(T('Wrote "{name}".', { name: free }));
        ui.refresh(); win.close();
      } catch (e) { says.textContent = e.message; go.disabled = false; }
    };
    for (const field of [first, again]) field.addEventListener('keydown', e => { if (e.key === 'Enter') go.click(); });
    body.append(first, ...(locking ? [again] : []), says, h('div', { class: 'tl-row' }, h('span', { class: 'tl-grow' }), go));
    win.show();
    first.focus();
  };
  window.noodleos.registerPlugin({
    name: 'Encrypt',
    icon: 'bx-lock-alt',
    description: T('Locks a file with a passphrase, in the browser (AES-256), and unlocks it again. The passphrase never leaves the page.'),
    contextMenu: [...ANY.map(mime => ({ mime, label: T('Lock with a passphrase…'), script: ask(true) })), { ext: ['locked'], mime: 'application/x-none', label: T('Unlock…'), script: ask(false) }],
  });
})();
