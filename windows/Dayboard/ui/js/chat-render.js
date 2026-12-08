// Bausteine für Chat-Ansichten (KI-Chat und Ticket-KI): Zahlen, Markdown,
// Messwerte unter einer Antwort, Karten in der Seitenleiste.

import { api } from './api.js'
import { el } from './util.js'
import { t, locale } from './i18n.js'

/* ------------------------------------------------------------- format */

export const num = (n, digits = 0) => Number(n || 0).toLocaleString(locale(), { maximumFractionDigits: digits, minimumFractionDigits: digits })
export const tps = (n) => num(n, n >= 100 ? 0 : 1)

export function ms (value) {
  if (value == null || !Number.isFinite(value)) return '–'
  if (value < 1000) return `${Math.round(value)} ms`
  if (value < 60_000) return `${num(value / 1000, 1)} s`
  const s = Math.round(value / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} min`
}

/* ------------------------------------------------------------ markdown */

// Kleiner Markdown-Leser für die Antworten – baut nur DOM-Knoten mit
// textContent, nie innerHTML (die Antwort ist fremder Text).
const LIST = /^\s*([-*+]|\d+[.)])\s+/
const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/

function isBlockStart (line, next) {
  return /^\s*```/.test(line) || /^#{1,4}\s/.test(line) || LIST.test(line) || /^\s*>/.test(line) ||
    /^\s*(---|\*\*\*)\s*$/.test(line) || (line.includes('|') && TABLE_SEP.test(next || ''))
}

const cells = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim())

