/*
 * Tests for how the file viewers that come with noodleOS (js/plugins/viewers/)
 * read what they show: CSV, the cells of a spreadsheet, zip archives, Markdown,
 * the colour of Word's text. They're run without a page: the elements a
 * viewer makes come from `window.noodleos.h`, which here makes plain objects.
 *
 * They're plain JavaScript: there are no types of its to check this file against.
 */
// @ts-nocheck

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';

/** An element, as `h` makes it here: what it is, its attributes, what's in it. */
type Node = { tag: string; attrs: Record<string, unknown>; children: (Node | string)[]; style: Record<string, string> };

const h = (tag: string, attrs: Record<string, unknown> = {}, ...children: unknown[]): Node => ({
  tag,
  attrs: Object.fromEntries(Object.entries(attrs).filter(([, v]) => v !== null && v !== undefined && v !== false)),
  children: children.flat().filter(c => c !== null && c !== undefined && c !== false) as (Node | string)[],
  style: {},
});
const page = globalThis as any;
page.window = { noodleos: { registerPlugin() {}, t: (s: string) => s, h } };
page.document = { head: { append() {} } };
for (const file of ['kit', 'office', 'pages', 'table']) new Function(readFileSync(new URL(`../plugins/viewers/${file}.js`, import.meta.url), 'utf8'))();
const viewers = page.window.noodleos.viewers;

const text = (n: Node | string | (Node | string)[]): string =>
  Array.isArray(n) ? n.map(text).join('') : typeof n === 'string' ? n : text(n.children);
/** Every element under `n` (and `n`) that is a `tag`, in order. */
const all = (n: Node | string | (Node | string)[], tag: string): Node[] =>
  Array.isArray(n) ? n.flatMap(c => all(c, tag)) : typeof n === 'string' ? [] : [...(n.tag === tag ? [n] : []), ...all(n.children, tag)];
/** What `n` is, as tags: <ul><li>…</li></ul> becomes ul(li(…)). Text is left out. */
const shape = (n: Node | string | (Node | string)[]): string =>
  Array.isArray(n) ? n.map(shape).filter(Boolean).join(' ') : typeof n === 'string' ? '' : `${n.tag}${n.children.some(c => typeof c !== 'string') ? `(${shape(n.children)})` : ''}`;
const md = (source: string) => viewers.markdown(source, { filePath: 'notes%2Freadme.md', targetId: 't1' });

// ---- CSV ---------------------------------------------------------------

test('csv: quoted fields keep their commas, quotes and line breaks', () => {
  assert.deepEqual(viewers.parseCsv('a,b\n"1,5","say ""hi"""\n"two\nlines",x\n'), [['a', 'b'], ['1,5', 'say "hi"'], ['two\nlines', 'x']]);
});

