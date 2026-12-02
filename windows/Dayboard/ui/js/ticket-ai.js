// Werkzeug „Ticket-KI“: Chat über Tickets und Firmendokumentation, mit der lokalen KI
// oder Claude (Core/TicketAi.cs). Die Cloud-Anbieter des KI-Chats gibt es hier nicht.
//
// Feste Grenze: An die KI geht eine Frage nur lokal oder an Claude, wenn Claude hier gewählt ist.
// „Für Claude kopieren“ legt Text nur in die Zwischenablage, einfügen tut der Mensch.
// Aus einer Antwort wird nur umgesetzt, was der Host geprüft hat: Lokale Einträge (actions)
// direkt über applyAction, alles andere (proposals) erst nach einem Klick in der Karte.

import { createTicketPane, makeSplitter } from './ticket-detail.js'
import { api, on } from './api.js'
import { state, setEntry, addNote, saveTodos, newTodo, statusDef, dataChanged, ensureDefaults, configSaved, markRead } from './state.js'
import { applyAppearance } from './appearance.js'
import { $, el, relativeTime } from './util.js'
import { select } from './settings-parts.js'
import { onView, currentView, currentTab, showView, renderTiles, openSettings } from './hub.js'
import { num, markdown, metaRow, stat, card, chip } from './chat-render.js'
import { thinkPicker, renderUsage, sideToggle, readLocal, writeLocal, fitChatInput, nearBottom, newChatId, chatTitle, renderChatList } from './chat-composer.js'
import { attachments, userParts, withImages, slashMenu, sendQueue, restoreQueued, improveCommand } from './chat-input.js'

const chat = {
  id: null, // gespeicherter Chat (ticket-ai\chats\<id>.json), null = noch nicht gespeichert
  created: null,
  pending: null,
  messages: [], // { role, content, thinking?, stats?, error?, sources?, done?, node? }
  current: null,
  ai: null,
  ticket: '', // angehängtes Ticket
  question: null // Lernfrage der KI, zu der dieser Chat gehört: { todo, ticket, text, answered? }
}
let seq = 0
let ticker = null
let painting = false
// Bilder, Befehle und Warteschlange am Textfeld (chat-input.js), aufgebaut in initTicketAi.
let attach = null
let slash = null
let queue = null

const LAST_KEY = 'ticketai.last'
const CLAUDE_URL = 'https://claude.ai/new'
const think = thinkPicker('ta-think-pick', 'ticketai.think', false)

// Offene Brücke zu Claude: { question, prompt, sources, parts, run }. Bleibt nur im Speicher, bis die Antwort da ist.
let bridge = null

/* ------------------------------------------------------- aktionen (lokal) */

/**
 * Die einzigen Dinge, die eine Antwort auslösen kann. Liefert den Text für die
 * Anzeige unter der Antwort. Was hier nicht steht, passiert nicht.
 */
function applyAction (action) {
  const now = new Date().toISOString()
  switch (action.type) {
    case 'note':
      // Notebook-Anträge haben eine Checkliste statt Notizen.
      return addNote(action.ticket, action.text, 'ai') ? `Notiz bei ${action.ticket}` : `Keine Notiz bei ${action.ticket} (Checkliste)`
    case 'summary':
      setEntry(action.ticket, { aiSummary: action.text, aiSummaryAt: now })
      return `Zusammenfassung bei ${action.ticket}`
    case 'status': {
      const changes = action.clear
        ? { status: null, auto: null }
        : { status: action.status, auto: { ai: true, reason: action.reason || '', at: now } }
      // Den neuesten Kommentar hat die KI schon gelesen – die Automatik soll ihn nicht nochmals umstellen.
      const seen = state.issues.find((i) => i.key === action.ticket)?.lastComment?.id
      if (seen) changes.autoSeen = seen
      setEntry(action.ticket, changes)
      return `Status „${action.label || statusDef(action.status)?.label || action.status}“ bei ${action.ticket}`
    }
    case 'todo':
      state.todos.unshift(newTodo(action.text))
      saveTodos()
      return `Todo „${action.text.length > 40 ? `${action.text.slice(0, 38)}…` : action.text}“`
    default:
      return null
  }
}

/** Geprüfte Aktionen ausführen. Liefert die Texte für die Anzeige unter der Antwort. */
function applyActions (actions) {
  const done = (actions || []).map((action) => {
    try {
      return applyAction(action)
    } catch (err) {
      api.log(`ticket-ki aktion FEHLER: ${err.message}`)
      return null
    }
  }).filter(Boolean)
  if (done.length) dataChanged()
  return done
}

/* ------------------------------------------------------ bestätigen im chat */

/** Neuer Stand nach einer bestätigten Einstellung: übernehmen, damit die Oberfläche nichts Altes zurückschreibt. */
async function adoptEffects (res) {
  if (res.config) {
    await configSaved()
    state.config = ensureDefaults(res.config)
    applyAppearance(state.config)
    dataChanged()
  }
  if (typeof res.autostart === 'boolean') await api.setAutostart(res.autostart)
}

async function confirmProposal (msg, p) {
  p.running = true
  p.problem = ''
  repaintProposal(msg, p)
  try {
    const res = await api.ticketAiConfirm(p.id, p.editable ? { text: p.text, public: !!p.public } : {})
    if (res.ok === false) throw new Error(res.error)
    p.state = 'done'
    p.result = res.done || 'Erledigt'
    await adoptEffects(res)
  } catch (err) {
    p.problem = err.message
    api.log(`ticket-ki bestätigen FEHLER: ${err.message}`)
  }
  p.running = false
  repaintProposal(msg, p)
  await saveChat()
}

async function declineProposal (msg, p) {
  p.state = 'declined'
  repaintProposal(msg, p)
  api.ticketAiDecline(p.id).catch((err) => api.log(`ticket-ki ablehnen FEHLER: ${err.message}`))
  await saveChat()
}

// Die Karte ersetzt sich selbst: Massgebend ist immer der zuletzt gezeichnete Knoten (cardNodes).
const cardNodes = new WeakMap()

function repaintProposal (msg, p) {
  const node = cardNodes.get(p)
  if (!node) return
  const focused = document.activeElement === node.querySelector('textarea')
  const next = proposalCard(msg, p)
  node.replaceWith(next)
  if (focused) next.querySelector('textarea')?.focus()
}

