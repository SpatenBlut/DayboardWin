// Werkzeug „KI-Chat“: mit der lokalen KI (llama-server, siehe Core/LocalAi.cs), Claude
// (Core/ClaudeCli.cs) oder einem Cloud-Anbieter mit eigenem API-Schlüssel (Core/CloudAi.cs) chatten. Die Antwort kommt live als Stream (Ereignis „ai.chat“); unter jeder
// Antwort und rechts in der Leiste stehen die Messwerte: Tempo, Tokens,
// Denkzeit, Zeit bis zum ersten Token, Laden des Modells, belegter Kontext.
// Chats liegen als Dateien bei den Daten (chats\<id>.json), der zuletzt offene kommt nach einem Neustart wieder.
// Den HUB steuert der Chat über dieselben Endpunkte wie die Ticket-KI (Einstellungen → KI-Endpunkte):
// Der Host prüft, lokale Aktionen laufen gleich, Vorschläge erst nach dem Klick in der Karte (hub-actions.js).

import { api, on } from './api.js'
import { state } from './state.js'
import { $, el } from './util.js'
import { select } from './settings-parts.js'
import { num, tps, ms, markdown, metaRow, liveTps, stat, card } from './chat-render.js'
import { onView, currentView, renderTiles, openSettings } from './hub.js'
import { thinkPicker, renderUsage, sideToggle, readLocal, writeLocal, fitChatInput, nearBottom, newChatId, chatTitle, renderChatList } from './chat-composer.js'
import { attachments, userParts, withImages, slashMenu, sendQueue, restoreQueued, improveCommand } from './chat-input.js'
import { applyHubActions, proposalCard, visibleText, proposalOutcome, hubChips, storedProposals } from './hub-actions.js'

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
// Bilder, Befehle und Warteschlange am Textfeld (chat-input.js), aufgebaut in initAiChat.
let attach = null
let slash = null
let queue = null

const think = thinkPicker('ac-think-pick', 'chat.think', true)

/* ------------------------------------------------------------ nachrichten */

function messageNode (msg) {
  const node = el('div', `ac-msg ${msg.role}`)
  msg.node = node
  msg.parts = null
  if (msg.role === 'user') node.append(...userParts(msg))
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
  const steps = el('div', 'ac-web-steps')
  const text = el('div', 'ac-text')
  const proposals = el('div', 'ta-proposals')
  const done = el('div', 'ta-done')
  const sources = el('div', 'ta-sources')
  const error = el('div', 'ac-error')
  const meta = el('div', 'ac-meta')
  msg.node.replaceChildren(status, thought, steps, text, proposals, done, sources, error, meta)
  return { status, statusText, thought, summary, thoughtText, steps, text, proposals, done, sources, error, meta, rendered: null, stepsFor: null, sourcesFor: null, proposalsFor: null }
}

function stepLabel (step) {
  if (step.kind === 'find') return `Durchsucht: „${step.text}“`
  if (step.kind === 'search') {
    const found = step.count != null ? ` · ${step.count} Treffer` : ''
    return `Gesucht: „${step.text}“${found}`
  }
  return `${step.error ? 'Nicht gelesen' : 'Gelesen'}: ${step.text}`
}

function sourceLink (source) {
  const link = el('button', 'ta-source link', `[${source.n}] ${source.title}`)
  link.type = 'button'
  link.title = source.url
  link.addEventListener('click', () => api.aiWebOpen(source.url))
  return link
}

/** Was im Web passiert ist: jede Suchanfrage und jede gelesene Seite steht sichtbar da. */
function paintWeb (msg, live, p) {
  const steps = msg.webSteps || []
  const silent = !live && msg.stats?.web && !steps.length
  const shape = JSON.stringify([steps, silent])
  if (p.stepsFor !== shape) {
    p.stepsFor = shape
    p.steps.replaceChildren(...steps.map((step) => {
      const row = el('div', `ac-web-step${step.error ? ' problem' : ''}`, step.error ? `${stepLabel(step)} – ${step.error}` : stepLabel(step))
      if (step.url) row.title = step.url
      return row
    }))
    if (silent) p.steps.appendChild(el('div', 'ac-web-step', 'Nicht im Web gesucht – das Modell hat ohne Suche geantwortet.'))
  }
  p.steps.hidden = !steps.length && !silent
  const sources = msg.sources || []
  p.sources.hidden = !sources.length
  if (p.sourcesFor !== sources) {
    p.sourcesFor = sources
    p.sources.replaceChildren(...sources.map(sourceLink))
  }
}

