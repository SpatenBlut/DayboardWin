// Werkzeug „KI-Chat“: mit der lokalen KI (llama-server, siehe Core/LocalAi.cs)
// oder einem Cloud-Anbieter mit eigenem API-Schlüssel (Core/CloudAi.cs) chatten. Die Antwort kommt live als Stream (Ereignis „ai.chat“); unter jeder
// Antwort und rechts in der Leiste stehen die Messwerte: Tempo, Tokens,
// Denkzeit, Zeit bis zum ersten Token, Laden des Modells, belegter Kontext.
// Der Verlauf lebt nur im Speicher – nach einem Neustart beginnt ein neuer Chat.

import { api, on } from './api.js'
import { state } from './state.js'
import { $, el, relativeTime } from './util.js'
import { select } from './settings-parts.js'
import { onView, currentView, renderTiles } from './hub.js'

const chat = {
  id: null, // gespeicherter Chat (chats\<id>.json), null = noch nicht gespeichert
  created: null,
  pending: null, // laufende Antwort samt Speichern (Promise)
  messages: [], // { role, content, thinking?, stats?, error?, node? }
  current: null, // laufende Antwort (ein Eintrag aus messages) mit .live
  ai: null // letzter Stand der KI (ai.state)
}
let seq = 0
let ticker = null
let painting = false

/* ------------------------------------------------------------- format */

const num = (n, digits = 0) => Number(n || 0).toLocaleString('de-CH', { maximumFractionDigits: digits, minimumFractionDigits: digits })
const tps = (n) => num(n, n >= 100 ? 0 : 1)