/** Die Karte zu einem Vorschlag: Erst der Klick hier führt ihn aus. Text und Sichtbarkeit lassen sich vorher ändern. */
function proposalCard (msg, p) {
  const comment = p.type === 'comment'
  const toCustomer = comment && !!p.public
  const node = el('div', `ta-proposal${p.danger || toCustomer ? ' danger' : ''}${p.state ? ' settled' : ''}`)
  cardNodes.set(p, node)
  node.appendChild(el('strong', 'ta-proposal-title', comment ? `${toCustomer ? 'Antwort an den Kunden' : 'Interner Kommentar'} in ${p.ticket}` : p.title))
  if (p.detail) node.appendChild(el('div', 'ta-proposal-detail', p.detail))

  if (p.state) {
    if (p.text) node.appendChild(el('div', 'ta-proposal-text', p.text))
    node.appendChild(el('div', 'ta-proposal-result', p.state === 'done' ? `✓ ${p.result}` : 'Abgelehnt, nichts geändert'))
    return node
  }

  const area = p.editable ? el('textarea') : null
  if (area) {
    area.value = p.text || ''
    area.rows = Math.min(14, Math.max(3, (p.text || '').split('\n').length + 1))
    area.setAttribute('aria-label', comment ? 'Text der Antwort' : 'Text des Prompts')
    area.disabled = !!p.running
    area.addEventListener('input', () => { p.text = area.value })
    node.appendChild(area)
  }

  if (comment) {
    const label = el('label', 'ta-proposal-public')
    const box = el('input')
    box.type = 'checkbox'
    box.checked = toCustomer
    box.disabled = !!p.running
    box.addEventListener('change', () => {
      p.public = box.checked
      repaintProposal(msg, p)
    })
    label.append(box, el('span', null, 'Für den Kunden sichtbar (er bekommt eine Mail)'))
    node.appendChild(label)
  }

  if (p.problem) node.appendChild(el('div', 'ta-proposal-problem', p.problem))

  const yes = el('button', `btn ${p.danger || toCustomer ? 'btn-stop' : 'btn-primary'}`,
    p.running ? 'Läuft …' : comment ? (toCustomer ? 'An Kunde senden' : 'Intern speichern') : p.confirm || 'Ausführen')
  yes.type = 'button'
  yes.disabled = !!p.running
  yes.addEventListener('click', () => {
    if (comment && !(p.text || '').trim()) {
      p.problem = 'Der Text ist leer.'
      repaintProposal(msg, p)
      return
    }
    confirmProposal(msg, p)
  })
  const no = el('button', 'btn btn-ghost', 'Ablehnen')
  no.type = 'button'
  no.disabled = !!p.running
  no.addEventListener('click', () => declineProposal(msg, p))
  const row = el('div', 'ta-proposal-actions')
  row.append(yes, no)
  node.appendChild(row)
  return node
}

/* ------------------------------------------------------------ nachrichten */

function messageNode (msg) {
  const node = el('div', `ac-msg ${msg.role}`)
  msg.node = node
  msg.parts = null
  if (msg.role === 'user') node.append(...userParts(msg))
  else paintAnswer(msg)
  return node
}

function answerParts (msg) {
  const status = el('div', 'ac-status')
  const statusText = el('span')
  status.append(el('span', 'ac-spinner'), statusText)
  const thought = el('details', 'ac-thought')
  const summary = el('summary')
  summary.addEventListener('click', () => { msg.thoughtOpen = !thought.open })
  const thoughtText = el('div', 'ac-thought-text')
  thought.append(summary, thoughtText)
  const text = el('div', 'ac-text')
  const proposals = el('div', 'ta-proposals')
  const done = el('div', 'ta-done')
  const sources = el('div', 'ta-sources')
  const error = el('div', 'ac-error')
  const meta = el('div', 'ac-meta')
  msg.node.replaceChildren(status, thought, text, proposals, done, sources, error, meta)
  return { status, statusText, thought, summary, thoughtText, text, proposals, done, sources, error, meta, rendered: null, sourcesFor: null, proposalsFor: null }
}

/** Während des Streamens den Aktionsblock nicht zeigen – am Ende streicht ihn der Host ganz. */
const visibleText = (text, live) => live
  ? text.split(/```(?:hub|json\s*\[?\s*\{\s*"type")/)[0].replace(/\n?`{1,3}(h(u(b(-[a-z]*)?)?)?)?\s*$/, '')
  : text

function sourceLink (source) {
  const label = `[${source.n}] ${source.title}`
  if (!source.url) return el('span', 'ta-source', label)
  const link = el('button', 'ta-source link', label)
  link.type = 'button'
  link.title = `${source.heading ? `${source.heading} – ` : ''}in Confluence öffnen`
  link.addEventListener('click', () => api.openInBrowser(source.url))
  return link
}

function paintAnswer (msg) {
  const live = msg === chat.current ? msg.live : null
  const p = msg.parts ??= answerParts(msg)
  const shown = visibleText(msg.content, live)

  const waiting = !!live && (live.loading || live.reading || (!shown && !msg.thinking))
  p.status.hidden = !waiting
  if (waiting) p.statusText.textContent = live.reading ? `Liest ${live.reading} …` : live.loading ? 'Modell wird geladen …' : live.started ? 'Schreibt …' : 'Sucht in Tickets und Dokumentation …'

  p.thought.hidden = !msg.thinking
  if (msg.thinking) {
    const thinkingNow = !!live && !shown
    const open = msg.thoughtOpen ?? thinkingNow
    if (p.thought.open !== open) p.thought.open = open
    p.summary.textContent = thinkingNow ? 'Denkt nach …' : 'Gedanken'
    if (p.thoughtText.textContent !== msg.thinking) p.thoughtText.textContent = msg.thinking
  }

  p.text.hidden = !shown
  if (p.rendered !== shown) {
    p.text.replaceChildren(markdown(shown))
    p.rendered = shown
  }

  const proposals = msg.proposals || []
  p.proposals.hidden = !proposals.length
  if (p.proposalsFor !== msg.proposals) {
    p.proposalsFor = msg.proposals
    p.proposals.replaceChildren(...proposals.map((item) => proposalCard(msg, item)))
  }

  const chips = [
    ...(msg.done || []).map((text) => chip(`✓ ${text}`, 'Lokal gespeichert', 'ta-applied')),
    ...(msg.reads || []).map((text) => chip(`Gelesen: ${text}`, 'Die KI hat das für diese Antwort nachgelesen', 'ta-read')),
    ...(msg.rejected || []).map((text) => chip(`Nicht möglich: ${text}`, 'Der HUB hat diese Aktion verworfen', 'ta-rejected'))
  ]
  p.done.hidden = !chips.length
  if (chips.length) p.done.replaceChildren(...chips)

  const sources = msg.sources || []
  p.sources.hidden = !sources.length
  if (p.sourcesFor !== sources) {
    p.sourcesFor = sources
    p.sources.replaceChildren(...sources.map(sourceLink))
  }

  p.error.hidden = !msg.error
  p.error.textContent = msg.error || ''

  const meta = metaRow(msg, live)
  p.meta.replaceWith(meta)
  p.meta = meta
}