/** Zeichnet eine Antwort (auch während sie noch läuft) nach. */
function paintAnswer (msg) {
  const live = msg === chat.current ? msg.live : null
  const p = msg.parts ??= answerParts(msg)
  const shown = visibleText(msg.content, live)

  const waiting = !!live && (live.loading || !!live.step || !!live.reading || (!shown && !msg.thinking))
  p.status.hidden = !waiting
  if (waiting) {
    p.statusText.textContent = live.reading ? `Liest ${live.reading} …` : live.step
      ? (live.step.kind === 'search' ? `Sucht im Web: „${live.step.text}“ …` : live.step.kind === 'find' ? `Durchsucht: „${live.step.text}“ …` : `Liest ${live.step.text} …`)
      : live.loading ? 'Modell wird geladen …' : msg.webSteps?.length ? 'Wertet die Treffer aus …' : live.started ? 'Liest den Verlauf …' : 'Wartet auf die KI …'
  }
  paintWeb(msg, live, p)

  p.thought.hidden = !msg.thinking
  if (msg.thinking) {
    const thinkingNow = !!live && !shown
    const open = msg.thoughtOpen ?? thinkingNow
    if (p.thought.open !== open) p.thought.open = open
    const time = thinkingNow ? Date.now() - live.thinkStart : msg.stats?.thinkMs ?? (live && live.thinkEnd - live.thinkStart)
    p.summary.textContent = thinkingNow ? `Denkt nach … ${ms(time)}` : `Gedacht ${ms(time)}`
    if (p.thoughtText.textContent !== msg.thinking) p.thoughtText.textContent = msg.thinking
  }

  p.text.hidden = !shown
  if (p.rendered !== shown) {
    p.text.replaceChildren(markdown(shown))
    p.rendered = shown
  }
  p.text.classList.toggle('streaming', !!live)

  // Was die KI im HUB getan oder vorgeschlagen hat.
  const proposals = msg.proposals || []
  p.proposals.hidden = !proposals.length
  if (p.proposalsFor !== msg.proposals) {
    p.proposalsFor = msg.proposals
    p.proposals.replaceChildren(...proposals.map((item) => proposalCard(item, saveChat)))
  }
  const chips = hubChips(msg)
  p.done.hidden = !chips.length
  if (chips.length) p.done.replaceChildren(...chips)

  p.error.hidden = !msg.error
  p.error.textContent = msg.error || ''

  const meta = metaRow(msg, live)
  p.meta.replaceWith(meta)
  p.meta = meta
}