test('csv: the separator is whichever the first line has most of', () => {
  assert.deepEqual(viewers.parseCsv('a;b;c\n1;2,5;3'), [['a', 'b', 'c'], ['1', '2,5', '3']]);
  assert.deepEqual(viewers.parseCsv('a\tb\n1\t2'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(viewers.parseCsv('a,b\n1,2', '\t'), [['a,b'], ['1,2']], 'a separator given is the one used');
});

test('csv: Windows line ends, a last line without one, and blank lines make no rows of their own', () => {
  assert.deepEqual(viewers.parseCsv('a,b\r\n1,2\r\n\r\n3,4'), [['a', 'b'], ['1', '2'], ['3', '4']]);
  assert.deepEqual(viewers.parseCsv(''), []);
});

// ---- spreadsheet cells -------------------------------------------------

const rows = (xml: string) => [...viewers.sheetCells(xml)].map(([y, cells]) => [y, cells.map(c => [c.x, c.type, c.raw])]);

test('sheet: cells are where their references say, or one after another where they say nothing', () => {
  assert.deepEqual(rows('<sheetData><row r="2"><c r="B2"><v>1</v></c><c><v>2</v></c></row><row><c r="A3" t="s"><v>0</v></c></row></sheetData>'),
    [[1, [[1, null, '1'], [2, null, '2']]], [2, [[0, 's', '0']]]]);
});

test('sheet: tags with a namespace prefix, empty cells, entities and inline text are read', () => {
  const xml = '<x:sheetData><x:row r="1"><x:c r="A1" s="3"/><x:c r="B1" t="inlineStr"><x:is><x:r><x:t>Fish &amp; </x:t></x:r><x:r><x:t xml:space="preserve">chips</x:t></x:r></x:is></x:c>'
    + '<x:c r="C1" t="str"><x:f>A1&amp;B1</x:f><x:v>&lt;b&gt; &#233;&#x4E2D;</x:v></x:c></x:row></x:sheetData>';
  assert.deepEqual(rows(xml), [[0, [[0, null, ''], [1, 'inlineStr', 'Fish & chips'], [2, 'str', '<b> é中']]]]);
  assert.equal([...viewers.sheetCells(xml)][0][1][0].style, 3, 'a cell keeps its style, for dates');
});

test('sheet: a reading aid (rPh) is not part of a cell\'s text', () => {
  assert.equal(viewers.words('<r><t>東京</t></r><rPh sb="0" eb="2"><t>トウキョウ</t></rPh>'), '東京');
});

test('sheet: column letters count from A as 0', () => {
  assert.deepEqual(['A1', 'Z9', 'AA1', 'AB7', 'XFD1048576'].map(viewers.column), [0, 25, 26, 27, 16383]);
});

// ---- zip ---------------------------------------------------------------

/** A zip of these files: stored as they are, or packed (deflated). No checksums: the reader doesn't look at them. */
function zip(files: { name: string; data: string; pack: boolean }[]): Uint8Array {
  const parts: Buffer[] = [], central: Buffer[] = [];
  let at = 0;
  for (const f of files) {
    const raw = Buffer.from(f.data), body = f.pack ? deflateRawSync(raw) : raw, name = Buffer.from(f.name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(f.pack ? 8 : 0, 8);
    local.writeUInt32LE(body.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(f.pack ? 8 : 0, 10);
    entry.writeUInt32LE(body.length, 20); entry.writeUInt32LE(raw.length, 24); entry.writeUInt16LE(name.length, 28); entry.writeUInt32LE(at, 42);
    parts.push(local, name, body); central.push(entry, name);
    at += 30 + name.length + body.length;
  }
  const dir = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...parts, dir, end]));
}

test('zip: stored and packed files read back as they were; one that isn\'t there is null', async () => {
  const z = await viewers.unzip(zip([{ name: 'a.txt', data: 'plain', pack: false }, { name: 'dir/b.xml', data: '<x>ünïcode</x>'.repeat(50), pack: true }]));
  assert.deepEqual([...z.files.keys()], ['a.txt', 'dir/b.xml']);
  assert.equal(await z.text('a.txt'), 'plain');
  assert.equal(await z.text('dir/b.xml'), '<x>ünïcode</x>'.repeat(50));
  assert.equal(await z.text('missing'), null);
});

test('zip: what isn\'t one is refused, not misread', async () => {
  await assert.rejects(viewers.unzip(new TextEncoder().encode('just some text, long enough to look for an end record')), /not a zip/);
});

test('zip: an archive written is read back; a file of another archive goes in as it was', async () => {
  const first = await viewers.unzip(zip([{ name: 'kept.xml', data: '<kept>ünïcode</kept>'.repeat(40), pack: true }, { name: 'stored.txt', data: 'as it is', pack: false }]));
  const bytes = viewers.zip([first.files.get('kept.xml'), await viewers.packed('new/ñ.txt', new TextEncoder().encode('written here '.repeat(30))), first.files.get('stored.txt')]);
  const again = await viewers.unzip(bytes);
  assert.deepEqual([...again.files.keys()], ['kept.xml', 'new/ñ.txt', 'stored.txt']);
  assert.equal(await again.text('kept.xml'), '<kept>ünïcode</kept>'.repeat(40));
  assert.equal(await again.text('new/ñ.txt'), 'written here '.repeat(30));
  assert.equal(await again.text('stored.txt'), 'as it is');
  assert.ok(bytes.length < 600, 'what was packed stays packed');
});

// ---- Tables: sorting, and writing them back ----------------------------

test('sorting: numbers by their size, words with their numbers counted', () => {
  assert.deepEqual(['10', '9', '-2', '1.5'].sort(viewers.compare), ['-2', '1.5', '9', '10']);
  assert.deepEqual(['item 10', 'item 9', 'Item 1', 'apple'].sort(viewers.compare), ['apple', 'Item 1', 'item 9', 'item 10']);
});

test('csv: whatever the cells hold, what\'s written is read back the same', () => {
  const bits = ['a', 'b c', '', '"', ',', ';', '\n', '\r\n', ' x ', '1.5', 'say "hi"', 'é漢'];
  let seed = 5;
  const next = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let round = 0; round < 300; round++) {
    const sep = [',', ';', '\t'][next(3)], eol = ['\n', '\r\n'][next(2)];
    const rows = Array.from({ length: 1 + next(5) }, () => Array.from({ length: 2 + next(4) }, () => bits[next(bits.length)] + bits[next(bits.length)]));
    assert.deepEqual(viewers.parseCsv(viewers.writeCsv(rows, sep, eol), sep), rows, JSON.stringify(rows));
  }
});