/* -------------------------------------------------------------- leiste */

function renderKnowledge () {
  const k = state.knowledge
  const rows = []
  if (k?.vaultEnabled) {
    rows.push(stat('Notizen im Vault', num(k.vaultPages), `${k.vaultPath}\nDeine Ordner liest die KI nur. Im Ordner AI schreibt sie selbst, und unter AI\\tickets liegen die Verläufe deiner Tickets.`))
    const open = el('button', 'btn btn-ghost ta-action', 'Ordner der KI öffnen')
    open.type = 'button'
    open.title = 'Der Ordner AI im Vault: Gedächtnis (memory.md), Ticket-Verläufe und eigene Notizen der KI'
    open.addEventListener('click', () => api.ticketAiVaultOpen('ai').catch(() => {}))
    rows.push(open)
  }
  if (k?.vaultError) rows.push(el('p', 'ta-hint problem', k.vaultError))
  if (!k?.configured && !k?.pages) {
    rows.push(el('p', 'ta-hint', 'Confluence ist noch nicht verbunden. Die Dokumentation wird nur gelesen und bleibt als Kopie auf diesem PC.'))
    const setup = el('button', 'btn btn-ghost ta-action', 'Confluence einrichten')
    setup.type = 'button'
    setup.addEventListener('click', () => openSettings('connections'))
    rows.push(setup)
    return card('Dokumentation', ...rows)
  }
  rows.push(stat('Seiten in Confluence', num(k.pages)), stat('Abschnitte', num(k.chunks), 'So fein durchsucht die KI die Dokumentation'))
  const when = Date.parse(k.lastSync || '')
  rows.push(stat('Stand', when ? relativeTime(new Date(when)) : 'noch nie'))
  if (k.running) {
    const meter = el('div', 'ac-meter')
    meter.appendChild(el('span')).style.width = k.total ? `${Math.min(100, (k.done / k.total) * 100)}%` : '0%'
    rows.push(meter, el('p', 'ta-hint', `${k.phase || 'Abgleich'} … ${k.total ? `${num(k.done)} / ${num(k.total)}` : num(k.done)}`))
    const cancel = el('button', 'btn btn-ghost ta-action', 'Abbrechen')
    cancel.type = 'button'
    cancel.addEventListener('click', () => api.ticketAiSyncCancel().catch(() => {}))
    rows.push(cancel)
  } else {
    if (k.error) rows.push(el('p', 'ta-hint problem', k.error))
    const sync = el('button', 'btn btn-ghost ta-action', 'Jetzt abgleichen')
    sync.type = 'button'
    sync.title = 'Nur geänderte Seiten werden neu geladen. Automatisch alle 6 Stunden.'
    sync.addEventListener('click', async () => {
      const res = await api.ticketAiSync().catch((err) => ({ ok: false, error: err.message }))
      if (res.ok === false) {
        state.knowledge = { ...state.knowledge, error: res.error }
        renderSide()
      }
    })
    rows.push(sync)
  }
  return card('Dokumentation', ...rows)
}

function renderSide () {
  const parts = [renderKnowledge()]

  const last = [...chat.messages].reverse().find((m) => m.role === 'assistant' && m.stats && !m.stats.error)?.stats
  const ctxSize = last?.ctxSize || (chat.ai?.ticketClaude ? 0 : chat.ai?.loadedCtx || chat.ai?.model?.maxCtx) || 0
  renderUsage('ta-usage', chat.messages.filter((m) => m.role === 'assistant' && m.stats && !m.stats.error), last?.ctxUsed || 0, ctxSize)
  if (last?.ctxUsed) {
    const meter = el('div', 'ac-meter')
    meter.appendChild(el('span')).style.width = ctxSize ? `${Math.min(100, (last.ctxUsed / ctxSize) * 100)}%` : '0%'
    meter.classList.toggle('full', !!ctxSize && last.ctxUsed / ctxSize > 0.85)
    parts.push(card('Kontext', meter, stat('Belegt', ctxSize ? `${num(last.ctxUsed)} / ${num(ctxSize)}` : num(last.ctxUsed), 'Tickets, Dokumentation, Verlauf und Antwort in Tokens')))
  }

  const boundary = el('ul', 'ta-rules')
  const sending = chat.ai?.ticketClaude
    ? ['Mit „Senden“ gehen Frage, Tickets, Dokumentation und passende Obsidian-Notizen an Claude, dazu alles, was sie nachliest.']
    : ['Mit „Senden“ entstehen Antworten nur auf diesem PC.', 'Zu Claude kommt etwas nur, wenn du es dort selbst einfügst.']
  for (const text of [
    ...sending,
    'Sie liest selbst: Tickets, Dokumentation, System-Prompts, Einstellungen, Modelle und Computerdaten.',
    'Antworten im Ticket, Einstellungen, Prompts und Modelle laufen erst nach deiner Bestätigung im Chat.',
    'Notizen, eigener Status, Zusammenfassungen und Todos setzt sie direkt, wenn du sie darum bittest.',
    'Im Vault liest sie alles. Schreiben, ändern und löschen kann sie nur im Ordner AI, dort ohne zu fragen.',
    'Zugangsdaten und Server-Adressen kann sie weder sehen noch ändern.'
  ]) {
    boundary.appendChild(el('li', null, text))
  }
  parts.push(card('Grenzen', boundary))
  $('ta-side').replaceChildren(...parts)
}

