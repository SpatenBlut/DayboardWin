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
  chat: { answers: 0, tps: 0, cloud: '' } // KI-Chat dieser Sitzung (Kachel im HUB)
}

/** Meldet einen fehlgeschlagenen Schreibvorgang sichtbar in der Titelleiste. */
export function reportSaveResult (result, what) {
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
 * Früher stand pro Ticket nur der Status als Zeichenkette in der Datei. Beim
 * Laden auf { status, note } heben – weitere Felder (noteColor …) bleiben.
 */
export function normalizeTicketStatus (raw) {
  const out = {}
  for (const [key, value] of Object.entries(raw || {})) {
    if (typeof value === 'string') out[key] = { status: value, note: '' }
    else if (value && typeof value === 'object') out[key] = { ...value, status: value.status || null, note: value.note || '' }
  }
  return out
}

export const entryOf = (key) => state.ticketStatus[key] || { status: null, note: '' }

export function saveTicketStatus () {
  // Leere Einträge nicht mitschleppen.
  for (const [key, value] of Object.entries(state.ticketStatus)) {
    if (!value.noteColor) delete value.noteColor
    if (!value.auto) delete value.auto
    if (!value.status && !value.note) delete state.ticketStatus[key]
  }
  return guarded('Ticket-Status', () => api.setTicketStatus(state.ticketStatus))
}

export function setEntry (key, changes) {
  state.ticketStatus[key] = { ...entryOf(key), ...changes }
  return saveTicketStatus()
}

/* ------------------------------------------------------------------ todos */

export const saveTodos = () => {
  dataChanged()
  return guarded('Todos', () => api.setTodos(state.todos))
}

/* ------------------------------------------------------------- stati/vorlagen */

export const ownStatuses = () => (Array.isArray(state.config?.ownStatuses) ? state.config.ownStatuses : [])
export const statusDef = (id) => ownStatuses().find((s) => s.id === id) || null
export const noteTemplates = () => (Array.isArray(state.config?.noteTemplates) ? state.config.noteTemplates : [])

/** Notiztext zum Vergleichen: ohne Rand, klein geschrieben. */
export const normNote = (text) => (text || '').trim().toLocaleLowerCase('de-CH')

/**
 * Passender Eintrag der Notizliste zu einem Text: die Notiz mit gleichem Text,
 * sonst „Custom“. So folgen Farbe und Sortierung immer demselben Eintrag.
 */
export function noteTemplateFor (text) {
  const list = noteTemplates()
  const note = normNote(text)
  return list.find((t) => !t.custom && normNote(t.text) === note) || list.find((t) => t.custom) || null
}

/**
 * „Kein Status“ und „Custom“ sind feste Einträge in den Listen, damit ihre
 * Stelle und Farbe einstellbar sind. Ältere Configs bekommen sie hier dazu –
 * „Kein Status“ dort, wo früher Tickets ohne Status einsortiert wurden.
 */
export function ensureDefaults (cfg) {
  if (!cfg) return cfg
  const statuses = Array.isArray(cfg.ownStatuses) ? cfg.ownStatuses : []
  if (!statuses.some((s) => s.default)) {
    const none = { id: 'none', default: true, label: 'Kein Status', menu: '', color: '#5c626d', sortLast: false }
    cfg.ownStatuses = [...statuses.filter((s) => !s.sortLast), none, ...statuses.filter((s) => s.sortLast)]
  }
  const notes = Array.isArray(cfg.noteTemplates) ? cfg.noteTemplates : []
  if (!notes.some((t) => t.custom)) cfg.noteTemplates = [...notes, { custom: true, text: 'Custom', color: '#8b909b' }]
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

export const STATUS_MODEL = 2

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
  if (cfg.ticketGroup === undefined) cfg.ticketGroup = true
  if (!Array.isArray(cfg.ticketCollapsed)) cfg.ticketCollapsed = ['done']
  return true
}