export function markdown (src) {
  const frag = document.createDocumentFragment()
  const lines = src.replace(/\r/g, '').split('\n')
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    const fence = line.match(/^\s*```\s*([\w+#.-]*)/)
    if (fence) {
      const code = []
      i++
      while (i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i++])
      i++
      frag.appendChild(codeBlock(code.join('\n'), fence[1]))
      continue
    }
    const heading = line.match(/^(#{1,4})\s+(.*)/)
    if (heading) {
      frag.appendChild(inline(el(`h${heading[1].length + 2}`), heading[2]))
      i++
      continue
    }
    if (LIST.test(line)) {
      const first = line.match(/^\s*(\d+)[.)]/)
      const list = el(first ? 'ol' : 'ul')
      if (first && first[1] !== '1') list.start = Number(first[1])
      while (i < lines.length && LIST.test(lines[i])) {
        list.appendChild(inline(el('li'), lines[i].replace(LIST, '')))
        i++
      }
      frag.appendChild(list)
      continue
    }
    if (/^\s*>/.test(line)) {
      const quote = []
      while (i < lines.length && /^\s*>/.test(lines[i])) quote.push(lines[i++].replace(/^\s*>\s?/, ''))
      frag.appendChild(inline(el('blockquote'), quote.join('\n')))
      continue
    }
    if (/^\s*(---|\*\*\*)\s*$/.test(line)) {
      frag.appendChild(el('hr'))
      i++
      continue
    }
    if (line.includes('|') && TABLE_SEP.test(lines[i + 1] || '')) {
      const table = el('table')
      const head = el('tr')
      for (const c of cells(line)) head.appendChild(inline(el('th'), c))
      table.appendChild(el('thead')).appendChild(head)
      const body = table.appendChild(el('tbody'))
      i += 2
      while (i < lines.length && lines[i].includes('|')) {
        const row = el('tr')
        for (const c of cells(lines[i])) row.appendChild(inline(el('td'), c))
        body.appendChild(row)
        i++
      }
      const wrap = el('div', 'ac-table')
      wrap.appendChild(table)
      frag.appendChild(wrap)
      continue
    }
    if (!line.trim()) {
      i++
      continue
    }
    const para = []
    while (i < lines.length && lines[i].trim() && !(para.length && isBlockStart(lines[i], lines[i + 1]))) para.push(lines[i++])
    frag.appendChild(inline(el('p'), para.join('\n')))
  }
  return frag
}

const INLINE = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*|__[^_\n]+__)|(\*[^*\s][^*\n]*\*)|\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g

function inline (node, text) {
  let last = 0
  for (const m of text.matchAll(INLINE)) {
    if (m.index > last) node.append(text.slice(last, m.index))
    if (m[1]) node.appendChild(el('code', null, m[1].slice(1, -1)))
    else if (m[2]) node.appendChild(inline(el('strong'), m[2].slice(2, -2)))
    else if (m[3]) node.appendChild(inline(el('em'), m[3].slice(1, -1)))
    else {
      const link = el('a', null, m[4])
      link.href = m[5]
      link.title = m[5]
      link.addEventListener('click', (e) => {
        e.preventDefault()
        api.openInBrowser(m[5])
      })
      node.appendChild(link)
    }
    last = m.index + m[0].length
  }
  if (last < text.length) node.append(text.slice(last))
  return node
}

function codeBlock (code, lang) {
  const pre = el('pre', 'ac-code')
  const head = el('div', 'ac-code-head')
  head.appendChild(el('span', null, lang || 'code'))
  head.appendChild(copyButton(() => code))
  pre.append(head, el('code', null, code))
  return pre
}

function copyButton (text, label = t('Kopieren')) {
  const btn = el('button', 'ac-copy', label)
  btn.type = 'button'
  btn.addEventListener('click', async () => {
    await api.copy(text())
    btn.textContent = t('Kopiert')
    setTimeout(() => { btn.textContent = label }, 1200)
  })
  return btn
}

/* ------------------------------------------------------------ messwerte */

export function chip (text, title, className = '') {
  const node = el('span', `ac-chip ${className}`.trim(), text)
  if (title) node.title = title
  return node
}

/** Messwerte unter einer Antwort – live (geschätzt) oder fertig (vom Server gemessen). */
export function metaRow (msg, live) {
  const row = el('div', 'ac-meta')
  if (live) {
    if (live.tokens) {
      row.appendChild(chip(t('{n} Tok./s', { n: tps(liveTps(live)) }), t('Tempo der Antwort'), 'speed'))
      row.appendChild(chip(t('{n} Tokens', { n: num(live.tokens) }), t('Bisher erzeugt (inkl. Denken)')))
    }
    row.appendChild(chip(ms(Date.now() - live.sentAt), t('Seit dem Absenden')))
    return row
  }
  const s = msg.stats
  if (!s) return row
  if (s.genTps) row.appendChild(chip(t('{n} Tok./s', { n: tps(s.genTps) }), t('Erzeugen: {n} Tokens in {time}', { n: num(s.genTokens), time: ms(s.genMs) }), 'speed'))
  if (s.genTokens != null) row.appendChild(chip(t('{n} Tokens', { n: num(s.genTokens) }), t('Erzeugte Tokens (inkl. Denken)')))
  if (s.thinkMs != null) row.appendChild(chip(`${t('Denken {time}', { time: ms(s.thinkMs) })}${s.thinkTokens ? ` · ${t('{n} Tok.', { n: num(s.thinkTokens) })}` : ''}`, t('Wie lange das Modell vor der Antwort überlegt hat'), 'think'))
  if (s.ttftMs != null) row.appendChild(chip(t('Erstes Token {time}', { time: ms(s.ttftMs) }), t('Zeit vom Absenden bis zum ersten Zeichen (Verlauf lesen inkl.)')))
  if (s.totalMs != null) row.appendChild(chip(t('Gesamt {time}', { time: ms(s.totalMs) }), t('Vom Absenden bis zum letzten Zeichen')))
  if (s.bridge) row.appendChild(chip(t('Claude · von Hand'), t('Im Claude-Chat deines Firmenkontos beantwortet und hier eingefügt')))
  if (s.promptTokens != null) {
    const cached = s.cachedTokens ? ` · ${t('{n} aus dem Zwischenspeicher', { n: num(s.cachedTokens) })}` : ''
    row.appendChild(chip(`${t('Gelesen {n} Tok.', { n: num(s.promptTokens) })}${s.promptTps ? ` · ${tps(s.promptTps)}/s` : ''}`, `${t('Neu verarbeiteter Verlauf (Prompt)')}${cached}`))
  }
  if (s.loadMs != null) row.appendChild(chip(t('Modell geladen {time}', { time: ms(s.loadMs) }), t('Das Modell war nicht im Speicher und wurde zuerst geladen'), 'load'))
  if (s.cloud) row.appendChild(chip(s.model || 'Cloud', t('Über {provider} beantwortet – Tempo inkl. Netz', { provider: s.cloud })))
  if (s.stopped) row.appendChild(chip(t('abgebrochen'), null, 'warn'))
  if (s.finish === 'length') row.appendChild(chip(t('Kontext voll – gekürzt'), t('Für längere Antworten einen neuen Chat beginnen'), 'warn'))
  if (msg.content) row.appendChild(copyButton(() => msg.content))
  return row
}

/** Tempo während der Antwort: vom Server, sonst aus Tokens und Zeit seit dem ersten Token. */
export function liveTps (live) {
  if (live.tps) return live.tps
  const seconds = (Date.now() - live.firstAt) / 1000
  return seconds > 0.2 ? live.tokens / seconds : 0
}

/* --------------------------------------------------------------- leiste */

export function stat (label, value, title) {
  const row = el('div', 'ac-stat')
  row.append(el('span', null, label), el('strong', null, value))
  if (title) row.title = title
  return row
}

export function card (title, ...children) {
  const box = el('section', 'ac-card')
  box.appendChild(el('h3', null, title))
  box.append(...children)
  return box
}
