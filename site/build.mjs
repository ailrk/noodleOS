// Builds the website into _site/: the front page (site/index.html) and the
// wiki, which is the pages of doc/ and the changelog, each written out as
// HTML with the list of pages beside it.
//
//   node site/build.mjs        (or: just site)
//
// Nothing is installed for this: the Markdown is read by site/markdown.mjs.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { render, slug } from './markdown.mjs'

const root = new URL('..', import.meta.url).pathname
const out = join(root, '_site')
const repo = 'https://github.com/ailrk/noodleOS'

// The wiki's pages, in the order they're listed: the address, the file, the name in the list.
const pages = [
  ['start',           'site/start.md',           'Getting started'],
  ['concepts',        'doc/concepts.md',         'How it works'],
  ['storage',         'doc/storage.md',          'Storage'],
  ['login',           'doc/login.md',            'Login and users'],
  ['desktop',         'doc/desktop.md',          'The desktop'],
  ['plugins',         'doc/plugins.md',          'JavaScript plugins'],
  ['docker',          'doc/docker.md',           'Docker'],
  ['nix',             'doc/nix.md',              'Nix and NixOS'],
  ['backend-plugins', 'doc/backend-plugins.md',  'Writing a storage plugin'],
  ['development',     'doc/development.md',      'Development'],
  ['changelog',       'CHANGELOG.md',            'Changelog'],
]
const pageOf = new Map(pages.map(([name, file]) => [file, name]))

// Where a link written in `file` (for reading on GitHub) leads on the site.
function linkFrom(file) {
  const folder = file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : ''
  return href => {
    if (/^(https?:|mailto:|#)/.test(href)) return href
    const [path, anchor] = href.split('#')
    const parts = []
    for (const part of [...folder.split('/'), ...path.split('/')].filter(Boolean)) part === '..' ? parts.pop() : part !== '.' && parts.push(part)
    const target = parts.join('/')
    const hash = anchor ? '#' + anchor : ''
    if (pageOf.has(target)) return pageOf.get(target) + '.html' + hash
    if (target === 'README.md') return '../index.html'
    return `${repo}/blob/master/${target}${hash}`
  }
}

const frame = readFileSync(join(root, 'site/wiki.html'), 'utf8')
const fill = (template, values) => template.replace(/\{\{(\w+)\}\}/g, (_, key) => values[key] ?? '')

rmSync(out, { recursive: true, force: true })
mkdirSync(join(out, 'wiki'), { recursive: true })
cpSync(join(root, 'site/assets'), join(out, 'assets'), { recursive: true })
cpSync(join(root, 'doc/noodleos-chan.png'), join(out, 'assets/noodleos-chan.png'))
writeFileSync(join(out, 'index.html'), readFileSync(join(root, 'site/index.html'), 'utf8'))
writeFileSync(join(out, '.nojekyll'), '')

// What the wiki's search looks through: every section of every page, as plain text.
const index = []
function sectionsOf(name, title, text) {
  let section = null, fenced = false
  for (const line of text.split('\n')) {
    if (/^ *```/.test(line)) { fenced = !fenced; continue }
    const heading = !fenced && line.match(/^(#{1,3}) +(.*)$/)
    if (heading) {
      const words = heading[2].replace(/`/g, '').trim()
      section = { page: name, title, heading: words, anchor: heading[1].length === 1 ? '' : slug(words), text: '' }
      index.push(section)
    } else if (section) {
      // (As it reads, without what Markdown marks it up with.)
      section.text += line.replace(/<[^>]+>/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[`*|]/g, ' ').replace(/\s+/g, ' ').trim() + ' '
    }
  }
}

for (const [name, file, title] of pages) {
  const source = readFileSync(join(root, file), 'utf8')
  sectionsOf(name, title, source)
  const { html, headings } = render(source, linkFrom(file))
  const nav = pages.map(([other, , label]) => {
    const sections = other === name
      ? `<ul>${headings.filter(h => h.level === 2).map(h => `<li><a href="#${h.id}">${h.text}</a></li>`).join('')}</ul>`
      : ''
    return `<li${other === name ? ' class="here"' : ''}><a href="${other}.html">${label}</a>${sections}</li>`
  }).join('\n')
  const at = pages.findIndex(([other]) => other === name)
  const turn = (page, way) => page ? `<a class="${way}" href="${page[0]}.html">${page[2]}</a>` : '<span></span>'
  writeFileSync(join(out, 'wiki', name + '.html'), fill(frame, {
    title, nav, content: html,
    source: `${repo}/blob/master/${file}`,
    previous: turn(pages[at - 1], 'previous'), next: turn(pages[at + 1], 'next'),
  }))
}
writeFileSync(join(out, 'wiki/search-index.js'), 'window.WIKI_INDEX = ' + JSON.stringify(index.filter(s => s.text.trim() || s.anchor)))
writeFileSync(join(out, 'wiki/index.html'), '<!doctype html><meta http-equiv="refresh" content="0; url=start.html"><a href="start.html">Getting started</a>')
console.log(`${pages.length} wiki pages (${index.length} sections to search) and the front page, in ${out}`)