/* -------------------------------------------------------------- leiste */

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
  renderUsage('ac-usage', answers, used, ctxSize)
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

  // Alles Geänderte zusammen senden: Sonst ginge eine Anweisung verloren, wenn gleich danach die Temperatur wechselt.
  let pending = {}
  const save = (options, delay) => {
    Object.assign(pending, options)
    clearTimeout(optionsTimer)
    optionsTimer = setTimeout(() => {
      optionsTimer = null
      const changes = pending
      pending = {}
      api.aiSetOptions(changes).then((res) => { if (res?.ok === false) throw new Error(res.error) })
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
  if (!temp) return // Der Chat ist noch nicht aufgebaut, z. B. beim ersten Start in den Einstellungen.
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

/** Websuche: nur für lokale Modelle, nur mit Schlüssel und nur, wenn in diesem Chat eingeschaltet. */
const webOn = () => $('ac-web').checked && !chat.ai?.cloud && !!chat.ai?.web?.configured

function renderModel () {
  const ai = chat.ai
  const cloud = ai?.cloud
  $('ac-web-wrap').hidden = !ai || !!cloud
  $('ac-web').disabled = !!chat.current
  const claude = !!cloud?.id.startsWith('claude/')
  think.render(claude, !!chat.current)
  let text = ''
  let status = 'off'
  if (ai) {
    if (claude && ai.claude?.checked && !ai.claude.ready) {
      text = ai.claude.found ? 'nicht angemeldet (Einstellungen → Verbindungen)' : 'CLI fehlt (Einstellungen → Verbindungen)'
      status = 'problem'
    } else if (cloud) {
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
  $('ac-model-status').textContent = webOn() && text ? `${text} · Suche über Brave` : text
  $('ac-dot').className = `ac-dot ${status}`
  $('ac-unload').hidden = !ai?.loaded || ai.busy || !!cloud
  $('ac-model-status').title = cloud ? 'Was du hier schreibst, geht an diesen Anbieter. Lokal bleibt es nur mit einem lokalen Modell.' : ''

  // Auswahl nur neu bauen, wenn sich die Modelle ändern – sonst flackert das Menü.
  // Lokale Modelle zuerst, dann Claude und die Cloud-Modelle („Anbieter · Modell“).
  const models = (ai?.models || []).filter((m) => m.exists)
  const remote = [
    ...(ai?.claude?.models || []).map((m) => [`cloud:${m.id}`, m.problem ? `${m.name}  !` : m.name]),
    ...(ai?.providers || []).flatMap((p) => p.shown.map((id) => [`cloud:${p.id}/${id}`, `${p.name} · ${id}`]))
  ]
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
  renderChatList('ac-chats', chats, chat.id, {
    open: openChat,
    remove: async (id) => {
      try {
        await api.aiChatDelete(id)
      } catch (err) {
        api.log(`ki-chat löschen FEHLER: ${err.message}`)
      }
      if (id === chat.id) await newChat()
      loadList()
    }
  })
}

/** Für die Datei: nur das Nötige, ohne DOM und Live-Werte. */
function stored (m) {
  const out = { role: m.role, content: m.content }
  if (m.images?.length) out.images = m.images
  if (m.paths?.length) out.paths = m.paths
  if (m.thinking) out.thinking = m.thinking
  if (m.stats) out.stats = m.stats
  if (m.error) out.error = m.error
  if (m.webSteps?.length) out.webSteps = m.webSteps
  if (m.sources?.length) out.sources = m.sources
  if (m.done?.length) out.done = m.done // schon ausgeführt – beim Öffnen wird nichts wiederholt
  if (m.reads?.length) out.reads = m.reads
  if (m.rejected?.length) out.rejected = m.rejected
  if (m.proposals?.length) out.proposals = storedProposals(m.proposals)
  return out
}

async function saveChat () {
  if (!chat.messages.length) return
  const now = new Date().toISOString()
  chat.id ??= newChatId()
  chat.created ??= now
  try {
    const res = await api.aiChatSave({
      id: chat.id,
      title: chatTitle(chat.messages),
      created: chat.created,
      updated: now,
      model: chat.ai?.cloud?.label || chat.ai?.model?.name || '',
      web: $('ac-web').checked,
      messages: chat.messages.map(stored)
    })
    if (res?.ok === false) throw new Error(res.error)
    writeLocal(LAST_KEY, chat.id)
  } catch (err) {
    api.log(`ki-chat speichern FEHLER: ${err.message}`)
  }
  loadList()
}

/** Laufende Antwort abbrechen und warten, bis sie fertig gespeichert ist. Was noch wartete, gehört zum alten Chat und geht nicht mehr hinaus. */
async function settle () {
  queue?.drain()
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
    $('ac-web').checked = !!res.chat.web
    renderModel()
    writeLocal(LAST_KEY, chat.id)
  } catch (err) {
    api.log(`ki-chat öffnen FEHLER: ${err.message}`)
    writeLocal(LAST_KEY, null)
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
    log.replaceChildren(el('div', 'ac-empty', cloud
      ? `Neue Unterhaltung – über ${cloud.label}. Was du schreibst, geht an ${cloud.host}.`
      : webOn()
        ? 'Neue Unterhaltung – das Modell läuft lokal, Suchanfragen gehen an Brave, und gelesene Webseiten sehen deine Adresse. Vertrauliches gehört nicht in diesen Chat.'
        : 'Neue Unterhaltung – läuft lokal auf diesem PC.'))
    return
  }
  log.replaceChildren(...chat.messages.map(messageNode))
  log.scrollTop = log.scrollHeight
}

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
  } else if (e.type === 'round') {
    // Die KI liest im HUB nach und schreibt danach weiter: bisherigen Text ohne Aktionsblock behalten.
    const written = visibleText(msg.content, true).trimEnd()
    msg.content = written ? `${written}\n\n` : ''
    live.reading = (e.reads || []).join(', ') || 'HUB-Daten'
  } else if (e.type === 'web') {
    live.loading = false
    msg.content = '' // Text vor einem Werkzeug-Aufruf ist noch nicht die Antwort
    msg.webSteps ??= []
    if (e.running) {
      msg.webSteps.push(e.step)
      live.step = e.step
    } else {
      if (e.index >= 0) msg.webSteps[e.index] = e.step
      live.step = null
    }
  } else if (e.type === 'delta') {
    const now = Date.now()
    live.loading = false
    live.step = null
    live.reading = ''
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
    // Was aus den Karten wurde, gehört zur Antwort – sonst schlägt die KI Erledigtes nochmals vor.
    const outcome = m.role === 'assistant' ? proposalOutcome(m) : ''
    // Fehlgeschlagene Antwort samt Frage weglassen – die Rollen müssen sich abwechseln.
    if (m.role === 'assistant' && !m.content && !outcome) {
      if (list.at(-1)?.role === 'user') list.pop()
      continue
    }
    list.push(withImages(m, outcome ? [m.content, outcome].filter(Boolean).join('\n\n') : undefined))
  }
  return list
}

function setBusy (busy) {
  const btn = $('ac-send')
  btn.textContent = busy ? 'Stop' : 'Senden'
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
  // Nur ein Name aus der Liste ist ein Befehl; alles andere mit „/“ geht als Nachricht an die KI.
  const command = attach.count() ? null : slash.parse(text)
  if (command) {
    input.value = ''
    autosize()
    command.cmd.run(command.rest)
    return
  }
  if (!text && !attach.count()) return
  input.value = ''
  autosize()
  submit({ text, images: attach.take(), paths: attach.takePaths() })
}

/** Senden, oder einreihen, solange die KI noch antwortet. */
function submit (item) {
  if (chat.current || chat.pending) {
    queue.push(item)
    return
  }
  chat.pending = answer(item.text, item.images, item.paths).finally(() => {
    chat.pending = null
    if (queue.size()) submit(queue.shift())
  })
}

/** Die Befehle hinter „/“. Sie laufen im HUB; nur /verbessern schickt den Text danach wie eine gewöhnliche Frage an das Modell. */
const COMMANDS = [
  { name: 'neu', hint: 'Neuen Chat beginnen', run: () => newChat() },
  {
    name: 'web',
    hint: 'Websuche für diesen Chat ein- oder ausschalten (nur lokale Modelle)',
    run () {
      const box = $('ac-web')
      if (box.disabled || $('ac-web-wrap').hidden) return
      box.checked = !box.checked
      box.dispatchEvent(new Event('change'))
    }
  },
  { name: 'entladen', hint: 'Lokales Modell aus dem Speicher nehmen', run: () => api.aiUnload().catch(() => {}) },
  improveCommand(submit),
  { name: 'bild', hint: 'Bild auswählen und anhängen', run: () => attach.pick() },
  { name: 'datei', hint: 'Dateien anhängen', run: () => attach.pickPaths('file') },
  { name: 'ordner', hint: 'Ordner anhängen (ganze Ordner liest nur Claude)', run: () => attach.pickPaths('folder') }
]

async function answer (text, images = [], paths = []) {
  const input = $('ac-input')
  const user = { role: 'user', content: text, ...(images.length ? { images } : {}), ...(paths?.length ? { paths } : {}) }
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
    const res = await api.aiChat(msg.id, historyFor(msg), think.on(), webOn(), think.effort())
    if (!res.ok) throw new Error(res.error)
    if (res.webSteps) msg.webSteps = res.webSteps
    msg.sources = res.sources || []
    msg.reads = res.reads || []
    if (!res.stopped) {
      // Vom Host geprüft: lokale Aktionen jetzt, Vorschläge als Karte; vault hat der Host schon geschrieben.
      msg.done = [...await applyHubActions(res.actions, 'chat'), ...(res.vault || [])]
      msg.proposals = res.proposals || []
      msg.rejected = res.rejected || []
    }
    // Der Server hat das letzte Wort (Stücke könnten fehlen, wenn ein Ereignis verloren ging).
    if (res.text || !msg.content) msg.content = res.text || ''
    if (res.thinking || !msg.thinking) msg.thinking = res.thinking || ''
    // Text und Denkspur stehen schon in der Nachricht – nicht doppelt speichern.
    const stats = { ...res }
    delete stats.ok
    delete stats.text
    delete stats.thinking
    delete stats.webSteps
    delete stats.sources
    for (const k of ['actions', 'proposals', 'vault', 'reads', 'rejected']) delete stats[k]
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

/** Stop durch dich (Knopf oder Esc): Was noch wartete, kommt zurück ins Textfeld. */
function userStop () {
  restoreQueued(queue, attach, $('ac-input'))
  stop()
}

async function newChat () {
  await settle()
  chat.id = null
  chat.created = null
  chat.messages = []
  $('ac-web').checked = false // gilt je Chat, ein neuer beginnt ohne Internet
  renderModel()
  writeLocal(LAST_KEY, null)
  renderLog()
  renderSide()
  renderList()
  $('ac-input').focus()
}

const autosize = () => fitChatInput($('ac-input'))

/* Desktop-Fenster: desktop-tools.js kann den Chat in ein Desktop-Fenster umhängen
   (Klasse „in-desktop“ an #ai-chat). Tastenkürzel gelten dann, solange der Fokus
   im Fenster liegt. */
const keyHere = (e) => currentView() === 'chat' || (e.target instanceof Element && !!e.target.closest('#ai-chat.in-desktop'))
let embedActivate = null

/** Für desktop-tools.js: laden wie beim Öffnen der Vollansicht, aber ohne Ansichtswechsel und ohne den Fokus zu holen. */
export function activateChatEmbedded () {
  embedActivate?.()
}

function onKey (e) {
  if (!keyHere(e)) return
  if (e.key === 'Escape' && chat.current) {
    e.preventDefault()
    userStop()
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'l') {
    e.preventDefault()
    newChat()
  }
}

/* -------------------------------------------------------------- start */

export function initAiChat () {
  const input = $('ac-input')
  const form = $('ac-form')
  queue = sendQueue(form)
  attach = attachments(form, input, { paths: true })
  slash = slashMenu(form, input, () => COMMANDS)
  form.addEventListener('submit', (e) => {
    e.preventDefault()
    if (chat.current) userStop()
    else send()
  })
  input.addEventListener('input', autosize)
  input.addEventListener('keydown', (e) => {
    if (slash.onKey(e)) return
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault()
      send()
    }
  })
  $('ac-new').addEventListener('click', newChat)
  $('ac-unload').addEventListener('click', () => api.aiUnload().catch(() => {}))
  $('ac-web').addEventListener('change', (e) => {
    // Ohne Schlüssel geht es nicht – direkt dorthin, wo man ihn einträgt.
    if (e.target.checked && !chat.ai?.web?.configured) {
      e.target.checked = false
      openSettings('connections')
      setTimeout(() => {
        const key = document.querySelector('[data-keep="webkey"]')
        key?.scrollIntoView({ block: 'center' })
        key?.focus()
      }, 300)
      return
    }
    renderModel()
    if (!chat.messages.length) renderLog()
  })
  document.addEventListener('keydown', onKey)
  buildOptions()
  sideToggle('ac-side-toggle', $('ac-side-panel'), 'chat.sideCollapsed')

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
  embedActivate = () => {
    refresh()
    loadList()
  }
  renderLog()
  renderSide()
  renderModel()
  refresh()
  // Zuletzt offenen Chat wieder öffnen.
  const last = readLocal(LAST_KEY)
  if (last) openChat(last).catch(() => {})
  if (currentView() === 'chat') activate()
}
