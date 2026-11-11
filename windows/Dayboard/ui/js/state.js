// Gemeinsamer Zustand und Speichern. Alle Daten bleiben als rohe Objekte
// erhalten – Felder, die die Oberfläche nicht kennt, wandern unverändert mit.

import { api } from './api.js'
import { $ } from './util.js'

export const state = {
  config: null,
  todos: [],
  ticketStatus: {},
  issues: [],
  events: [],
  range: null,
  weekly: null, // Zahlen für den Wochenbericht im HUB (jira.weekly)
  chat: { answers: 0, tps: 0, cloud: '' }, // KI-Chat dieser Sitzung (Kachel im HUB)
  knowledge: null // Stand des Firmenwissens der Ticket-KI (ticketai.knowledge)
}

/** Meldet einen fehlgeschlagenen Schreibvorgang sichtbar in der Titelleiste. */
function reportSaveResult (result, what) {
  const info = $('synced')
  if (result && result.ok === false) {
    info.textContent = `${what} NICHT gespeichert`
    info.classList.add('problem')
  } else if (info.classList.contains('problem')) {
    info.classList.remove('problem')
    info.textContent = ''
  }
}

/* ------------------------------------------------------------- änderungen */

const dataListeners = new Set()
let dataQueued = false

/**
 * Wer Tickets, Termine oder Todos zeigt (z. B. die Fenster auf dem Desktop),
 * meldet sich hier an. Mehrere Änderungen kurz hintereinander lösen nur einen
 * Aufruf aus. Liefert die Abmeldung.
 */
export function onData (fn) {
  dataListeners.add(fn)
  return () => dataListeners.delete(fn)
}

export function dataChanged () {
  if (dataQueued) return
  dataQueued = true
  queueMicrotask(() => {
    dataQueued = false
    for (const fn of dataListeners) fn()
  })
}

/* ------------------------------------------------------------------ config */

let configChain = Promise.resolve()

/**
 * Einziger Weg zu config.json. Speichervorgänge laufen nacheinander, jeder mit
 * dem Stand, der beim Losschicken aktuell ist. Die Antwort des Hosts (Standards
 * ergänzt, leerer Token behalten) übernimmt nur, wer seither nichts mehr
 * geändert hat – sonst ginge eine schnellere zweite Änderung (Theme, dann
 * Gruppen aus) still verloren; der nächste Speichervorgang bringt sie ohnehin mit.
 */
export function saveConfig (changes = {}) {
  state.config = { ...state.config, ...changes }
  const run = configChain.then(async () => {
    const sent = state.config
    const saved = ensureDefaults(await api.setConfig(sent))
    if (state.config === sent) state.config = saved
    return state.config
  })
  configChain = run.catch(() => {})
  return run
}

/** Wartet, bis alle angestossenen Config-Speichervorgänge durch sind (beim Schliessen). */
export const configSaved = () => configChain

async function guarded (what, save) {
  try {
    reportSaveResult(await save(), what)
  } catch (err) {
    reportSaveResult({ ok: false }, what)
    api.log(`${what} speichern fehlgeschlagen: ${err.message}`)
  }
}

/* ------------------------------------------------------------ ticket-status */

/**
 * Notizen sind Einträge: notes = [{ id, text, by: 'me'|'ai', at }], die neueste
 * zuletzt. note bleibt als Abschrift der neuesten stehen – dort lesen die kurzen
 * Anzeigen und die KI-Gewohnheiten.
 */
const noteId = () => `n-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`

function notesFromFile (value) {
  const notes = Array.isArray(value.notes)
    ? value.notes.filter((n) => n && typeof n.text === 'string' && n.text.trim()).map(({ color: _old, ...n }) => ({ ...n, id: n.id || noteId(), by: n.by === 'ai' ? 'ai' : 'me' }))
    : []
  if (Array.isArray(value.notes)) return notes
  // Stand von vor den Einträgen: der eine Kommentar wird die erste Notiz.
  if (value.note) notes.push({ id: noteId(), text: value.note, by: 'me', at: null })
  return notes
}

/**
 * Früher stand pro Ticket nur der Status als Zeichenkette in der Datei, danach
 * Status und ein Kommentar. Beim Laden auf { status, note, notes } heben –
 * weitere Felder bleiben.
 */