const sheetXml = '<worksheet><dimension ref="A1:C3"/><sheetData>'
  + '<row r="1" spans="1:3" ht="20"><c r="A1" t="s"><v>0</v></c><c r="B1" s="2"><v>45000</v></c><c r="C1"><f>SUM(A2:A3)</f><v>3</v></c></row>'
  + '<row r="2"><c r="A2"><v>1</v></c></row><row r="3"><c r="A3"><v>2</v></c><c r="B3" s="5"/></row>'
  + '</sheetData><pageMargins left="0.7"/></worksheet>';
const cellsOf = (xml: string) => Object.fromEntries([...viewers.sheetCells(xml)].flatMap(([y, cells]) => cells.map(c => [`${y}/${c.x}`, c])));

test('xlsx: a sheet with nothing done to it is written as it was', () => {
  assert.equal(viewers.writeSheet(sheetXml, []).replace(' spans="1:3"', ''), sheetXml.replace(' spans="1:3"', ''));
});

test('xlsx: a cell typed into keeps its style and holds a number, a date or the text; the others stay as the file had them', () => {
  const log = [
    { kind: 'cell', y: 1, x: 0, was: 1, now: '7.5' },
    { kind: 'cell', y: 0, x: 1, was: '2023-03-15', now: '2024-01-02' },
    { kind: 'cell', y: 2, x: 1, was: '', now: 'a < b & "c"' },
    { kind: 'cell', y: 4, x: 3, was: '', now: '007' },
    { kind: 'cell', y: 2, x: 0, was: 2, now: '' },
  ];
  const out = viewers.writeSheet(sheetXml, log, [false, false, true]);
  const cells = cellsOf(out);
  assert.equal(cells['1/0'].raw, '7.5'); assert.equal(cells['1/0'].type, null);
  assert.equal(cells['0/1'].raw, '45293', 'a date, as the count of days its style shows as one'); assert.equal(cells['0/1'].style, 2);
  assert.equal(cells['2/1'].raw, 'a < b & "c"'); assert.equal(cells['2/1'].style, 5);
  assert.equal(cells['4/3'].raw, '007', 'a code that looks like a number stays text'); assert.equal(cells['4/3'].type, 'inlineStr');
  assert.equal(cells['2/0'], undefined, 'a cell emptied, with no style to keep, is gone');
  assert.equal(cells['0/2'].formula, 'SUM(A2:A3)'); assert.equal(cells['0/0'].type, 's');
  assert.match(out, /<dimension ref="A1:D5"\/>/);
  assert.match(out, /<row r="1" ht="20">/, 'a row keeps what it says of itself');
  assert.match(out, /<pageMargins left="0.7"\/><\/worksheet>$/, 'what comes after the cells is left');
});