/* --------------------------------------------------------------- modell */

let modelsShape = ''

function renderModel () {
  const ai = chat.ai
  const claude = ai?.ticketClaude
  think.render(!!claude, !!chat.current)
  // Mit Claude im Menü braucht es den Umweg über die Zwischenablage nur, solange die Anmeldung fehlt.
  $('ta-claude').hidden = !!claude && !!ai.claude?.ready
  let text = ''
  let status = 'off'
  if (ai) {
    if (claude) {
      if (ai.claude?.checked && !ai.claude.ready) {
        text = ai.claude.found ? 'nicht angemeldet (Einstellungen → Verbindungen)' : 'CLI fehlt (Einstellungen → Verbindungen)'
        status = 'problem'
      } else {
        text = ai.busy ? 'arbeitet' : 'Texte gehen an Anthropic'
        status = ai.busy ? 'busy' : 'cloud'
      }
    } else if (ai.engine === 'strata' ? !ai.strata?.found : ai.download ? false : !ai.runtimeReady || !ai.model?.exists) {
      text = 'fehlt (Einstellungen → KI)'
      status = 'problem'
    } else if (ai.download) {
      text = 'wird heruntergeladen'
      status = 'busy'
    } else if (ai.busy) {
      text = 'arbeitet'
      status = 'busy'
    } else if (ai.loaded) {
      text = 'geladen – nur lokal'
      status = 'on'
    } else {
      text = 'lädt beim Senden – nur lokal'
    }
  }
  $('ta-model-status').textContent = text
  $('ta-dot').className = `ac-dot ${status}`

  // Lokale Modelle und Claude: die Cloud-Anbieter des KI-Chats stehen hier bewusst nicht zur Wahl.
  const models = (ai?.models || []).filter((m) => m.exists)
  const strata = ai?.strata?.found ? `Strata · Qwen3.8 ${ai.strata.label}` : ''
  const claudeModels = (ai?.claude?.models || []).map((m) => [m.id, m.problem ? `${m.name}  !` : m.name])
  const current = claude ? claude.id : ai?.engine === 'strata' ? 'strata' : ai?.model?.path || ''
  const shape = JSON.stringify([models.map((m) => m.path), ai?.model?.path, current, strata, claudeModels])
  if (shape !== modelsShape) {
    modelsShape = shape
    const options = models.map((m) => [m.path, m.name])
    if (ai?.model && ai.engine !== 'strata' && !models.some((m) => m.path === ai.model.path)) options.unshift([ai.model.path, ai.model.name || 'Kein Modell'])
    if (strata) options.push(['strata', strata])
    options.push(...claudeModels)
    const pick = select('ta-model', options.length ? options : [['', 'Kein Modell']], current)
    pick.querySelector('select').addEventListener('change', async (e) => {
      const value = e.target.value
      try {
        let res
        if (value.startsWith('claude/')) res = await api.aiTicketModel(value)
        else {
          if (chat.ai?.ticketClaude) res = await api.aiTicketModel('')
          if (res?.ok !== false) res = value === 'strata' ? await api.aiSetEngine('strata') : await api.aiSelect(value)
        }
        if (res?.ok === false) throw new Error(res.error)
      } catch (err) {
        api.log(`ticket-ki modell wählen FEHLER: ${err.message}`)
      }
    })
    $('ta-model-pick').replaceChildren(pick)
  }
  const btn = document.querySelector('#ta-model-pick .select-btn')
  if (btn) btn.disabled = !!chat.current
}

/* --------------------------------------------------------------- ticket */

let ticketShape = ''

/** Zeile über dem Verlauf: welches Ticket die KI gerade mitliest. */
function renderAttached () {
  const box = $('ta-attached')
  const issues = state.issues || []
  const shape = JSON.stringify([issues.map((i) => [i.key, i.summary]), chat.ticket])
  if (shape !== ticketShape) {
    ticketShape = shape
    const options = issues.map((i) => [i.key, `${i.key} · ${i.summary}`])
    if (chat.ticket && !issues.some((i) => i.key === chat.ticket)) options.unshift([chat.ticket, chat.ticket])
    options.unshift(['', 'Kein Ticket angehängt'])
    const pick = select('ta-ticket', options, chat.ticket)
    pick.querySelector('select').addEventListener('change', (e) => {
      chat.ticket = e.target.value
      renderAttached()
      $('ta-input').focus()
    })
    const field = el('div', 'field ta-ticket-field')
    field.title = 'Dieses Ticket liest die KI mit. Nummern in deiner Frage liest sie zusätzlich.'
    field.appendChild(pick)
    box.replaceChildren(field)
    box.hidden = false
  }
  const btn = box.querySelector('.select-btn')
  if (btn) btn.disabled = !!chat.current || !!bridge
  syncTicketPane()
}

/* ------------------------------------------------------- ticket daneben */

// Mit Ticket: Chat links, Ticket rechts (wie im Werkzeug „Tickets“). Ohne Ticket: Chat in voller Breite.
let ticketPane = null
// Über den HUB geöffnet: erst die KI allein. Von einem Ticket oder einer Lernfrage aus: gleich mit Ticket.
let openingWithTicket = false

function syncTicketPane () {
  if (!ticketPane) return
  if (!chat.ticket) {
    if (ticketPane.key) ticketPane.close()
    return
  }
  if (ticketPane.key === chat.ticket) return
  const issue = (state.issues || []).find((i) => i.key === chat.ticket) || null
  if (markRead(issue)) dataChanged()
  ticketPane.open(chat.ticket, issue)
}

/* Desktop-Fenster: desktop-tools.js kann die Ticket-KI in ein Desktop-Fenster
   umhängen (Klasse „in-desktop“ an #ticket-ai). Ist dieses Fenster zu sehen,
   öffnet sie dort statt als Vollansicht; Tastenkürzel gelten, solange der Fokus
   im Fenster liegt. */

/** Steckt die Ticket-KI in einem Desktop-Fenster, das gerade zu sehen ist? */
const onDesktop = () => !!$('ticket-ai')?.classList.contains('in-desktop') && currentView() === 'hub' && currentTab() === 'desktop'
const keyHere = (e) => currentView() === 'ticket-ai' || (e.target instanceof Element && !!e.target.closest('#ticket-ai.in-desktop'))
let embedActivate = null