export function normalizeTicketStatus (raw) {
  const out = {}
  for (const [key, value] of Object.entries(raw || {})) {
    if (typeof value === 'string') out[key] = { status: value, note: '', notes: [] }
    else if (value && typeof value === 'object') {
      const { noteColor: _old, ...rest } = value
      const entry = { ...rest, status: value.status || null, notes: notesFromFile(value) }
      copyNewest(entry)
      out[key] = entry
    }
  }
  return out
}

/** Checkliste der Notebook-Anträge (ticket-checklist.js); hier, weil note sie mitführt. */
export const NOTEBOOK_STEPS = [
  { id: 'lifecycle', label: 'Notebook aus dem Lifecycle' },
  { id: 'approved', label: 'Genehmigt' },
  { id: 'ordered', label: 'Bei Thomas bestellt' },
  { id: 'arrived', label: 'Notebook angekommen' },
  { id: 'setup', label: 'Notebook aufgesetzt' },
  { id: 'pickedUp', label: 'Abgeholt' },
  { id: 'returned', label: 'Altes zurück erhalten' }
]

/** Kurzform für Liste, Desktop und KI: „3/7 · als Nächstes: Notebook angekommen“. */
export function checklistSummary (key) {
  return summaryOf(entryOf(key).checklist)
}

function summaryOf (checklist) {
  const done = NOTEBOOK_STEPS.filter((s) => checklist?.[s.id]?.done).length
  const next = NOTEBOOK_STEPS.find((s) => !checklist?.[s.id]?.done)
  return `${done}/${NOTEBOOK_STEPS.length} · ${next ? `als Nächstes: ${next.label}` : 'alles erledigt'}`
}

/** Die Notebook-Anträge heissen immer gleich. */
export const isNotebookRequest = (issue) => /\bnew\s+notebook\s+request\b/i.test(issue?.summary || '')

/** Ticket mit Checkliste: dort gibt es keine Notizen. */
export const hasChecklist = (key) => !!entryOf(key).checklist

/**
 * Notebook-Anträge bekommen ihre Checkliste, sobald sie auftauchen – und keine
 * Notizen: Was schon dastand, fällt weg, neue nimmt der HUB nicht an.
 */
export function markNotebookRequests (issues) {
  let changed = false
  for (const issue of issues || []) {
    const entry = entryOf(issue.key)
    // notebook: false – von Hand ausgeschaltet, dann bleibt es aus.
    if (entry.notebook === false) continue
    if (!entry.checklist && !isNotebookRequest(issue) && entry.notebookAi !== 'yes') continue
    if (entry.checklist && !entry.notes?.length) continue
    state.ticketStatus[issue.key] = { ...entry, checklist: entry.checklist || {}, notes: [] }
    changed = true
  }
  if (changed) saveTicketStatus()
  return changed
}

/**
 * Von Hand (Rechtsklick in der Liste): Ticket ist ein Notebook-Antrag oder nicht.
 * Ein: Checkliste, Notizen fallen weg. Aus: Checkliste weg, Titel und KI zählen nicht mehr.
 */
export function setNotebook (key, on) {
  const entry = entryOf(key)
  if (on) setEntry(key, { notebook: true, checklist: entry.checklist || {}, notes: [] })
  else {
    const { checklist: _gone, ...rest } = entry
    state.ticketStatus[key] = { ...rest, notebook: false }
    saveTicketStatus()
  }
  dataChanged()
}

function copyNewest (entry) {
  // Mit Checkliste zeigt die Kurzanzeige ihren Stand statt der neuesten Notiz.
  entry.note = entry.checklist ? summaryOf(entry.checklist) : entry.notes?.at(-1)?.text || ''
}

export const entryOf = (key) => state.ticketStatus[key] || { status: null, note: '', notes: [] }

export function saveTicketStatus () {
  // Leere Einträge nicht mitschleppen.
  for (const [key, value] of Object.entries(state.ticketStatus)) {
    copyNewest(value)
    if (!value.auto) delete value.auto
    if (!value.aiSummary) {
      delete value.aiSummary
      delete value.aiSummaryAt
    }
    if (!value.status && !value.notes?.length && !value.checklist && value.notebook === undefined && !value.notebookAi && !value.aiSummary && !value.read) delete state.ticketStatus[key]
  }
  return guarded('Ticket-Status', () => api.setTicketStatus(state.ticketStatus))
}

export function setEntry (key, changes) {
  state.ticketStatus[key] = { ...entryOf(key), ...changes }
  return saveTicketStatus()
}