test('xlsx: rows and columns put in and taken out move the cells after them; one added at the end moves nothing', () => {
  const plain = '<x:worksheet><x:sheetData><x:row r="1"><x:c r="A1"><x:v>1</x:v></x:c><x:c r="B1"><x:v>2</x:v></x:c></x:row><x:row r="2"><x:c r="A2"><x:v>3</x:v></x:c><x:c r="B2"><x:v>4</x:v></x:c></x:row></x:sheetData></x:worksheet>';
  const at = (log: unknown[]) => Object.fromEntries(Object.entries(cellsOf(viewers.writeSheet(plain, log))).map(([k, c]) => [k, (c as any).raw]));
  assert.deepEqual(at([{ kind: 'row', at: 1, add: true, cells: [] }]), { '0/0': '1', '0/1': '2', '2/0': '3', '2/1': '4' });
  assert.deepEqual(at([{ kind: 'row', at: 0, add: false, cells: [1, 2] }]), { '0/0': '3', '0/1': '4' });
  assert.deepEqual(at([{ kind: 'col', at: 0, add: true, cells: [] }, { kind: 'cell', y: 0, x: 0, was: '', now: 'n' }]), { '0/0': 'n', '0/1': '1', '0/2': '2', '1/1': '3', '1/2': '4' });
  assert.deepEqual(at([{ kind: 'col', at: 0, add: false, cells: [1, 3] }]), { '0/0': '2', '1/0': '4' });
  assert.deepEqual(at([{ kind: 'row', at: 2, add: true, end: true, cells: [] }, { kind: 'col', at: 2, add: true, end: true, cells: [] }, { kind: 'cell', y: 2, x: 2, was: '', now: '9' }]),
    { '0/0': '1', '0/1': '2', '1/0': '3', '1/1': '4', '2/2': '9' });
  assert.match(viewers.writeSheet(plain, [{ kind: 'cell', y: 0, x: 0, was: 1, now: 'a' }]), /<x:c r="A1" t="inlineStr"><x:is><x:t xml:space="preserve">a<\/x:t><\/x:is><\/x:c>/, 'in the file\'s own namespace prefix');
});

test('xlsx: what\'s pushed past a sheet\'s last row or column isn\'t written: Excel opens no file that has it', () => {
  const edge = '<worksheet><sheetData><row r="1"><c r="A1"><v>1</v></c><c r="XFD1" s="2"/></row><row r="1048576"><c r="A1048576" s="2"/></row></sheetData></worksheet>';
  const out = viewers.writeSheet(edge, [{ kind: 'row', at: 0, add: true, cells: [] }, { kind: 'col', at: 0, add: true, cells: [] }]);
  assert.deepEqual(Object.keys(cellsOf(out)), ['1/1']);
});

test('xlsx: a workbook changed has its formulas worked out again when next opened', () => {
  assert.equal(viewers.recalculated('<workbook><sheets><sheet/></sheets></workbook>'), '<workbook><sheets><sheet/></sheets><calcPr fullCalcOnLoad="1"/></workbook>');
  assert.equal(viewers.recalculated('<workbook><sheets/><definedNames><definedName/></definedNames><calcPr calcId="1"/></workbook>'), '<workbook><sheets/><definedNames><definedName/></definedNames><calcPr calcId="1" fullCalcOnLoad="1"/></workbook>');
  assert.equal(viewers.recalculated('<x:workbook><x:sheets></x:sheets><x:definedNames></x:definedNames></x:workbook>'), '<x:workbook><x:sheets></x:sheets><x:definedNames></x:definedNames><x:calcPr fullCalcOnLoad="1"/></x:workbook>');
});

// ---- Markdown ----------------------------------------------------------

test('markdown: headings both ways, paragraphs, a rule', () => {
  assert.equal(shape(md('# One\n\nTwo\n===\n\nThree\n---\n\ntext\nmore\n\n***')), 'h1 h1 h2 p hr');
  assert.equal(all(md('text\nmore'), 'p').length, 1, 'lines of a paragraph are one');
});

test('markdown: lists in lists, numbered or not', () => {
  assert.equal(shape(md('1. a\n2. b\n   - c\n     1. d\n3. e')), 'ol(li li(ul(li(ol(li)))) li)');
  assert.deepEqual(all(md('3. c\n4. d'), 'ol').map(o => o.attrs.start), [3], 'a list numbered from 3 starts at 3');
});

test('markdown: an item of several paragraphs makes the list one of paragraphs (as CommonMark has it)', () => {
  assert.equal(shape(md('- a\n- b\n\n  still b')), 'ul(li(p) li(p p))');
});