/** Im sichtbaren Desktop-Fenster bleiben – desktop-tools.js holt das Fenster nach vorne. */
function revealOnDesktop () {
  if (!onDesktop()) return false
  $('ticket-ai').dispatchEvent(new CustomEvent('desktop-tool-reveal', { bubbles: true }))
  return true
}

/** Für desktop-tools.js: laden wie beim Öffnen der Vollansicht, aber ohne Ansichtswechsel und ohne den Fokus zu holen. */
export function activateTicketAiEmbedded () {
  embedActivate?.()
}

/** Für desktop-tools.js: aus dem Fenster in die Vollansicht – der Chat bleibt samt angehängtem Ticket (kein „neuer Chat“ wie über die HUB-Kachel). */
export function showTicketAiFull () {
  openingWithTicket = true
  showView('ticket-ai')
}

/** Von aussen (Ticket-Detail): Werkzeug öffnen, Ticket anhängen – in einem neuen Chat, falls das Thema wechselt. */
export async function openInTicketAi (key) {
  if (chat.messages.length && chat.ticket !== key) await newChat()
  chat.ticket = key
  if (!revealOnDesktop()) {
    openingWithTicket = true
    showView('ticket-ai')
  }
  renderAttached()
  $('ta-input').focus()
}

/* ----------------------------------------------------------------- chats */

let chats = []

async function loadList () {
  try {
    const res = await api.ticketAiChatList()
    if (res.ok === false) throw new Error(res.error)
    chats = res.chats || []
  } catch (err) {
    api.log(`ticket-ki liste FEHLER: ${err.message}`)
  }
  renderList()
}

function renderList () {
  renderChatList('ta-chats', chats, chat.id, {
    open: openChat,
    remove: async (id) => {
      try {
        await api.ticketAiChatDelete(id)
      } catch (err) {
        api.log(`ticket-ki löschen FEHLER: ${err.message}`)
      }
      if (id === chat.id) await newChat()
      loadList()
    }
  })
}

function stored (m) {
  const out = { role: m.role, content: m.content }
  if (m.thinking) out.thinking = m.thinking
  if (m.stats) out.stats = m.stats
  if (m.error) out.error = m.error
  if (m.local) out.local = true
  if (m.question) out.question = m.question
  if (m.images?.length) out.images = m.images
  if (m.paths?.length) out.paths = m.paths
  if (m.sources?.length) out.sources = m.sources
  if (m.done?.length) out.done = m.done // schon ausgeführt – beim Öffnen wird nichts wiederholt
  if (m.reads?.length) out.reads = m.reads
  if (m.rejected?.length) out.rejected = m.rejected
  if (m.proposals?.length) out.proposals = m.proposals.map(({ running, problem, ...p }) => p)
  return out
}

async function saveChat () {
  if (!chat.messages.length) return
  const now = new Date().toISOString()
  chat.id ??= newChatId()
  chat.created ??= now
  try {
    const res = await api.ticketAiChatSave({
      id: chat.id,
      title: chatTitle(chat.messages) || (chat.question ? `Frage zu ${chat.question.ticket}` : ''),
      created: chat.created,
      updated: now,
      ticket: chat.ticket,
      messages: chat.messages.map(stored)
    })
    if (res?.ok === false) throw new Error(res.error)
    writeLocal(LAST_KEY, chat.id)
  } catch (err) {
    api.log(`ticket-ki speichern FEHLER: ${err.message}`)
  }
  loadList()
}

/** Laufende Antwort abbrechen und warten, bis sie gespeichert ist. Was noch wartete, gehört zum alten Chat und geht nicht mehr hinaus. */
async function settle () {
  queue?.drain()
  if (!chat.pending) return
  stop()
  await chat.pending
}

async function openChat (id) {
  if (id === chat.id && !chat.current) return
  closeBridge()
  await settle()
  try {
    const res = await api.ticketAiChatGet(id)
    if (res.ok === false) throw new Error(res.error)
    chat.id = res.chat.id
    chat.created = res.chat.created
    chat.ticket = res.chat.ticket || ''
    chat.messages = (res.chat.messages || []).map((m) => ({ ...m, content: m.content || '', thinking: m.thinking || '' }))
    chat.question = chat.messages[0]?.question || null
    writeLocal(LAST_KEY, chat.id)
  } catch (err) {
    api.log(`ticket-ki öffnen FEHLER: ${err.message}`)
    writeLocal(LAST_KEY, null)
    return
  }
  renderLog()
  renderSide()
  renderList()
  renderAttached()
  if (currentView() === 'ticket-ai') $('ta-input').focus()
}

/* -------------------------------------------------------------- ablauf */

function renderLog () {
  const log = $('ta-log')
  if (!chat.messages.length) {
    const empty = el('div', 'ac-empty ta-empty')
    empty.append(
      el('strong', null, 'Frag nach Tickets oder Firmenwissen.'),
      el('span', null, 'Zum Beispiel: „Wie richte ich den VPN-Zugang ein?“, „Wie voll ist mein Arbeitsspeicher?“ oder „Antworte dem Kunden im Ticket.“ Was hinausgeht oder etwas ändert, bestätigst du hier im Chat.'),
      el('span', null, 'Mit „/“ gibt es Befehle, Bilder, Dateien und Ordner kannst du hineinziehen (ganze Ordner liest nur Claude), und während einer Antwort kannst du schon weiterschreiben.'))
    log.replaceChildren(empty)
    return
  }
  log.replaceChildren(...chat.messages.map(messageNode))
  log.scrollTop = log.scrollHeight
}

function schedulePaint () {
  if (painting) return
  painting = true
  requestAnimationFrame(() => {
    painting = false
    const msg = chat.current
    if (!msg) return
    const log = $('ta-log')
    const stick = nearBottom(log)
    paintAnswer(msg)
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
    // Die KI liest etwas nach und schreibt danach weiter: bisherigen Text ohne Aktionsblock behalten.
    const written = visibleText(msg.content, true).trimEnd()
    msg.content = written ? `${written}\n\n` : ''
    live.reading = (e.reads || []).join(', ') || 'HUB-Daten'
  } else if (e.type === 'delta') {
    const now = Date.now()
    live.loading = false
    live.reading = ''
    live.started = true
    live.firstAt ??= now
    if (e.think) msg.thinking += e.text
    else msg.content += e.text
    live.tokens = e.tokens || live.tokens + 1
    if (e.tps) live.tps = e.tps
  }
  schedulePaint()
})

