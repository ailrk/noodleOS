// Zip and unzip, in the storage. "Unzip here" on an archive unpacks it into a
// folder of its name beside it. "Zip" on a folder, or on an empty spot with
// files selected, makes an archive of them there. All of it in the browser:
// the files are read, packed and written back, so it suits archives that fit
// in memory, not a disk's worth.
(() => {
  const { T } = window.noodleos.toolkit;
  const F = window.noodleos.files, V = window.noodleos.viewers;
  /** A name that isn't taken in a folder: "a.zip", else "a (1).zip"… */
  async function free(target, dir, name) {
    const taken = new Set((await F.list(target, dir)).map(f => f.name));
    const dot = name.lastIndexOf('.'), stem = dot > 0 ? name.slice(0, dot) : name, ending = dot > 0 ? name.slice(dot) : '';
    for (let n = 0; ; n++) { const tried = n ? `${stem} (${n})${ending}` : name; if (!taken.has(tried)) return tried; }
  }
  async function unzip(file, ui) {
    try {
      const archive = await V.unzip(await F.read(file.targetId, file.filePath));
      const dir = F.parent(file.filePath), into = await free(file.targetId, dir, file.fileName.replace(/\.zip$/i, '') || 'unzipped');
      const names = [...archive.files.keys()].filter(name => !name.split('/').includes('..'));
      let done = 0;
      await F.folder(file.targetId, F.join(dir, into));
      for (const name of names) {
        if (name.endsWith('/')) { await F.folder(file.targetId, F.join(dir, into, name.slice(0, -1))); continue; }
        if (name.includes('/')) await F.folder(file.targetId, F.join(dir, into, name.split('/').slice(0, -1).join('/')));
        await F.write(file.targetId, F.join(dir, into, name), await archive.files.get(name).bytes());
        done++;
      }
      ui.notify(T('Unpacked {n} files into "{into}".', { n: done, into }));
    } catch (e) { ui.notify(T("This archive couldn't be unpacked: {why}", { why: e.message }), 'error'); }
    ui.refresh();
  }
  /** An archive of files and folders (each with all under it), named from the top of what was asked for. */
  async function pack(target, dir, things, name, ui) {
    try {
      const entries = [], top = F.plain(dir);
      const add = async f => entries.push(await V.packed(F.plain(f.path).slice(top ? top.length + 1 : 0), await F.read(target, f.path)));
      for (const thing of things) { if (thing.dir) await F.walk(target, thing.path, add); else await add(thing); }
      if (!entries.length) { ui.notify(T('Nothing to put in an archive.'), 'error'); return; }
      const made = await free(target, dir, name);
      await F.write(target, F.join(dir, made), V.zip(entries));
      ui.notify(T('Made "{name}" of {n} files.', { name: made, n: entries.length }));
    } catch (e) { ui.notify(T("The archive couldn't be made: {why}", { why: e.message }), 'error'); }
    ui.refresh();
  }
  const zipFolder = (folder, ui) => pack(folder.targetId, F.parent(folder.filePath), [{ dir: true, path: folder.filePath }], folder.fileName + '.zip', ui);
  async function zipSelected(folder, ui) {
    if (!folder.targetId) { ui.notify(T('Open a folder first.'), 'error'); return; }
    const chosen = new Set(ui.selectedFiles()), inside = await F.list(folder.targetId, folder.filePath);
    const things = chosen.size ? inside.filter(f => chosen.has(f.path)) : inside;
    pack(folder.targetId, folder.filePath, things, (things.length === 1 ? things[0].name : folder.fileName || 'files') + '.zip', ui);
  }
  window.noodleos.registerPlugin({
    name: 'Zip',
    icon: 'bx-archive',
    description: T('Unzip an archive into a folder beside it, and zip a folder or the selected files, without downloading anything.'),
    contextMenu: [
      { mime: 'application/zip', ext: ['zip'], label: T('Unzip here'), script: unzip },
      { mime: 'inode/directory', label: T('Zip this folder'), script: zipFolder },
      { mime: '', label: T('Zip the selected (or all here)'), script: zipSelected },
    ],
  });
})();