test('markdown: a task list is checkboxes, ticked where it says so, not to be clicked', () => {
  const boxes = all(md('- [x] done\n- [ ] not yet'), 'input');
  assert.deepEqual(boxes.map(b => [b.attrs.checked, b.attrs.disabled]), [[true, true], [undefined, true]]);
});

test('markdown: a table, its columns aligned as its rule says', () => {
  const table = all(md('| L | C | R |\n|:--|:-:|--:|\n| 1 | 2 | 3 |'), 'table')[0];
  assert.equal(shape(table), 'table(thead(tr(th th th)) tbody(tr(td td td)))');
  assert.deepEqual(all(table, 'th').map(th => th.attrs.style), ['text-align:left', 'text-align:center', 'text-align:right']);
  assert.equal(text(all(table, 'td')), '123');
});

test('markdown: code is shown as written, its language noted, nothing in it read as Markdown', () => {
  const [fenced, indented] = all(md('```js\nconst x = **1**; // <b>\n```\n\n    four spaces\n    *kept*'), 'pre');
  assert.equal(fenced.attrs['data-lang'], 'js');
  assert.equal(text(fenced), 'const x = **1**; // <b>');
  assert.equal(text(indented), 'four spaces\n*kept*');
  assert.equal(all([fenced, indented], 'strong').length + all([fenced, indented], 'em').length, 0);
});

test('markdown: emphasis, escapes, and underscores inside words left alone', () => {
  const p = md('**b** *i* ***both*** ~~s~~ `c` \\*not\\* a snake_case_name')[0];
  assert.equal(shape(p), 'p(strong em strong(em) s code)');
  assert.equal(text(p), 'b i both s c *not* a snake_case_name');
});

test('markdown: links by address and by name; only web and mail links are links', () => {
  const links = all(md('[a](https://a.example) [b][ref] <https://c.example> https://d.example. [bad](javascript:alert(1)) [dot](data:text/html,x)\n\n[ref]: https://b.example "B"'), 'a');
  assert.deepEqual(links.map(a => a.attrs.href), ['https://a.example', 'https://b.example', 'https://c.example', 'https://d.example']);
  assert.ok(links.every(a => a.attrs.rel === 'noopener noreferrer'), 'a link opened elsewhere can\'t reach back');
});

test('markdown: HTML in it is text, never markup', () => {
  const out = md('<script>alert(1)</script> and <img src=x onerror=alert(1)>');
  assert.equal(all(out, 'script').length + all(out, 'img').length, 0);
  assert.match(text(out), /<script>alert\(1\)<\/script>/);
});

test('markdown: a picture beside the file is fetched from its folder, and never from above the storage', () => {
  const [img, up] = all(md('![a](pics/a.png) ![b](../../../../etc/b.png)'), 'img');
  // (The file's path is as the page writes paths: percent-encoded as one piece, and so again in an address.)
  const address = (path: string) => `/serve?file=${encodeURIComponent(encodeURIComponent(path))}&target=t1`;
  assert.equal(img.attrs.src, address('notes/pics/a.png'));
  assert.equal(up.attrs.src, address('etc/b.png'));
});

test('markdown: blockquotes, in blockquotes', () => {
  assert.equal(shape(md('> a\n> b\n>\n> > c')), 'blockquote(p blockquote(p))');
});

// ---- Word's colours ----------------------------------------------------

/** How much `hex` stands out from white, as WCAG counts it. */
const contrast = (hex: string) => {
  const v = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(x => x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
  return 1.05 / (0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2] + 0.05);
};

test('word: text in any colour reads on the white page; dark colours are kept as they are', () => {
  for (const c of ['FFFFFF', 'A6A6A6', 'D9D9D9', 'FFFF00', '00B0F0', '92D050', 'FFC000']) {
    const got = viewers.readable(c);
    assert.match(got, /^#[0-9a-f]{6}$/, c);
    assert.ok(contrast(got) >= 4.5, `${c} → ${got} (${contrast(got).toFixed(2)})`);
  }
  assert.ok(contrast(viewers.readable('A6A6A6')) >= 7, 'a pale grey is body text: it is brought down further');
  for (const c of ['000000', 'C00000', '1F3864', '2F5496']) assert.equal(viewers.readable(c), '#' + c.toLowerCase());
});
