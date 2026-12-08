// Was eine KI (Ticket-KI, KI-Chat) oder eine Automation im HUB auslösen kann – an einem Ort.
// Der Host prüft jede Aktion gegen die Endpunkte (Core/HubEndpoints.cs, Einstellungen →
// KI-Endpunkte) und liefert nur Geprüftes: lokale Aktionen führt applyHubActions aus,
// Vorschläge (proposals) erst ein Klick in der Karte (proposalCard → ticketai.confirm).

import { api } from './api.js'
import { state, setEntry, addNote, saveTodos, newTodo, statusDef, dataChanged, ensureDefaults, configSaved, markPipelines, setPipeline, checkStep } from './state.js'
import { applyAppearance } from './appearance.js'
import { el } from './util.js'
import { chip } from './chat-render.js'
import { runCustom, checkCode } from './hub-script.js'

const short = (text, n = 40) => (text.length > n ? `${text.slice(0, n - 2)}…` : text)

/**
 * Eine geprüfte lokale Aktion ausführen. Liefert den Text für die Anzeige unter der
 * Antwort. Was hier nicht steht, passiert nicht. client: 'ticket', 'chat' oder 'auto'.
 */
export async function applyHubAction (action, client = 'ticket') {
  const now = new Date().toISOString()
  switch (action.type) {
    case 'note':
      // Tickets mit Pipeline haben eine Checkliste statt Notizen.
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
      return `Todo „${short(action.text)}“`
    case 'step':
      checkStep(action.ticket, action.step, action.done !== false, client === 'auto' ? 'auto' : 'ai', client === 'auto' ? 'Automation' : 'KI')
      return `${action.done !== false ? 'Abgehakt' : 'Häkchen entfernt'}: „${action.label}“ bei ${action.ticket}`
    case 'ticket_pipeline':
      setPipeline(action.ticket, action.pipeline || null)
      return action.pipeline ? `${action.ticket} in „${action.name}“` : `${action.ticket} ohne Pipeline`
    case 'mail':
      await api.composeMail(action.to || '', action.subject || '', action.text || '')
      return `Mail-Entwurf „${short(action.subject || action.to || 'ohne Betreff')}“ geöffnet`
    case 'notify':
      await api.hubNotify(action.text, action.ticket || '')
      return `Meldung: ${short(action.text, 60)}`
    case 'custom': {
      const res = await runCustom(action.name, action.args || {}, client)
      return `${action.name}${res.value ? `: ${short(String(res.value), 80)}` : ' ausgeführt'}`
    }
    default:
      return null
  }
}

/** Geprüfte Aktionen nacheinander ausführen. Liefert die Texte für die Anzeige; Fehler stehen mit „Nicht möglich“ dabei. */
export async function applyHubActions (actions, client = 'ticket') {
  const done = []
  for (const action of actions || []) {
    try {
      const text = await applyHubAction(action, client)
      if (text) done.push(text)
    } catch (err) {
      api.log(`hub-aktion ${action.type} FEHLER: ${err.message}`)
      done.push(`Nicht möglich: ${action.type} – ${err.message}`)
    }
  }
  if (done.length) dataChanged()
  return done
}

/** Neuer Stand nach einer bestätigten Einstellung: übernehmen, damit die Oberfläche nichts Altes zurückschreibt. */
export async function adoptEffects (res) {
  if (res.config) {
    await configSaved()
    state.config = ensureDefaults(res.config)
    applyAppearance(state.config)
    // Neue oder geänderte Pipelines gleich auf die Tickets anwenden.
    markPipelines(state.issues)
    dataChanged()
    window.dispatchEvent(new CustomEvent('hub:config'))
  }
  if (typeof res.autostart === 'boolean') await api.setAutostart(res.autostart)
  if (res.run) await applyHubAction(res.run)
}

/** Während des Streamens den Aktionsblock nicht zeigen – am Ende streicht ihn der Host ganz. */
export const visibleText = (text, live) => live
  ? text.split(/```(?:hub|json\s*\[?\s*\{\s*"type")/)[0].replace(/\n?`{1,3}(h(u(b(-[a-z]*)?)?)?)?\s*$/, '')
  : text

/** Was aus den Karten einer Antwort wurde: Sonst schlägt die KI Erledigtes nochmals vor oder hält Offenes für erledigt. */
export const proposalOutcome = (m) => (m.proposals || []).map((p) => {
  const outcome = p.state === 'done' ? `confirmed by the user and done: ${p.result}` : p.state === 'declined' ? 'declined by the user, nothing happened' : 'still waiting for the user, nothing happened yet'
  return `[HUB: proposal "${p.title}" ${outcome}]`
}).join('\n')

