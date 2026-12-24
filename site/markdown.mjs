// Markdown to HTML, for the pages of doc/: what those pages use and no more
// (headings, paragraphs, lists, fenced code, tables, quotes; in a line: code,
// bold, italic, links, pictures, and HTML left as it is).
//
//   render(text, link) -> { html, headings: [{ level, text, id }] }
//
// `link` is given each link's address and gives the one to write.

const escape = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// A heading's anchor, as GitHub names it (so links written for there work here).
export const slug = text => text.trim().toLowerCase().replace(/[^\p{L}\p{N}\- _]/gu, '').replace(/ /g, '-')

// What's inside a line. Code is set aside first, so nothing in it is read as markup.
function inline(text, link) {
  const kept = []
  const keep = html => `\u0000${kept.push(html) - 1}\u0000`
  let s = text
    .replace(/`([^`]+)`/g, (_, code) => keep(`<code>${escape(code)}</code>`))
    .replace(/<(https?:[^>\s]+)>/g, (_, url) => keep(`<a href="${url}">${escape(url)}</a>`))
    .replace(/<\/?[a-z][^>]*>/gi, tag => keep(tag))
  s = escape(s)
    .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, src) => `<img src="${link(src)}" alt="${alt}">`)
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, words, href) => `<a href="${link(href)}">${words}</a>`)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^\w*])\*([^*\s][^*]*)\*(?![\w*])/g, '$1<em>$2</em>')
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => kept[i])
}

const indentOf = line => line.match(/^ */)[0].length
const listItem = line => line.match(/^( *)([-*]|\d+\.) +(.*)$/)

export function render(text, link = href => href) {
  const headings = []

  function blocks(lines) {
    const out = []
    let i = 0
    while (i < lines.length) {
      const line = lines[i]
      if (!line.trim()) { i++; continue }

      const fence = line.match(/^ *```(\w*)/)
      if (fence) {
        const code = []
        for (i++; i < lines.length && !/^ *```/.test(lines[i]); i++) code.push(lines[i])
        i++
        const cut = Math.min(...code.filter(l => l.trim()).map(indentOf), indentOf(line))
        out.push(`<pre${fence[1] ? ` data-lang="${fence[1]}"` : ''}><code>${escape(code.map(l => l.slice(cut)).join('\n'))}</code></pre>`)
        continue
      }

      const heading = line.match(/^(#{1,6}) +(.*)$/)
      if (heading) {
        const level = heading[1].length, words = heading[2].trim()
        const id = slug(words.replace(/`/g, ''))
        headings.push({ level, text: words.replace(/`/g, ''), id })
        out.push(`<h${level} id="${id}"><a class="anchor" href="#${id}">${inline(words, link)}</a></h${level}>`)
        i++
        continue
      }

      if (/^\|/.test(line) && /^\|[ :|-]+\|?$/.test(lines[i + 1] ?? '')) {
        const cells = row => row.replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(c => inline(c.trim().replace(/\\\|/g, '|'), link))
        const head = cells(line)
        const rows = []
        for (i += 2; i < lines.length && /^\|/.test(lines[i]); i++) rows.push(cells(lines[i]))
        const titled = head.some(Boolean)
        out.push('<div class="table"><table>'
          + (titled ? `<thead><tr>${head.map(c => `<th>${c}</th>`).join('')}</tr></thead>` : '')
          + `<tbody>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`)
        continue
      }

      if (/^> ?/.test(line)) {
        const quoted = []
        for (; i < lines.length && /^> ?/.test(lines[i]); i++) quoted.push(lines[i].replace(/^> ?/, ''))
        out.push(`<blockquote>${blocks(quoted)}</blockquote>`)
        continue
      }

      const first = listItem(line)
      if (first) {
        const ordered = /\d/.test(first[2]), base = first[1].length
        const items = []
        while (i < lines.length) {
          const item = listItem(lines[i])
          if (!item || item[1].length !== base) break
          // An item is its line and what's indented under it.
          const inside = [item[3]]
          const under = base + item[2].length + 1
          for (i++; i < lines.length; i++) {
            if (!lines[i].trim()) {
              if (lines[i + 1] !== undefined && lines[i + 1].trim() && indentOf(lines[i + 1]) > base) { inside.push(''); continue }
              break
            }
            if (indentOf(lines[i]) <= base) break
            inside.push(lines[i].slice(Math.min(under, indentOf(lines[i]))))
          }
          const html = blocks(inside)
          items.push(`<li>${inside.includes('') || /<(pre|ul|ol)/.test(html) ? html : html.replace(/^<p>|<\/p>$/g, '')}</li>`)
          while (i < lines.length && !lines[i].trim()) i++
        }
        out.push(`<${ordered ? 'ol' : 'ul'}>${items.join('')}</${ordered ? 'ol' : 'ul'}>`)
        continue
      }

      if (/^<(p|div|img|details|table)\b/i.test(line.trim())) {
        const raw = []
        for (; i < lines.length && lines[i].trim(); i++) raw.push(lines[i])
        out.push(raw.join('\n'))
        continue
      }

      const paragraph = []
      for (; i < lines.length && lines[i].trim() && !/^ *```|^#{1,6} |^> ?/.test(lines[i]) && !listItem(lines[i]); i++) paragraph.push(lines[i].trim())
      out.push(`<p>${inline(paragraph.join('\n'), link)}</p>`)
    }
    return out.join('\n')
  }

  return { html: blocks(text.replace(/\r/g, '').split('\n')), headings }
}
