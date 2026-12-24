// Search over the whole wiki, as you type, forgiving of typos and half words.
//
// The index (wiki/search-index.js, written by site/build.mjs) is every section
// of every page: { page, title, heading, anchor, text }. A query's words must
// each be found in a section: in its heading (best), as written in its text,
// or as a near miss of one of its words. Sections are listed best first.
(() => {
  const box = document.querySelector('#wiki-search')
  if (!box || !window.WIKI_INDEX) return
  const base = box.dataset.wiki ?? ''
  const list = document.querySelector('#wiki-results')

  const sections = window.WIKI_INDEX.map(s => ({
    ...s,
    lowHeading: (s.heading + ' ' + s.title).toLowerCase(),
    lowText: s.text.toLowerCase(),
    words: [...new Set(s.text.toLowerCase().match(/[\p{L}\p{N}_.]{3,}/gu) ?? [])],
  }))

  // How well `needle`'s letters are found in `hay`, in order: more for letters
  // that follow one another and that start a word. -1: they aren't all there.
  function fuzzy(needle, hay) {
    let score = 0, at = 0, run = 0
    for (const letter of needle) {
      const found = hay.indexOf(letter, at)
      if (found < 0) return -1
      run = found === at && at > 0 ? run + 1 : 0
      score += 1 + run * 2 + (found === 0 || /[\s\-_./`]/.test(hay[found - 1]) ? 3 : 0) - Math.min(3, found - at) * 0.5
      at = found + 1
    }
    return score
  }

  // How many letters apart two words are: one for each letter put in, left out,
  // changed, or swapped with its neighbour.
  function apart(a, b) {
    let before = null, row = Array.from({ length: b.length + 1 }, (_, j) => j)
    for (let i = 1; i <= a.length; i++) {
      const next = [i]
      for (let j = 1; j <= b.length; j++) {
        next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
        if (before && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) next[j] = Math.min(next[j], before[j - 2] + 1)
      }
      before = row
      row = next
    }
    return row[b.length]
  }

  function scoreOf(section, words) {
    let total = 0
    for (const word of words) {
      const inHeading = fuzzy(word, section.lowHeading)
      const inText = section.lowText.includes(word)
      // A typo: a word of the section one letter off (two, for a long word). Only when it isn't there as written.
      const slack = word.length >= 8 ? 2 : 1
      const typo = !inText && word.length >= 4 && section.words.some(w => Math.abs(w.length - word.length) <= slack && apart(word, w) <= slack)
      const best = Math.max(inHeading >= word.length * 2 ? inHeading * 4 : -1, inText ? 8 + word.length : -1, typo ? 4 : -1)
      if (best < 0) return -1
      // (In the heading as a typo too: the section about it, before those that mention it.)
      total += best + (typo && section.lowHeading.split(/[^\p{L}\p{N}]+/u).some(w => apart(word, w) <= slack) ? 20 : 0)
    }
    return total
  }

  const escape = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  function snippet(section, words) {
    const at = Math.max(0, ...words.map(w => section.lowText.indexOf(w)).filter(i => i >= 0).slice(0, 1))
    const from = Math.max(0, at - 40)
    let text = escape((from ? '…' : '') + section.text.slice(from, from + 130).trim() + '…')
    for (const w of words) text = text.replace(new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), m => `<mark>${m}</mark>`)
    return text
  }

  let chosen = 0
  function show() {
    const words = box.value.toLowerCase().split(/\s+/).filter(Boolean)
    if (!words.length) { list.hidden = true; return }
    const found = sections.map(s => [scoreOf(s, words), s]).filter(([score]) => score >= 0).sort((a, b) => b[0] - a[0]).slice(0, 8)
    chosen = 0
    list.innerHTML = found.length
      ? found.map(([, s], n) => `<li${n === 0 ? ' class="on"' : ''}><a href="${base}${s.page}.html${s.anchor ? '#' + s.anchor : ''}"><b>${escape(s.heading)}</b><span>${escape(s.title)}</span><small>${snippet(s, words)}</small></a></li>`).join('')
      : '<li class="none">Nothing found</li>'
    list.hidden = false
  }
  const move = by => {
    const items = [...list.querySelectorAll('li:not(.none)')]
    if (!items.length) return
    chosen = (chosen + by + items.length) % items.length
    items.forEach((li, n) => li.classList.toggle('on', n === chosen))
    items[chosen].scrollIntoView({ block: 'nearest' })
  }

  box.addEventListener('input', show)
  box.addEventListener('focus', show)
  box.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); move(1) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1) }
    else if (e.key === 'Enter') { list.querySelector('li.on a')?.click() }
    else if (e.key === 'Escape') { box.blur(); list.hidden = true }
  })
  document.addEventListener('click', e => { if (!e.target.closest('.search')) list.hidden = true })
  // "/" anywhere goes to the search.
  document.addEventListener('keydown', e => {
    if (e.key === '/' && !/^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName)) { e.preventDefault(); box.focus(); box.select() }
  })
})()