/** Zeilen unter einer Antwort: erledigt, nachgelesen, verworfen. */
export const hubChips = (msg) => [
  ...(msg.done || []).map((text) => text.startsWith('Nicht möglich')
    ? chip(text, 'Der HUB konnte das nicht ausführen', 'ta-rejected')
    : chip(`✓ ${text}`, 'Im HUB ausgeführt', 'ta-applied')),
  ...(msg.reads || []).map((text) => chip(`Gelesen: ${text}`, 'Die KI hat das für diese Antwort nachgelesen', 'ta-read')),
  ...(msg.rejected || []).map((text) => chip(`Nicht möglich: ${text}`, 'Der HUB hat diese Aktion verworfen', 'ta-rejected'))
]

/** Für die Chat-Datei: ohne Laufzustand. */
export const storedProposals = (list) => (list || []).map(({ running, problem, ...p }) => p)

/* ------------------------------------------------------ karten */

// Die Karte ersetzt sich selbst: Massgebend ist immer der zuletzt gezeichnete Knoten.
const cardNodes = new WeakMap()

function repaint (p, settled) {
  const node = cardNodes.get(p)
  if (!node) return
  const focused = document.activeElement === node.querySelector('textarea')
  const next = proposalCard(p, settled)
  node.replaceWith(next)
  if (focused) next.querySelector('textarea')?.focus()
}

async function confirm (p, settled) {
  p.running = true
  p.problem = ''
  repaint(p, settled)
  try {
    // Code erst speichern, wenn er sich übersetzen lässt – sonst scheitert die Automation erst beim Lauf.
    if (p.code) {
      const problem = await checkCode(p.text || '')
      if (problem) throw new Error(`Der Code hat einen Fehler: ${problem}`)
    }
    const res = await api.ticketAiConfirm(p.id, p.editable ? { text: p.text, public: !!p.public } : {})
    if (res.ok === false) throw new Error(res.error)
    await adoptEffects(res)
    p.state = 'done'
    p.result = res.done || 'Erledigt'
  } catch (err) {
    p.problem = err.message
    api.log(`hub-vorschlag bestätigen FEHLER: ${err.message}`)
  }
  p.running = false
  repaint(p, settled)
  await settled()
}

async function decline (p, settled) {
  p.state = 'declined'
  repaint(p, settled)
  api.ticketAiDecline(p.id).catch((err) => api.log(`hub-vorschlag ablehnen FEHLER: ${err.message}`))
  await settled()
}

/**
 * Die Karte zu einem Vorschlag: Erst der Klick hier führt ihn aus. Text und Sichtbarkeit
 * lassen sich vorher ändern. settled: nach Bestätigen oder Ablehnen (Chat speichern).
 */
export function proposalCard (p, settled = async () => {}) {
  const comment = p.type === 'comment'
  const toCustomer = comment && !!p.public
  const node = el('div', `ta-proposal${p.danger || toCustomer ? ' danger' : ''}${p.state ? ' settled' : ''}`)
  cardNodes.set(p, node)
  node.appendChild(el('strong', 'ta-proposal-title', comment ? `${toCustomer ? 'Antwort an den Kunden' : 'Interner Kommentar'} in ${p.ticket}` : p.title))
  if (p.detail) node.appendChild(el('div', 'ta-proposal-detail', p.detail))

  if (p.state) {
    if (p.text) node.appendChild(el('div', `ta-proposal-text${p.code ? ' code' : ''}`, p.text))
    node.appendChild(el('div', 'ta-proposal-result', p.state === 'done' ? `✓ ${p.result}` : 'Abgelehnt, nichts geändert'))
    return node
  }

  const area = p.editable ? el('textarea', p.code ? 'code' : null) : null
  if (area) {
    area.value = p.text || ''
    area.rows = Math.min(14, Math.max(3, (p.text || '').split('\n').length + 1))
    area.spellcheck = !p.code
    area.setAttribute('aria-label', comment ? 'Text der Antwort' : p.code ? 'Code der Automation' : 'Text')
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
      repaint(p, settled)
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
    if ((comment || p.code) && !(p.text || '').trim()) {
      p.problem = 'Der Text ist leer.'
      repaint(p, settled)
      return
    }
    confirm(p, settled)
  })
  const no = el('button', 'btn btn-ghost', 'Ablehnen')
  no.type = 'button'
  no.disabled = !!p.running
  no.addEventListener('click', () => decline(p, settled))
  const row = el('div', 'ta-proposal-actions')
  row.append(yes, no)
  node.appendChild(row)
  return node
}