/** Wie setEntry, und alle Anzeigen ziehen gleich nach (das Status-Menü wartet damit bis zum Schliessen). */
function changeEntry (key, changes) {
  const saved = setEntry(key, changes)
  dataChanged()
  return saved
}

/* ------------------------------------------------------------ ungelesen */

// read: was ich zuletzt gesehen habe, die ID des neuesten Kommentars oder „opened“ bei einem Ticket ohne Kommentar.
const readMark = (issue) => issue.lastComment?.id || 'opened'

/**
 * Ungelesen: der neueste Kommentar ist von jemand anderem und ich habe ihn noch nicht
 * gesehen, oder das Ticket ist neu und noch nie geöffnet. Was vor unreadSince geschah, zählt nicht.
 */
export function isUnread (issue) {
  const since = Date.parse(state.config?.unreadSince || '') || Date.now()
  const c = issue.lastComment
  if (c?.mine) return false
  if (Date.parse((c || issue).created || '') <= since) return false
  const read = entryOf(issue.key).read
  const seenId = Number(read)
  // Kommentare diesmal nicht mitgekommen (Jira kurz nicht erreichbar, Benutzer unbekannt):
  // Ich hatte schon einen gelesen – dann ist nichts Neues bekannt, kein Punkt.
  if (!c && seenId > 0) return false
  // Kommentar-IDs steigen: Nur ein neuerer als der gelesene zählt (ein gelöschter macht nichts ungelesen).
  if (c && seenId > 0 && Number(c.id) > 0) return Number(c.id) > seenId
  return read !== readMark(issue)
}

/** Ticket ist offen: als gelesen merken. true, wenn es vorher ungelesen war. */
export function markRead (issue) {
  if (!issue || entryOf(issue.key).read === readMark(issue)) return false
  // Ohne Kommentare im Abruf nicht auf „opened“ zurückfallen – sonst leuchtet es beim nächsten Abruf wieder.
  if (!issue.lastComment && Number(entryOf(issue.key).read) > 0) return false
  const was = isUnread(issue)
  setEntry(issue.key, { read: readMark(issue) })
  return was
}

/* ------------------------------------------------------------- notizen */

export const notesOf = (key) => entryOf(key).notes || []

/** Neue Notiz, by: 'me' oder 'ai'. Eine Notiz der KI überschreibt nie eine eigene. */
export function addNote (key, text, by = 'me') {
  const clean = (text || '').trim()
  if (!clean || hasChecklist(key)) return null
  return changeEntry(key, { notes: [...notesOf(key), { id: noteId(), text: clean, by, at: new Date().toISOString() }] })
}

/** Text ändern. Was ich an einer KI-Notiz ändere, ist danach meine Notiz. */
export function updateNote (key, id, text) {
  const clean = (text || '').trim()
  return changeEntry(key, {
    notes: notesOf(key).map((n) => (n.id !== id || n.text === clean ? n : { ...n, text: clean, by: 'me', at: new Date().toISOString() }))
  })
}

export const removeNote = (key, id) => changeEntry(key, { notes: notesOf(key).filter((n) => n.id !== id) })

/** Meine neueste Notiz – das, was das Feld im Status-Menü zeigt. */
export const ownNoteOf = (key) => [...notesOf(key)].reverse().find((n) => n.by !== 'ai') || null

/**
 * Das Feld im Status-Menü: ändert meine neueste Notiz (oder legt sie an), leer
 * entfernt sie. Sie rückt dabei nach vorn, weil sie jetzt das Aktuellste ist.
 * Notizen der KI bleiben unberührt.
 */
export function setOwnNote (key, text) {
  if (hasChecklist(key)) return null
  const clean = (text || '').trim()
  const own = ownNoteOf(key)
  const others = notesOf(key).filter((n) => n !== own)
  if (!clean) return setEntry(key, { notes: others })
  const base = own || { id: noteId(), by: 'me' }
  const changed = !own || own.text !== clean
  const note = { ...base, text: clean, at: changed ? new Date().toISOString() : own.at }
  return setEntry(key, { notes: [...others, note] })
}

/* ------------------------------------------------------------------ todos */

export const saveTodos = () => {
  dataChanged()
  return guarded('Todos', () => api.setTodos(state.todos))
}

/** Ein neues Todo, vorne in state.todos einzufügen. */
export const newTodo = (text) => ({ id: `${Date.now()}-${Math.floor(Math.random() * 1000)}`, text, done: false, priority: 'low', created: new Date().toISOString() })

