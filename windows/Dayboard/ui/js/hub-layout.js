// Anordnung der Kacheln im HUB: Reihenfolge, Grösse, ausgeblendet und was auf einer
// Kachel steht. Liegt in config.json („hubLayout“) und überlebt damit jedes Update.
// Neue Kacheln kommen von selbst dazu, ohne eine gespeicherte Anordnung umzustellen.

import { state, saveConfig } from './state.js'

export const SIZES = [['small', 'Klein'], ['wide', 'Normal'], ['large', 'Gross']]

const DEFAULTS = [
  { id: 'tickets', size: 'large' },
  { id: 'chat', size: 'wide' },
  { id: 'ticket-ai', size: 'wide' },
  { id: 'report', size: 'wide' },
  { id: 'daily', size: 'wide' },
  { id: 'tasks', size: 'wide' },
  { id: 'more', size: 'small' }
]

const validSize = (size, fallback) => (SIZES.some(([id]) => id === size) ? size : fallback)

/** Alle Kacheln in der gespeicherten Reihenfolge: { id, size, hidden }. */
export function layoutTiles () {
  const saved = state.config?.hubLayout?.tiles
  const list = Array.isArray(saved) ? saved : []
  const known = list
    .map((t) => {
      const fallback = DEFAULTS.find((d) => d.id === t?.id)
      return fallback && { id: t.id, size: validSize(t.size, fallback.size), hidden: !!t.hidden }
    })
    .filter(Boolean)
  const missing = DEFAULTS.filter((d) => !known.some((t) => t.id === d.id)).map((d) => ({ ...d, hidden: false }))
  return [...known, ...missing]
}

function save (changes) {
  return saveConfig({ hubLayout: { ...state.config?.hubLayout, ...changes } })
}

export const saveTiles = (tiles) => save({ tiles })

export function changeTile (id, changes) {
  return saveTiles(layoutTiles().map((t) => (t.id === id ? { ...t, ...changes } : t)))
}

/** Neue Reihenfolge der sichtbaren Kacheln; ausgeblendete bleiben hinten. */
export function orderTiles (ids) {
  const all = layoutTiles()
  const shown = ids.map((id) => all.find((t) => t.id === id)).filter(Boolean)
  return saveTiles([...shown, ...all.filter((t) => !ids.includes(t.id))])
}

/** Ist dieser Inhalt auf der Kachel sichtbar? fields: [schlüssel, text, standard = an]. */
export function fieldOn (tile, key, fallback = true) {
  return state.config?.hubLayout?.fields?.[tile]?.[key] ?? fallback
}

export function setField (tile, key, on) {
  const fields = state.config?.hubLayout?.fields || {}
  return save({ fields: { ...fields, [tile]: { ...fields[tile], [key]: on } } })
}

/** Zurück zur ursprünglichen Anordnung, samt Inhalt der Kacheln. */
export const resetLayout = () => saveConfig({ hubLayout: {} })