on('ai.state', (ai) => {
  const switched = (chat.ai?.ticketClaude?.id || '') !== (ai.ticketClaude?.id || '')
  chat.ai = ai
  renderModel()
  if (switched) renderSide() // „Feste Grenze“ hängt vom Modell ab
})

on('ticketai.knowledge', (k) => {
  state.knowledge = k
  renderModel()
  renderSide()
  renderTiles()
})

/** Was aus den Karten einer Antwort wurde: Sonst schlägt die KI Erledigtes nochmals vor oder hält Offenes für erledigt. */
const proposalOutcome = (m) => (m.proposals || []).map((p) => {
  const outcome = p.state === 'done' ? `confirmed by the user and done: ${p.result}` : p.state === 'declined' ? 'declined by the user, nothing happened' : 'still waiting for the user, nothing happened yet'
  return `[HUB: proposal "${p.title}" ${outcome}]`
}).join('\n')

function historyFor (except) {
  const list = []
  let carry = '' // die Lernfrage am Anfang eines Frage-Chats geht mit der ersten Antwort mit, damit sich die Rollen abwechseln
  for (const m of chat.messages) {
    if (m === except) continue
    const outcome = m.role === 'assistant' ? proposalOutcome(m) : ''
    if (m.local) { // Antwort des HUB auf einen Befehl, nicht der KI
      if (m.question) carry = `[Earlier you asked me this question about ${m.question.ticket}: ${m.question.text}]\n\n`
      continue
    }
    if (m.role === 'assistant' && !m.content && !outcome) {
      if (list.at(-1)?.role === 'user') list.pop()
      continue
    }
    const body = [m.content, outcome].filter(Boolean).join('\n\n')
    list.push(withImages(m, m.role === 'user' && carry ? carry + body : body))
    if (m.role === 'user') carry = ''
  }
  return list
}

function setBusy (busy) {
  const btn = $('ta-send')
  btn.textContent = busy ? 'Stop' : 'Senden'
  btn.classList.toggle('btn-primary', !busy)
  btn.classList.toggle('btn-stop', busy)
  btn.title = busy ? 'Antwort abbrechen (Esc)' : 'Senden (Enter)'
  $('ta-claude').disabled = busy
  clearInterval(ticker)
  if (busy) ticker = setInterval(schedulePaint, 200)
  renderModel()
  renderAttached()
}

function send () {
  const input = $('ta-input')
  const text = input.value.trim()
  if (bridge) return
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
    if (queue.size() && !bridge) submit(queue.shift())
  })
}

/** Frage und Antwort des HUB auf einen Befehl im Verlauf zeigen: Die KI war nicht beteiligt. */
async function localExchange (question, reply, error = '') {
  const user = { role: 'user', content: question, local: true }
  const msg = { role: 'assistant', content: reply, thinking: '', local: true, stats: { local: true }, ...(error ? { error } : {}) }
  const log = $('ta-log')
  if (!chat.messages.length) log.replaceChildren()
  chat.messages.push(user, msg)
  log.append(messageNode(user), messageNode(msg))
  log.scrollTop = log.scrollHeight
  await saveChat()
}

/** Die Befehle hinter „/“. Vorgefertigte Fragen gehen wie getippt an die KI, der Rest läuft im HUB. */
const COMMANDS = [
  { name: 'neu', hint: 'Neuen Chat beginnen', run: () => newChat() },
  {
    name: 'merken',
    arg: '<Text>',
    hint: 'Etwas ins Gedächtnis der KI schreiben (AI/memory.md)',
    async run (rest) {
      if (!rest) return
      try {
        const res = await api.ticketAiRemember(rest)
        if (res.ok === false) throw new Error(res.error)
        await localExchange(`/merken ${rest}`, `Gemerkt. Das steht jetzt in \`${res.path}\` und gilt ab der nächsten Frage.`)
        refreshKnowledge()
      } catch (err) {
        await localExchange(`/merken ${rest}`, '', err.message)
      }
    }
  },
  { name: 'gedächtnis', hint: 'Ordner der KI im Vault öffnen', run: () => api.ticketAiVaultOpen('ai').catch(() => {}) },
  { name: 'vault', hint: 'Ganzen Vault im Explorer öffnen', run: () => api.ticketAiVaultOpen().catch(() => {}) },
  { name: 'zusammenfassung', hint: 'Angehängtes Ticket zusammenfassen', run: () => submit({ text: 'Fasse das angehängte Ticket zusammen: worum es geht, was bisher passiert ist und was der nächste Schritt ist.', images: [] }) },
  {
    name: 'antwort',
    arg: '[Hinweis]',
    hint: 'Antwort an den Kunden im angehängten Ticket vorschlagen',
    run: (rest) => submit({ text: `Schlage eine Antwort an den Kunden im angehängten Ticket vor, so wie ich in ähnlichen Tickets geschrieben habe.${rest ? ` Hinweis von mir: ${rest}` : ''}`, images: [] })
  },
  { name: 'lernen', hint: 'Aus dem angehängten Ticket lernen und es notieren', run: () => submit({ text: 'Lies das angehängte Ticket und schreibe in deinen Ordner AI, was du daraus für ähnliche Tickets lernst. Ist dir unklar, was ich gemacht habe, frag mich zuerst.', images: [] }) },
  { name: 'aufgaben', hint: 'Was heute bei den offenen Tickets ansteht', run: () => submit({ text: 'Was muss ich heute bei meinen offenen Tickets tun? Das Wichtigste zuerst, je Ticket ein Satz.', images: [] }) },
  improveCommand(submit),
  { name: 'bild', hint: 'Bild auswählen und anhängen', run: () => attach.pick() },
  { name: 'datei', hint: 'Dateien anhängen', run: () => attach.pickPaths('file') },
  { name: 'ordner', hint: 'Ordner anhängen (ganze Ordner liest nur Claude)', run: () => attach.pickPaths('folder') }
]

