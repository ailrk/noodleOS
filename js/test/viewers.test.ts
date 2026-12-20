/*
 * Tests for how the file viewers that come with noodleOS (noodleos/data/viewers.js)
 * read what they show: CSV, the cells of a spreadsheet, zip archives, Markdown,
 * the colour of Word's text. They're run without a page: the elements a
 * viewer makes come from `window.noodleos.h`, which here makes plain objects.
 *
 * viewers.js is plain JavaScript: there are no types of its to check this file against.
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
new Function(readFileSync(new URL('../../noodleos/data/viewers.js', import.meta.url), 'utf8'))();
const viewers = page.window.noodleos.viewers;

const text = (n: Node | string | (Node | string)[]): string =>
  Array.isArray(n) ? n.map(text).join('') : typeof n === 'string' ? n : text(n.children);
/** Every element under `n` (and `n`) that is a `tag`, in order. */
const all = (n: Node | string | (Node | string)[], tag: string): Node[] =>
  Array.isArray(n) ? n.flatMap(c => all(c, tag)) : typeof n === 'string' ? [] : [...(n.tag === tag ? [n] : []), ...all(n.children, tag)];
/** What `n` is, as tags: <ul><li>…</li></ul> becomes ul(li(…)). Text is left out. */
const shape = (n: Node | string | (Node | string)[]): string =>
  Array.isArray(n) ? n.map(shape).filter(Boolean).join(' ') : typeof n === 'string' ? '' : `${n.tag}${n.children.some(c => typeof c !== 'string') ? `(${shape(n.children)})` : ''}`;
const md = (source: string) => viewers.markdown(source, { filePath: 'notes/readme.md', targetId: 't1' });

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
  assert.equal(img.attrs.src, `/serve?file=${encodeURIComponent('notes/pics/a.png')}&target=t1`);
  assert.equal(up.attrs.src, `/serve?file=${encodeURIComponent('etc/b.png')}&target=t1`);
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