function ms (value) {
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

function markdown (src) {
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

function copyButton (text, label = 'Kopieren') {
  const btn = el('button', 'ac-copy', label)
  btn.type = 'button'
  btn.addEventListener('click', async () => {
    await api.copy(text())
    btn.textContent = 'Kopiert'
    setTimeout(() => { btn.textContent = label }, 1200)
  })
  return btn
}

/* ------------------------------------------------------------ nachrichten */

function messageNode (msg) {
  const node = el('div', `ac-msg ${msg.role}`)
  msg.node = node
  msg.parts = null
  if (msg.role === 'user') node.appendChild(el('div', 'ac-bubble', msg.content))
  else paintAnswer(msg)
  return node
}

/** Die festen Teile einer Antwort – sie bleiben stehen, nur ihr Inhalt wechselt (sonst wäre nichts klickbar). */
function answerParts (msg) {
  const status = el('div', 'ac-status')
  const statusText = el('span')
  status.append(el('span', 'ac-spinner'), statusText)
  const thought = el('details', 'ac-thought')
  const summary = el('summary')
  // Selbst auf- oder zugeklappt: gilt dann statt „offen während des Denkens“.
  summary.addEventListener('click', () => { msg.thoughtOpen = !thought.open })
  const thoughtText = el('div', 'ac-thought-text')
  thought.append(summary, thoughtText)
  const text = el('div', 'ac-text')
  const error = el('div', 'ac-error')
  const meta = el('div', 'ac-meta')
  msg.node.replaceChildren(status, thought, text, error, meta)
  return { status, statusText, thought, summary, thoughtText, text, error, meta, rendered: null }
}

/** Zeichnet eine Antwort (auch während sie noch läuft) nach. */
function paintAnswer (msg) {
  const live = msg === chat.current ? msg.live : null
  const p = msg.parts ??= answerParts(msg)

  const waiting = !!live && (live.loading || (!msg.content && !msg.thinking))
  p.status.hidden = !waiting
  if (waiting) p.statusText.textContent = live.loading ? 'Modell wird geladen …' : live.started ? 'Liest den Verlauf …' : 'Wartet auf die KI …'

  p.thought.hidden = !msg.thinking
  if (msg.thinking) {
    const thinkingNow = !!live && !msg.content
    const open = msg.thoughtOpen ?? thinkingNow
    if (p.thought.open !== open) p.thought.open = open
    const time = thinkingNow ? Date.now() - live.thinkStart : msg.stats?.thinkMs ?? (live && live.thinkEnd - live.thinkStart)
    p.summary.textContent = thinkingNow ? `Denkt nach … ${ms(time)}` : `Gedacht ${ms(time)}`
    if (p.thoughtText.textContent !== msg.thinking) p.thoughtText.textContent = msg.thinking
  }

  p.text.hidden = !msg.content
  if (p.rendered !== msg.content) {
    p.text.replaceChildren(markdown(msg.content))
    p.rendered = msg.content
  }
  p.text.classList.toggle('streaming', !!live)

  p.error.hidden = !msg.error
  p.error.textContent = msg.error || ''

  const meta = metaRow(msg, live)
  p.meta.replaceWith(meta)
  p.meta = meta
}

function chip (text, title, className = '') {
  const node = el('span', `ac-chip ${className}`.trim(), text)
  if (title) node.title = title
  return node
}

/** Messwerte unter einer Antwort – live (geschätzt) oder fertig (vom Server gemessen). */
function metaRow (msg, live) {
  const row = el('div', 'ac-meta')
  if (live) {
    if (live.tokens) {
      row.appendChild(chip(`${tps(liveTps(live))} Tok./s`, 'Tempo der Antwort', 'speed'))
      row.appendChild(chip(`${num(live.tokens)} Tokens`, 'Bisher erzeugt (inkl. Denken)'))
    }
    row.appendChild(chip(ms(Date.now() - live.sentAt), 'Seit dem Absenden'))
    return row
  }
  const s = msg.stats
  if (!s) return row
  if (s.genTps) row.appendChild(chip(`${tps(s.genTps)} Tok./s`, `Erzeugen: ${num(s.genTokens)} Tokens in ${ms(s.genMs)}`, 'speed'))
  if (s.genTokens != null) row.appendChild(chip(`${num(s.genTokens)} Tokens`, 'Erzeugte Tokens (inkl. Denken)'))
  if (s.thinkMs != null) row.appendChild(chip(`Denken ${ms(s.thinkMs)}${s.thinkTokens ? ` · ${num(s.thinkTokens)} Tok.` : ''}`, 'Wie lange das Modell vor der Antwort überlegt hat', 'think'))
  if (s.ttftMs != null) row.appendChild(chip(`Erstes Token ${ms(s.ttftMs)}`, 'Zeit vom Absenden bis zum ersten Zeichen (Verlauf lesen inkl.)'))
  row.appendChild(chip(`Gesamt ${ms(s.totalMs)}`, 'Vom Absenden bis zum letzten Zeichen'))
  if (s.promptTokens != null) {
    const cached = s.cachedTokens ? ` · ${num(s.cachedTokens)} aus dem Zwischenspeicher` : ''
    row.appendChild(chip(`Gelesen ${num(s.promptTokens)} Tok.${s.promptTps ? ` · ${tps(s.promptTps)}/s` : ''}`, `Neu verarbeiteter Verlauf (Prompt)${cached}`))
  }
  if (s.loadMs != null) row.appendChild(chip(`Modell geladen ${ms(s.loadMs)}`, 'Das Modell war nicht im Speicher und wurde zuerst geladen', 'load'))
  if (s.cloud) row.appendChild(chip(s.model || 'Cloud', `Über ${s.cloud} beantwortet – Tempo inkl. Netz`))
  if (s.stopped) row.appendChild(chip('abgebrochen', null, 'warn'))
  if (s.finish === 'length') row.appendChild(chip('Kontext voll – gekürzt', 'Für längere Antworten einen neuen Chat beginnen', 'warn'))
  if (msg.content) row.appendChild(copyButton(() => msg.content))
  return row
}

/** Tempo während der Antwort: vom Server, sonst aus Tokens und Zeit seit dem ersten Token. */
function liveTps (live) {
  if (live.tps) return live.tps
  const seconds = (Date.now() - live.firstAt) / 1000
  return seconds > 0.2 ? live.tokens / seconds : 0
}

/* -------------------------------------------------------------- leiste */

function stat (label, value, title) {
  const row = el('div', 'ac-stat')
  row.append(el('span', null, label), el('strong', null, value))
  if (title) row.title = title
  return row
}

function card (title, ...children) {
  const box = el('section', 'ac-card')
  box.appendChild(el('h3', null, title))
  box.append(...children)
  return box
}

function renderSide () {
  const answers = chat.messages.filter((m) => m.role === 'assistant' && m.stats && !m.stats.error)
  const last = [...answers].reverse().find((m) => m.stats.genTokens != null)?.stats
  const live = chat.current?.live
  const sum = (key) => answers.reduce((total, m) => total + (Number(m.stats[key]) || 0), 0)

  // Grosse Zahl: laufendes Tempo, sonst das der letzten Antwort.
  const speed = live?.tokens ? liveTps(live) : last?.genTps || 0
  const hero = el('section', 'ac-card ac-hero')
  hero.append(
    el('div', 'ac-hero-value', speed ? tps(speed) : '–'),
    el('div', 'ac-hero-label', live?.tokens ? 'Tokens/s – jetzt' : last ? 'Tokens/s – letzte Antwort' : 'Tokens/s')
  )

  // Kontext: wie voll der Verlauf ist (danach muss ein neuer Chat her).
  const cloud = chat.ai?.cloud
  const ctxSize = last?.ctxSize || (cloud ? cloud.ctx : chat.ai?.loadedCtx || chat.ai?.model?.maxCtx) || 0
  const used = last?.ctxUsed || 0
  const meter = el('div', 'ac-meter')
  const fill = meter.appendChild(el('span'))
  fill.style.width = ctxSize ? `${Math.min(100, (used / ctxSize) * 100)}%` : '0%'
  meter.classList.toggle('full', !!ctxSize && used / ctxSize > 0.85)
  const context = card('Kontext', meter,
    stat('Belegt', ctxSize ? `${num(used)} / ${num(ctxSize)}` : num(used), 'Verlauf und letzte Antwort in Tokens'),
    cloud
      ? stat('Anbieter', cloud.host, `${cloud.label} – was du schreibst, geht dorthin`)
      : stat('Einstellung', chat.ai?.ctx ? `${num(chat.ai.ctx)} Tok.` : 'automatisch', 'Einstellungen → KI'))

  const session = card('Diese Unterhaltung',
    stat('Antworten', num(answers.length)),
    stat('Tokens erzeugt', num(sum('genTokens')), 'Alle Antworten zusammen, inkl. Denken'),
    stat('Tokens gelesen', num(sum('promptTokens')), 'Neu verarbeiteter Verlauf (ohne Zwischenspeicher)'),
    stat('Ø Tempo', sum('genMs') ? `${tps(sum('genTokens') / (sum('genMs') / 1000))} Tok./s` : '–'),
    stat('Denkzeit', ms(sum('thinkMs') || null)),
    stat('Rechenzeit', ms(sum('totalMs') || null), 'Vom Absenden bis zum letzten Zeichen, alle Antworten')
  )

  const parts = [hero, context, session]
  if (last) {
    parts.push(card('Letzte Antwort',
      stat('Erzeugen', `${tps(last.genTps)} Tok./s`, `${num(last.genTokens)} Tokens in ${ms(last.genMs)}`),
      ...(last.promptTps ? [stat('Verlauf lesen', `${tps(last.promptTps)} Tok./s`, `${num(last.promptTokens)} Tokens in ${ms(last.promptMs)}`)] : [stat('Verlauf neu', `${num(last.promptTokens)} Tok.`)]),
      stat('Aus Zwischenspeicher', `${num(last.cachedTokens)} Tok.`, 'Schon bekannter Verlauf muss nicht neu gelesen werden'),
      stat('Erstes Token', ms(last.ttftMs)),
      stat('Denken', last.thinkMs != null ? `${ms(last.thinkMs)} · ${num(last.thinkTokens)} Tok.` : 'aus'),
      stat('Gesamt', ms(last.totalMs)),
      ...(last.loadMs != null ? [stat('Modell laden', ms(last.loadMs))] : [])
    ))
  }
  if (!cloud) parts.push(memoryCard())
  $('ac-side').replaceChildren(...parts)

  state.chat = { answers: answers.length, tps: sum('genMs') ? sum('genTokens') / (sum('genMs') / 1000) : 0, cloud: cloud?.label || '' }
}

const gib = (mib) => mib >= 1024 ? `${num(mib / 1024, 1)} GB` : `${num(mib)} MB`

/** Wo das geladene Modell liegt: Grafikkarte (schnell) oder Arbeitsspeicher. */
function memoryCard () {
  const m = chat.ai?.memory
  const idle = chat.ai?.idleMinutes
  const unload = stat('Entladen', idle ? `nach ${idle} Min.` : 'nie', 'Ohne Nutzung – Einstellungen → KI')
  if (!m) return card('Speicher', stat('Modell', 'nicht geladen'), unload)
  const rows = []
  if (m.gpu) rows.push(stat('Grafikkarte', m.gpu.replace(/ Generation| Laptop GPU/g, ''), m.gpu))
  if (m.layersTotal) rows.push(stat('Schichten auf GPU', `${m.layers} / ${m.layersTotal}`, m.layers < m.layersTotal ? 'Der Rest läuft auf dem Prozessor – langsamer' : 'Alles auf der Grafikkarte'))
  rows.push(stat('Grafikspeicher', gib(m.gpuMiB), 'Modell, Kontext-Cache und Rechenpuffer auf der Grafikkarte'))
  rows.push(stat('Arbeitsspeicher', gib(m.ramMiB), 'Teile des Modells und Puffer im RAM'))
  if (m.kvMiB) rows.push(stat('davon Kontext-Cache', gib(m.kvMiB)))
  return card('Speicher', ...rows, unload)
}

/* ---------------------------------------------------------- einstellungen */

let optionsTimer = null

/** Anweisung und Temperatur – einmal aufgebaut, damit Eingaben beim Neuzeichnen nicht verloren gehen. */
function buildOptions () {
  const box = $('ac-options')
  const temp = el('input', 'ac-temp')
  temp.type = 'range'
  temp.min = '0'
  temp.max = '1.5'
  temp.step = '0.05'
  temp.id = 'ac-temp'
  const tempValue = el('strong', 'ac-temp-value')
  const tempRow = el('label', 'ac-stat')
  tempRow.htmlFor = 'ac-temp'
  tempRow.append(el('span', null, 'Temperatur'), tempValue)
  tempRow.title = 'Niedrig: genau und gleichbleibend. Hoch: freier und abwechslungsreicher.'

  const system = el('textarea', 'ac-system')
  system.id = 'ac-system'
  system.rows = 5
  system.spellcheck = true
  const systemWrap = el('div', 'field ac-system-field')
  systemWrap.appendChild(system)
  const reset = el('button', 'ac-copy', 'Standard')
  reset.type = 'button'
  reset.title = 'Eigene Anweisung entfernen'
  const systemHead = el('div', 'ac-stat')
  systemHead.append(el('span', null, 'Anweisung (Systemprompt)'), reset)

  box.append(el('h3', null, 'Einstellungen'), tempRow, temp, systemHead, systemWrap)

  const save = (options, delay) => {
    clearTimeout(optionsTimer)
    optionsTimer = setTimeout(() => {
      optionsTimer = null
      api.aiSetOptions(options).then((res) => { if (res?.ok === false) throw new Error(res.error) })
        .catch((err) => api.log(`ki-chat optionen FEHLER: ${err.message}`))
    }, delay)
  }
  temp.addEventListener('input', () => {
    tempValue.textContent = num(Number(temp.value), 2)
    save({ temperature: Number(temp.value) }, 300)
  })
  system.addEventListener('input', () => save({ system: system.value }, 700))
  reset.addEventListener('click', () => {
    system.value = ''
    save({ system: '' }, 0)
  })
}

/** Werte vom Host übernehmen – aber nie in ein Feld schreiben, in dem gerade getippt wird. */
function renderOptions () {
  const ai = chat.ai
  if (!ai) return
  const temp = $('ac-temp')
  if (document.activeElement !== temp && !optionsTimer) {
    temp.value = String(ai.temperature)
    document.querySelector('.ac-temp-value').textContent = num(ai.temperature, 2)
  }
  const system = $('ac-system')
  system.placeholder = ai.defaultSystem || ''
  if (document.activeElement !== system && !optionsTimer) system.value = ai.system || ''
}

/* --------------------------------------------------------------- modell */

let modelsShape = ''

function renderModel () {
  const ai = chat.ai
  const cloud = ai?.cloud
  let text = ''
  let status = 'off'
  if (ai) {
    if (cloud) {
      text = ai.busy ? 'arbeitet' : `Cloud – Texte gehen an ${cloud.host}`
      status = ai.busy ? 'busy' : 'cloud'
    } else if (ai.download) {
      const pct = ai.download.total ? ` ${Math.floor((ai.download.received / ai.download.total) * 100)} %` : ''
      text = `wird heruntergeladen${pct}`
      status = 'busy'
    } else if (!ai.runtimeReady || !ai.model?.exists) {
      text = 'fehlt (Einstellungen → KI)'
      status = 'problem'
    } else if (ai.busy) {
      text = 'arbeitet'
      status = 'busy'
    } else if (ai.loaded) {
      text = 'geladen'
      status = 'on'
    } else {
      text = 'entladen – lädt beim Senden'
    }
  }
  $('ac-model-status').textContent = text
  $('ac-dot').className = `ac-dot ${status}`
  $('ac-unload').hidden = !ai?.loaded || ai.busy || !!cloud
  $('ac-model-status').title = cloud ? 'Was du hier schreibst, geht an diesen Anbieter. Lokal bleibt es nur mit einem lokalen Modell.' : ''

  // Auswahl nur neu bauen, wenn sich die Modelle ändern – sonst flackert das Menü.
  // Lokale Modelle zuerst, dann die Cloud-Modelle („Anbieter · Modell“).
  const models = (ai?.models || []).filter((m) => m.exists)
  const remote = (ai?.providers || []).flatMap((p) => p.shown.map((id) => [`cloud:${p.id}/${id}`, `${p.name} · ${id}`]))
  const strata = ai?.strata?.found ? `Strata · Qwen3.8 ${ai.strata.label}` : ''
  const current = cloud ? `cloud:${cloud.id}` : ai?.engine === 'strata' ? 'strata' : ai?.model?.path || ''
  const shape = JSON.stringify([models.map((m) => m.path), ai?.model?.path, remote, current, ai?.engine, strata])
  if (shape !== modelsShape) {
    modelsShape = shape
    const options = models.map((m) => [m.path, m.name])
    if (ai?.model && ai.engine !== 'strata' && !models.some((m) => m.active)) options.unshift([ai.model.path, ai.model.name || 'Kein Modell'])
    if (strata) options.push(['strata', strata])
    options.push(...remote)
    const pick = select('ac-model', options.length ? options : [['', 'Kein Modell']], current)
    pick.querySelector('select').addEventListener('change', async (e) => {
      const value = e.target.value
      try {
        let res
        if (value.startsWith('cloud:')) res = await api.aiChatModel(value.slice(6))
        else if (value === 'strata') {
          if (chat.ai?.cloud) res = await api.aiChatModel('')
          if (res?.ok !== false && chat.ai?.engine !== 'strata') res = await api.aiSetEngine('strata')
        } else {
          if (chat.ai?.cloud) res = await api.aiChatModel('')
          // aiSelect wählt bei Strata zugleich llama.cpp als Engine.
          if (res?.ok !== false && (value !== chat.ai?.model?.path || chat.ai?.engine === 'strata')) res = await api.aiSelect(value)
        }
        if (res?.ok === false) throw new Error(res.error)
      } catch (err) {
        api.log(`ki-chat modell wählen FEHLER: ${err.message}`)
      }
    })
    $('ac-model-pick').replaceChildren(pick)
  }
  const btn = document.querySelector('#ac-model-pick .select-btn')
  if (btn) btn.disabled = !!chat.current
}

/* ----------------------------------------------------------------- chats */

const LAST_KEY = 'chat.last'
let chats = [] // Liste aus ai.chatList (ohne Nachrichten)

async function loadList () {
  try {
    const res = await api.aiChatList()
    if (res.ok === false) throw new Error(res.error)
    chats = res.chats || []
  } catch (err) {
    api.log(`ki-chat liste FEHLER: ${err.message}`)
  }
  renderList()
}

function renderList () {
  const list = $('ac-chats')
  if (!chats.length) {
    list.replaceChildren(el('div', 'ac-chats-empty', 'Noch keine gespeicherten Chats.'))
    return
  }
  list.replaceChildren(...chats.map((c) => {
    const row = el('div', `ac-chat${c.id === chat.id ? ' active' : ''}`)
    row.tabIndex = 0
    const text = el('div', 'ac-chat-text')
    const when = Date.parse(c.updated)
    text.append(el('span', 'ac-chat-title', c.title || 'Ohne Titel'), el('span', 'ac-chat-meta', when ? relativeTime(new Date(when)) : ''))
    const remove = el('button', 'ac-chat-remove', '×')
    remove.type = 'button'
    remove.title = 'Chat löschen'
    remove.addEventListener('click', async (e) => {
      e.stopPropagation()
      if (!remove.classList.contains('confirm')) {
        remove.classList.add('confirm')
        remove.textContent = 'Löschen?'
        return
      }
      try {
        await api.aiChatDelete(c.id)
      } catch (err) {
        api.log(`ki-chat löschen FEHLER: ${err.message}`)
      }
      if (c.id === chat.id) await newChat()
      loadList()
    })
    remove.addEventListener('blur', () => {
      remove.classList.remove('confirm')
      remove.textContent = '×'
    })
    row.append(text, remove)
    const open = () => openChat(c.id)
    row.addEventListener('click', open)
    row.addEventListener('keydown', (e) => { if (e.key === 'Enter') open() })
    return row
  }))
}

/** Für die Datei: nur das Nötige, ohne DOM und Live-Werte. */
function stored (m) {
  const out = { role: m.role, content: m.content }
  if (m.thinking) out.thinking = m.thinking
  if (m.stats) out.stats = m.stats
  if (m.error) out.error = m.error
  return out
}

async function saveChat () {
  if (!chat.messages.length) return
  const now = new Date().toISOString()
  chat.id ??= `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  chat.created ??= now
  const first = chat.messages.find((m) => m.role === 'user')?.content || ''
  const title = first.replace(/\s+/g, ' ').trim()
  try {
    const res = await api.aiChatSave({
      id: chat.id,
      title: title.length > 70 ? `${title.slice(0, 68)}…` : title,
      created: chat.created,
      updated: now,
      model: chat.ai?.cloud?.label || chat.ai?.model?.name || '',
      messages: chat.messages.map(stored)
    })
    if (res?.ok === false) throw new Error(res.error)
    try { localStorage.setItem(LAST_KEY, chat.id) } catch { /* nur Komfort */ }
  } catch (err) {
    api.log(`ki-chat speichern FEHLER: ${err.message}`)
  }
  loadList()
}

/** Laufende Antwort abbrechen und warten, bis sie fertig gespeichert ist. */
async function settle () {
  if (!chat.pending) return
  stop()
  await chat.pending
}

async function openChat (id) {
  if (id === chat.id && !chat.current) return
  await settle()
  try {
    const res = await api.aiChatGet(id)
    if (res.ok === false) throw new Error(res.error)
    chat.id = res.chat.id
    chat.created = res.chat.created
    chat.messages = (res.chat.messages || []).map((m) => ({ ...m, content: m.content || '', thinking: m.thinking || '' }))
    try { localStorage.setItem(LAST_KEY, chat.id) } catch { /* nur Komfort */ }
  } catch (err) {
    api.log(`ki-chat öffnen FEHLER: ${err.message}`)
    try { localStorage.removeItem(LAST_KEY) } catch { /* nur Komfort */ }
    return
  }
  renderLog()
  renderSide()
  renderList()
  if (currentView() === 'chat') $('ac-input').focus()
}

/* -------------------------------------------------------------- ablauf */

function renderLog () {
  const log = $('ac-log')
  if (!chat.messages.length) {
    const cloud = chat.ai?.cloud
    log.replaceChildren(el('div', 'ac-empty', cloud ? `Neue Unterhaltung – über ${cloud.label}. Was du schreibst, geht an ${cloud.host}.` : 'Neue Unterhaltung – läuft lokal auf diesem PC.'))
    return
  }
  log.replaceChildren(...chat.messages.map(messageNode))
  log.scrollTop = log.scrollHeight
}

const nearBottom = (log) => log.scrollHeight - log.scrollTop - log.clientHeight < 80

/** Höchstens einmal pro Bild neu zeichnen – Tokens kommen schneller als Bilder. */
function schedulePaint () {
  if (painting) return
  painting = true
  requestAnimationFrame(() => {
    painting = false
    const msg = chat.current
    if (!msg) return
    const log = $('ac-log')
    const stick = nearBottom(log)
    paintAnswer(msg)
    renderSide()
    if (stick) log.scrollTop = log.scrollHeight
  })
}

on('ai.chat', (e) => {
  const msg = chat.current
  if (!msg || e.id !== msg.id) return
  const live = msg.live
  if (e.type === 'loading') {
    live.loading = true
  } else if (e.type === 'delta') {
    const now = Date.now()
    live.loading = false
    live.started = true
    live.firstAt ??= now
    if (e.think) {
      live.thinkStart ??= now
      msg.thinking += e.text
    } else {
      if (live.thinkStart) live.thinkEnd ??= now
      msg.content += e.text
    }
    live.tokens = e.tokens || live.tokens + 1
    if (e.tps) live.tps = e.tps
  }
  schedulePaint()
})

on('ai.state', (ai) => {
  const switched = (chat.ai?.cloud?.id || '') !== (ai.cloud?.id || '')
  chat.ai = ai
  renderModel()
  renderOptions()
  if (!chat.current) renderSide()
  if (switched && !chat.messages.length) renderLog() // Hinweis lokal/Cloud im leeren Chat
})

function historyFor (except) {
  const list = []
  for (const m of chat.messages) {
    if (m === except) continue
    // Fehlgeschlagene Antwort samt Frage weglassen – die Rollen müssen sich abwechseln.
    if (m.role === 'assistant' && !m.content) {
      if (list.at(-1)?.role === 'user') list.pop()
      continue
    }
    list.push({ role: m.role, content: m.content })
  }
  return list
}

function setBusy (busy) {
  const btn = $('ac-send')
  btn.textContent = busy ? 'Stopp' : 'Senden'
  btn.classList.toggle('btn-primary', !busy)
  btn.classList.toggle('btn-stop', busy)
  btn.title = busy ? 'Antwort abbrechen (Esc)' : 'Senden (Enter)'
  clearInterval(ticker)
  // Laufende Zeiten (Denken, seit dem Absenden) weiterzählen, auch ohne neue Tokens.
  if (busy) ticker = setInterval(schedulePaint, 200)
  renderModel()
}

function send () {
  const input = $('ac-input')
  const text = input.value.trim()
  if (!text || chat.current) return
  input.value = ''
  autosize()
  chat.pending = answer(text).finally(() => { chat.pending = null })
}

async function answer (text) {
  const input = $('ac-input')
  const user = { role: 'user', content: text }
  const msg = { role: 'assistant', content: '', thinking: '', id: `c${Date.now()}-${++seq}`, live: { sentAt: Date.now(), tokens: 0 } }
  if (!chat.messages.length) $('ac-log').replaceChildren()
  chat.messages.push(user, msg)
  chat.current = msg
  const log = $('ac-log')
  log.append(messageNode(user), messageNode(msg))
  log.scrollTop = log.scrollHeight
  setBusy(true)
  renderSide()

  try {
    const res = await api.aiChat(msg.id, historyFor(msg), $('ac-think').checked)
    if (!res.ok) throw new Error(res.error)
    // Der Server hat das letzte Wort (Stücke könnten fehlen, wenn ein Ereignis verloren ging).
    if (res.text || !msg.content) msg.content = res.text || ''
    if (res.thinking || !msg.thinking) msg.thinking = res.thinking || ''
    // Text und Denkspur stehen schon in der Nachricht – nicht doppelt speichern.
    const stats = { ...res }
    delete stats.ok
    delete stats.text
    delete stats.thinking
    msg.stats = stats
    if (res.stopped && !msg.content) msg.error = 'Abgebrochen, bevor eine Antwort kam.'
  } catch (err) {
    msg.error = err.message
    msg.stats = { error: true }
    api.log(`ki-chat FEHLER: ${err.message}`)
  } finally {
    chat.current = null
    delete msg.live
    setBusy(false)
    if (msg.node?.isConnected) {
      const stick = nearBottom(log)
      paintAnswer(msg)
      if (stick) log.scrollTop = log.scrollHeight
    }
    renderSide()
    renderTiles()
    if (currentView() === 'chat') input.focus()
  }
  await saveChat()
}

function stop () {
  if (chat.current) api.aiChatStop().catch(() => {})
}

async function newChat () {
  await settle()
  chat.id = null
  chat.created = null
  chat.messages = []
  try { localStorage.removeItem(LAST_KEY) } catch { /* nur Komfort */ }
  renderLog()
  renderSide()
  renderList()
  $('ac-input').focus()
}

function autosize () {
  const input = $('ac-input')
  input.style.height = 'auto'
  input.style.height = `${Math.min(input.scrollHeight, 220)}px`
}

function onKey (e) {
  if (currentView() !== 'chat') return
  if (e.key === 'Escape' && chat.current) {
    e.preventDefault()
    stop()
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'l') {
    e.preventDefault()
    newChat()
  }
}

/* -------------------------------------------------------------- start */

export function initAiChat () {
  const input = $('ac-input')
  $('ac-form').addEventListener('submit', (e) => {
    e.preventDefault()
    if (chat.current) stop()
    else send()
  })
  input.addEventListener('input', autosize)
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault()
      send()
    }
  })
  $('ac-new').addEventListener('click', newChat)
  $('ac-unload').addEventListener('click', () => api.aiUnload().catch(() => {}))
  document.addEventListener('keydown', onKey)
  buildOptions()

  const refresh = () => api.aiState().then((ai) => {
    chat.ai = ai
    renderModel()
    renderOptions()
    renderSide()
    if (!chat.messages.length) renderLog()
  }).catch(() => {})
  const activate = () => {
    refresh()
    loadList()
    input.focus()
  }
  onView((v) => { if (v === 'chat') activate() })
  renderLog()
  renderSide()
  renderModel()
  refresh()
  // Zuletzt offenen Chat wieder öffnen.
  let last = null
  try { last = localStorage.getItem(LAST_KEY) } catch { /* nur Komfort */ }
  if (last) openChat(last).catch(() => {})
  if (currentView() === 'chat') activate()
}