async function answer (text, images = [], paths = []) {
  recordAnswer(text)
  const user = { role: 'user', content: text, ...(images.length ? { images } : {}), ...(paths?.length ? { paths } : {}) }
  const msg = { role: 'assistant', content: '', thinking: '', id: `t${Date.now()}-${++seq}`, live: { sentAt: Date.now(), tokens: 0 } }
  if (!chat.messages.length) $('ta-log').replaceChildren()
  chat.messages.push(user, msg)
  chat.current = msg
  const log = $('ta-log')
  log.append(messageNode(user), messageNode(msg))
  log.scrollTop = log.scrollHeight
  setBusy(true)

  try {
    const res = await api.ticketAiChat(msg.id, historyFor(msg), { ...askOptions(), think: think.on(), effort: think.effort() })
    if (!res.ok) throw new Error(res.error)
    msg.content = res.text || ''
    if (res.thinking || !msg.thinking) msg.thinking = res.thinking || ''
    msg.sources = res.sources || []
    const { ok, text: _text, thinking, sources, actions, proposals, reads, rejected, tickets, vault, ...stats } = res
    msg.stats = stats
    msg.reads = reads || []
    if (res.stopped && !msg.content) msg.error = 'Abgebrochen, bevor eine Antwort kam.'
    if (!res.stopped) {
      // vault: was die KI in ihrem Ordner AI geschrieben hat, schon vom Host ausgeführt.
      msg.done = [...applyActions(actions), ...(vault || [])]
      if (vault?.length) refreshKnowledge()
      msg.proposals = proposals || []
      msg.rejected = rejected || []
    }
  } catch (err) {
    msg.error = err.message
    msg.stats = { error: true }
    api.log(`ticket-ki FEHLER: ${err.message}`)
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
    if (currentView() === 'ticket-ai') $('ta-input').focus()
  }
  await saveChat()
}

function stop () {
  if (chat.current) api.ticketAiStop().catch(() => {})
}

/** Stop durch dich (Knopf oder Esc): Was noch wartete, kommt zurück ins Textfeld. */
function userStop () {
  restoreQueued(queue, attach, $('ta-input'))
  stop()
}

/* ---------------------------------------------------------- brücke zu claude */

const askOptions = () => ({
  ticket: chat.ticket,
  queue: (state.issues || []).map((i) => ({ key: i.key, summary: i.summary, status: i.status }))
})

const bridgeButton = (label, cls, onClick) => {
  const button = el('button', `btn ${cls}`, label)
  button.type = 'button'
  button.addEventListener('click', onClick)
  return button
}

function bridgeInfo (text, problem = false) {
  bridge.parts.info.textContent = text
  bridge.parts.info.classList.toggle('problem', problem)
}

/** Text bauen und kopieren. Eine neuere Anfrage (Vault umgeschaltet) gewinnt über eine ältere. */
async function copyBridgePrompt () {
  const open = bridge
  const run = ++open.run
  open.parts.apply.disabled = true
  open.parts.again.disabled = true
  bridgeInfo('Wird vorbereitet …')
  try {
    const history = [...historyFor(null), { role: 'user', content: open.question }]
    const res = await api.ticketAiBridgePrompt(history, askOptions())
    if (bridge !== open || run !== open.run) return false
    if (res.ok === false) throw new Error(res.error)
    await api.copy(res.prompt)
    if (bridge !== open || run !== open.run) return false
    open.prompt = res.prompt
    open.sources = res.sources || []
    const parts = [`${num(res.prompt.length)} Zeichen kopiert`]
    if (res.tickets?.length) parts.push(`Ticket ${res.tickets.join(', ')}`)
    parts.push(`${num(open.sources.length)} Dokumentationsstellen`)
    bridgeInfo(parts.join(' · '))
    return true
  } catch (err) {
    if (bridge !== open || run !== open.run) return false
    api.log(`ticket-ki claude kopieren FEHLER: ${err.message}`)
    bridgeInfo(`Kopieren hat nicht geklappt: ${err.message}`, true)
    return false
  } finally {
    if (bridge === open && run === open.run) {
      open.parts.apply.disabled = false
      open.parts.again.disabled = false
    }
  }
}

function renderBridge () {
  const steps = el('ol', 'ta-bridge-steps')
  for (const text of ['Im Browser bei Claude einfügen (Strg+V) und senden.', 'Die Antwort mit dem Kopieren-Knopf unter der Antwort von Claude kopieren.', 'Hier einfügen und übernehmen.']) {
    steps.appendChild(el('li', null, text))
  }
  const info = el('div', 'ta-bridge-info')
  const answer = el('textarea')
  answer.placeholder = 'Antwort von Claude hier einfügen …'
  answer.setAttribute('aria-label', 'Antwort von Claude')
  answer.spellcheck = false
  const apply = bridgeButton('Antwort übernehmen', 'btn-primary', applyBridgeAnswer)
  const again = bridgeButton('Nochmals kopieren', 'btn-ghost', copyBridgePrompt)
  const cancel = bridgeButton('Abbrechen', 'btn-ghost', () => closeBridge())
  const actions = el('div', 'ta-bridge-actions')
  actions.append(apply, again, cancel)

  bridge.parts = { info, answer, apply, again }
  $('ta-bridge').replaceChildren(el('strong', null, 'An Claude mit deinem Firmenkonto'), steps, info, answer, actions)
  $('ta-bridge').hidden = false
  $('ta-form').hidden = true
}

async function startBridge () {
  const input = $('ta-input')
  const question = input.value.trim()
  if (!question) {
    input.focus()
    return
  }
  if (chat.current || bridge) return
  bridge = { question, prompt: '', sources: [], run: 0 }
  renderBridge()
  renderAttached()
  const open = bridge
  if (await copyBridgePrompt() && bridge === open) {
    open.parts.answer.focus()
    api.openInBrowser(CLAUDE_URL).catch((err) => api.log(`ticket-ki claude öffnen FEHLER: ${err.message}`))
  }
}