/* ------------------------------------------------------------------ stati */

export const ownStatuses = () => (Array.isArray(state.config?.ownStatuses) ? state.config.ownStatuses : [])
export const statusDef = (id) => ownStatuses().find((s) => s.id === id) || null

/** Notiztext zum Vergleichen: ohne Rand, klein geschrieben. */
export const normNote = (text) => (text || '').trim().toLocaleLowerCase('de-CH')

/**
 * „Kein Status“ ist ein fester Eintrag der Liste, damit seine Stelle und Farbe
 * einstellbar sind. Ältere Configs bekommen ihn hier dazu – dort, wo früher
 * Tickets ohne Status einsortiert wurden.
 */
export function ensureDefaults (cfg) {
  if (!cfg) return cfg
  const statuses = Array.isArray(cfg.ownStatuses) ? cfg.ownStatuses : []
  if (!statuses.some((s) => s.default)) {
    const none = { id: 'none', default: true, label: 'Kein Status', menu: '', color: '#5c626d', sortLast: false }
    cfg.ownStatuses = [...statuses.filter((s) => !s.sortLast), none, ...statuses.filter((s) => s.sortLast)]
  }
  return cfg
}

/* ------------------------------------------------------- ablauf-stati */

/**
 * Stati mit Rolle steuern den automatischen Ablauf:
 * - support:  jemand anderes hat kommentiert – ich bin dran
 * - customer: ich habe geantwortet – ich warte auf den Kunden
 * - done:     erledigt, wartet nur noch aufs Schliessen in Jira
 */
export const statusByRole = (role) => ownStatuses().find((s) => s.role === role) || null

const STATUS_MODEL = 2

/**
 * Einmalige Umstellung auf den Ablauf „Need to do → Working on → Waiting on
 * customer / Waiting for support → Done“. Bestehende IDs bleiben (die Tickets
 * verweisen darauf), Kommentare und Notizen werden nicht angefasst.
 * Gibt true zurück, wenn die Config geändert wurde und gespeichert werden muss.
 */
export function migrateStatusModel (cfg) {
  if (!cfg || cfg.statusModel >= STATUS_MODEL) return false
  const list = Array.isArray(cfg.ownStatuses) ? cfg.ownStatuses.map((s) => ({ ...s })) : []
  const find = (id) => list.find((s) => s.id === id)
  const has = (role) => list.some((s) => s.role === role)

  const todo = find('todo')
  if (todo) Object.assign(todo, { label: 'Need to do', menu: 'Muss ich machen' })
  const waiting = find('waiting')
  if (waiting && !has('customer')) Object.assign(waiting, { label: 'Waiting on customer', menu: 'Ich warte auf den Kunden', role: 'customer' })

  const insertAfter = (anchor, entry) => {
    const i = anchor ? list.indexOf(anchor) : -1
    list.splice(i + 1, 0, entry)
  }
  if (!has('support')) {
    list.unshift({ id: 'support', role: 'support', label: 'Waiting for support', menu: 'Neue Antwort – ich bin dran', color: '#f08c3c', sortLast: false })
  }
  if (!find('working')) {
    insertAfter(todo || list.find((s) => s.role === 'support'), { id: 'working', label: 'Working on', menu: 'Ich arbeite daran', color: '#a78bfa', sortLast: false })
  }
  if (!has('customer')) {
    list.push({ id: 'customer', role: 'customer', label: 'Waiting on customer', menu: 'Ich warte auf den Kunden', color: '#4cbf8c', sortLast: false })
  }
  if (!has('done')) {
    list.push({ id: 'done', role: 'done', label: 'Done', menu: 'Erledigt – nur noch schliessen', color: '#6b7280', sortLast: false })
  }

  // „Kein Status“ hinter die Arbeits-Stati, damit oben steht, was zu tun ist.
  const none = list.find((s) => s.default)
  const working = find('working')
  if (none && working && list.indexOf(none) < list.indexOf(working)) {
    list.splice(list.indexOf(none), 1)
    insertAfter(working, none)
  }

  cfg.ownStatuses = list
  cfg.statusModel = STATUS_MODEL
  // Kommentare von vor der Umstellung lösen nichts aus.
  if (!cfg.autoStatus) cfg.autoStatus = { enabled: true, since: new Date().toISOString() }
  return true
}
