// Contacts: opens contact files (.vcf, what address books export): everyone
// in the file, narrowed by what you type, each with their numbers, addresses
// and what else the file says. The file is read, never written to.
(() => {
  const { T, h, open } = window.noodleos.toolkit;
  const F = window.noodleos.files;
  const said = v => v.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');
  /** A contact file's people: { name, org, title, phones, emails, addresses, birthday, note }. */
  function parseVcf(text) {
    const people = [];
    let one = null;
    for (const line of text.replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n')) {
      if (/^BEGIN:VCARD$/i.test(line)) { one = { name: '', phones: [], emails: [], addresses: [] }; continue; }
      if (!one) continue;
      if (/^END:VCARD$/i.test(line)) { if (one.name || one.org) people.push({ ...one, name: one.name || one.org }); one = null; continue; }
      // ("item1.TEL;TYPE=CELL:…": a name, maybe after a group's, then what kind, then what it is.)
      const m = /^(?:[\w-]+\.)?([A-Za-z-]+)((?:;[^:]*)?):(.*)$/.exec(line);
      if (!m) continue;
      const name = m[1].toUpperCase(), value = m[3], kind = (/TYPE=([^;:]+)/i.exec(m[2])?.[1] ?? m[2].split(';').filter(p => p && !p.includes('=')).join(',')).toLowerCase().replace(/,?(voice|pref|internet)/g, '').replace(/^,/, '');
      if (name === 'FN') one.name = said(value);
      else if (name === 'N' && !one.name) one.name = said(value.split(';').slice(0, 2).reverse().filter(Boolean).join(' '));
      else if (name === 'ORG') one.org = said(value.split(';').filter(Boolean).join(', '));
      else if (name === 'TITLE') one.title = said(value);
      else if (name === 'TEL') one.phones.push({ kind, value: value.replace(/^tel:/i, '') });
      else if (name === 'EMAIL') one.emails.push({ kind, value });
      else if (name === 'ADR') one.addresses.push({ kind, value: said(value.split(';').filter(Boolean).join(', ')) });
      else if (name === 'BDAY') one.birthday = value.replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3');
      else if (name === 'NOTE') one.note = said(value);
    }
    return people.sort((a, b) => a.name.localeCompare(b.name));
  }
  window.noodleosContacts = { parseVcf };

  async function show(file, ui) {
    const { win, body } = open(ui, file.fileName, 460, 540);
    const narrow = h('input', { type: 'search', placeholder: T('Narrow by name, number or anything else'), 'aria-label': T('Narrow') });
    const list = h('div', { class: 'tl-grow', style: 'display:flex; flex-direction:column; gap:6px; overflow:auto' }), says = h('div', { class: 'tl-muted contacts-says' }, T('Reading…'));
    body.append(narrow, list, says);
    win.show();
    let people = [];
    try { people = parseVcf(new TextDecoder().decode(await F.read(file.targetId, file.filePath))); }
    catch (e) { says.textContent = e.message; return; }
    const line = (icon, kind, ...what) => h('div', { style: 'display:flex; gap:6px; align-items:baseline' }, h('i', { class: 'bx ' + icon + ' tl-muted' }), ...what, kind ? h('span', { class: 'tl-muted', style: 'font-size:11px' }, kind) : '');
    const draw = () => {
      const want = narrow.value.trim().toLowerCase(), seen = people.filter(p => !want || JSON.stringify(p).toLowerCase().includes(want));
      list.replaceChildren(...seen.map(p => h('div', { class: 'tl-card', 'data-contact': p.name, style: 'padding:8px 10px' },
        h('strong', {}, p.name), p.org || p.title ? h('div', { class: 'tl-muted' }, [p.title, p.org].filter(Boolean).join(', ')) : '',
        ...p.phones.map(t => line('bx-phone', t.kind, h('a', { href: 'tel:' + t.value.replace(/[^\d+]/g, '') }, t.value))),
        ...p.emails.map(m => line('bx-envelope', m.kind, h('a', { href: 'mailto:' + m.value }, m.value))),
        ...p.addresses.map(a => line('bx-map', a.kind, h('span', {}, a.value))),
        p.birthday ? line('bx-cake', '', h('span', {}, p.birthday)) : '', p.note ? h('div', { class: 'tl-muted', style: 'white-space:pre-wrap; margin-top:4px' }, p.note) : '')));
      says.textContent = T('{n} of {all} people', { n: seen.length, all: people.length }); says.dataset.people = String(seen.length);
    };
    narrow.addEventListener('input', draw);
    draw();
  }
  window.noodleos.registerPlugin({
    name: 'Contacts',
    icon: 'bx-id-card',
    description: T('Opens contact files (.vcf): everyone in the file with their numbers and addresses, narrowed by what you type.'),
    viewer: [{ mime: 'text/vcard', ext: ['vcf', 'vcard'], script: show }],
  });
})();