/** Panel schliessen. Ohne übernommene Antwort kommt die Frage zurück ins Eingabefeld. */
function closeBridge (keepQuestion = true) {
  if (!bridge) return
  const question = bridge.question
  bridge = null
  $('ta-bridge').replaceChildren()
  $('ta-bridge').hidden = true
  $('ta-form').hidden = false
  const input = $('ta-input')
  if (keepQuestion) {
    input.value = question
    autosize()
  }
  renderAttached()
  if (currentView() === 'ticket-ai') input.focus()
}

async function applyBridgeAnswer () {
  const open = bridge
  const pasted = open.parts.answer.value
  open.parts.apply.disabled = true
  try {
    const res = await api.ticketAiBridgeAnswer(pasted, open.question, askOptions())
    if (bridge !== open) return
    if (res.ok === false) throw new Error(res.error)
    const msg = {
      role: 'assistant',
      content: res.text || '',
      thinking: '',
      sources: open.sources,
      stats: { bridge: true, model: 'Claude' },
      done: [...applyActions(res.actions), ...(res.vault || [])],
      proposals: res.proposals || [],
      rejected: res.rejected || []
    }
    const user = { role: 'user', content: open.question }
    const log = $('ta-log')
    if (!chat.messages.length) log.replaceChildren()
    chat.messages.push(user, msg)
    log.append(messageNode(user), messageNode(msg))
    log.scrollTop = log.scrollHeight
    $('ta-input').value = ''
    autosize()
    closeBridge(false)
    renderSide()
    await saveChat()
  } catch (err) {
    if (bridge !== open) return
    api.log(`ticket-ki claude antwort FEHLER: ${err.message}`)
    bridgeInfo(err.message, true)
    open.parts.apply.disabled = false
  }
}

/** Erste Nachricht in einem Frage-Chat: Sie ist die Antwort auf die Lernfrage und kommt in die Notiz des Tickets. */
function recordAnswer (text) {
  const q = chat.question
  if (!q || q.answered || !text.trim()) return
  q.answered = true
  api.ticketAiExplain(q.ticket, q.text, text.trim()).then((res) => {
    if (res?.ok === false) throw new Error(res.error)
    const todo = state.todos.find((t) => t.id === q.todo)
    if (todo) {
      todo.answer = text.trim()
      todo.done = true
      saveTodos()
    }
  }).catch((err) => {
    q.answered = false
    api.log(`ticket-ki lernfrage antwort FEHLER: ${err.message}`)
  })
}

/**
 * Von „Deine Aufgaben“: Zu jeder Lernfrage gibt es einen eigenen Chat mit dem Ticket angehängt und der
 * genaueren Frage der KI. Er wird beim ersten Klick angelegt, danach öffnet derselbe Chat wieder.
 */
export async function openQuestionChat (todo) {
  // Liegt die Ticket-KI in einem sichtbaren Desktop-Fenster, dort öffnen.
  if (!revealOnDesktop()) {
    openingWithTicket = true
    showView('ticket-ai')
  }
  if (todo.chat) {
    await openChat(todo.chat)
    if (chat.id === todo.chat) return
  }
  await newChat()
  const issue = (state.issues || []).find((i) => i.key === todo.ticket)
  const question = { todo: todo.id, ticket: todo.ticket, text: todo.text }
  const msg = {
    role: 'assistant',
    content: `**Frage zu ${todo.ticket}**${issue?.summary ? ` · ${issue.summary}` : ''}\n\n${todo.detail || todo.text}\n\nSchreib deine Antwort hier. Sie kommt in die Notiz des Tickets, damit ich ähnliche Tickets später so löse wie du.`,
    thinking: '',
    local: true,
    stats: { local: true },
    question
  }
  chat.ticket = todo.ticket
  chat.question = question
  chat.messages = [msg]
  renderLog()
  renderSide()
  renderAttached()
  await saveChat()
  if (chat.id) {
    todo.chat = chat.id
    saveTodos()
  }
  if (currentView() === 'ticket-ai' || onDesktop()) $('ta-input').focus()
}

async function newChat () {
  closeBridge()
  await settle()
  chat.id = null
  chat.created = null
  chat.messages = []
  chat.ticket = ''
  chat.question = null
  writeLocal(LAST_KEY, null)
  renderLog()
  renderSide()
  renderList()
  renderAttached()
  // Auch im sichtbaren Desktop-Fenster (Strg+L, „Neuer Chat“) gleich weiterschreiben können.
  if (currentView() === 'ticket-ai' || onDesktop()) $('ta-input').focus()
}

const autosize = () => fitChatInput($('ta-input'))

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

const refreshKnowledge = () => api.ticketAiKnowledge().then((k) => {
  state.knowledge = k
  renderSide()
  renderTiles()
}).catch(() => {})

export function initTicketAi () {
  const input = $('ta-input')
  sideToggle('ta-side-toggle', $('ta-side-panel'), 'ticketai.sideCollapsed')
  const form = $('ta-form')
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
  $('ta-new').addEventListener('click', newChat)
  ticketPane = createTicketPane($('ta-ticket'), {
    onClose: () => {
      chat.ticket = ''
      renderAttached()
      $('ta-input').focus()
    },
    onChange: dataChanged,
    onShow: (open) => $('ticket-ai').classList.toggle('with-ticket', open)
  })
  makeSplitter($('ta-split'), $('ticket-ai'))
  $('ta-claude').addEventListener('click', startBridge)
  document.addEventListener('keydown', onKey)

  const refresh = () => api.aiState().then((ai) => {
    chat.ai = ai
    renderModel()
    renderSide()
  }).catch(() => {})
  const activate = () => {
    // Über den HUB: KI zuerst allein – ein angehängtes Ticket des letzten Chats nicht mitbringen.
    if (!openingWithTicket && chat.ticket) newChat()
    openingWithTicket = false
    refresh()
    refreshKnowledge()
    loadList()
    renderAttached()
    input.focus()
  }
  onView((v) => { if (v === 'ticket-ai') activate() })
  // Desktop-Fenster: ohne „neuer Chat ohne Ticket“ und ohne Fokus – das Fenster zeigt den Chat, wie er ist.
  embedActivate = () => {
    refresh()
    refreshKnowledge()
    loadList()
    renderAttached()
  }
  renderLog()
  renderSide()
  renderModel()
  refreshKnowledge()
  const last = readLocal(LAST_KEY)
  if (last) openChat(last).catch(() => {})
  if (currentView() === 'ticket-ai') activate()
}
