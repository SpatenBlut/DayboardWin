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
  range: null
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
    if (!value.status && !value.note) delete state.ticketStatus[key]
  }
  return guarded('Ticket-Status', () => api.setTicketStatus(state.ticketStatus))
}

export function setEntry (key, changes) {
  state.ticketStatus[key] = { ...entryOf(key), ...changes }
  return saveTicketStatus()
}

/* ------------------------------------------------------------------ todos */

export const saveTodos = () => guarded('Todos', () => api.setTodos(state.todos))

/* ------------------------------------------------------------- stati/vorlagen */

export const ownStatuses = () => (Array.isArray(state.config?.ownStatuses) ? state.config.ownStatuses : [])
export const statusDef = (id) => ownStatuses().find((s) => s.id === id) || null
export const noteTemplates = () => (Array.isArray(state.config?.noteTemplates) ? state.config.noteTemplates : [])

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
