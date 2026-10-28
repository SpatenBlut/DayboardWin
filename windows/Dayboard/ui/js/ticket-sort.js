// Tickets sortieren: Kriterien, Reihenfolge und das Sortier-Menü im Panel-Kopf.

import { api } from './api.js'
import { state, entryOf, ownStatuses, noteTemplates, normNote } from './state.js'
import { $, el, icon, ICONS, startRowDrag } from './util.js'
import { openPopover, isPopoverOpen } from './popover.js'
import { renderTickets } from './tickets.js'

/* ---------------------------------------------------------- kriterien */

// Feinere Abstufung als die Farbe – nur zum Sortieren.
const PRIO_ORDER = [
  [/^(highest|blocker)$/i, 0],
  [/^(high|critical)$/i, 1],
  [/^(medium|normal|major)$/i, 2],
  [/^(low|minor)$/i, 3],
  [/^(lowest|trivial)$/i, 4]
]

function prioRank (priority) {
  for (const [pattern, rank] of PRIO_ORDER) if (pattern.test(priority || '')) return rank
  return 5 // unbekannt oder leer ganz nach hinten
}

// Innerhalb einer Dringlichkeit: Stati vor den Unmarkierten (Reihenfolge der
// Einstellungen), dann Unmarkiertes, zuletzt Stati mit „hinten“ (wie Warten).
function statusRank (key) {
  const list = ownStatuses()
  const own = entryOf(key).status
  // Ohne Status gilt die Stelle von „Kein Status“ in den Einstellungen.
  if (!own) {
    const none = list.findIndex((s) => s.default)
    return none >= 0 ? none : 1000
  }
  const index = list.findIndex((s) => s.id === own)
  return index < 0 ? 1000 : index
}

const time = (value) => {
  const t = value ? Date.parse(value) : NaN
  return Number.isFinite(t) ? t : null
}

/**
 * Notiz als Sortierwert: Notizen aus der Notizliste in der Reihenfolge
 * der Liste, danach freie Notizen alphabetisch, Tickets ohne Notiz zuletzt.
 */
function noteRank (key) {
  const note = normNote(entryOf(key).note)
  if (!note) return null
  const list = noteTemplates()
  const pad = (n) => String(n).padStart(4, '0')
  const index = list.findIndex((t) => !t.custom && normNote(t.text) === note)
  if (index >= 0) return `0${pad(index)}`
  // Freie Notizen an der Stelle von „Custom“, dort alphabetisch.
  const custom = list.findIndex((t) => t.custom)
  return `0${pad(custom >= 0 ? custom : list.length)}~${note}`
}

const keyNumber = (key) => {
  const n = Number(/-(\d+)$/.exec(key || '')?.[1])
  return Number.isFinite(n) ? n : null
}

/**
 * Sortierkriterien. `value` liefert eine Zahl oder einen Text; kleinere Werte
 * stehen in der „normalen“ Richtung oben. `null` (kein Wert) landet immer
 * unten, egal in welcher Richtung. Die Texte beschreiben beide Richtungen.
 */
const SORT_CRITERIA = {
  priority: { label: 'Jira-Dringlichkeit', normal: 'höchste zuerst', reverse: 'niedrigste zuerst', value: (i) => prioRank(i.priority) },
  status: { label: 'Eigener Status', normal: 'wie in den Einstellungen', reverse: 'umgekehrt', value: (i) => statusRank(i.key) },
  note: { label: 'Notiz', normal: 'Notizen aus der Liste zuerst, dann A–Z', reverse: 'umgekehrt', value: (i) => noteRank(i.key) },
  updated: { label: 'Letzte Aktivität', normal: 'neueste zuerst', reverse: 'älteste zuerst', value: (i) => { const t = time(i.updated); return t === null ? null : -t } },
  due: { label: 'Fälligkeit', normal: 'früheste zuerst', reverse: 'späteste zuerst', value: (i) => time(i.due) },
  key: { label: 'Ticket-Nummer', normal: 'neueste zuerst', reverse: 'älteste zuerst', value: (i) => { const n = keyNumber(i.key); return n === null ? null : -n } },
  reporter: { label: 'Melder', normal: 'A–Z', reverse: 'Z–A', value: (i) => (i.reporter || '').toLocaleLowerCase('de-CH') || null }
}

// Bisheriges Verhalten als Standard: Dringlichkeit, dann Status, dann Aktivität.
const DEFAULT_SORT = [
  { key: 'priority', on: true, reverse: false },
  { key: 'status', on: true, reverse: false },
  { key: 'note', on: false, reverse: false },
  { key: 'updated', on: true, reverse: false },
  { key: 'due', on: false, reverse: false },
  { key: 'key', on: false, reverse: false },
  { key: 'reporter', on: false, reverse: false }
]

/** Gespeicherte Sortierung prüfen und um neue Kriterien ergänzen. */
function sortConfig () {
  const saved = Array.isArray(state.config?.ticketSort) ? state.config.ticketSort : []
  const list = saved
    .filter((c) => c && SORT_CRITERIA[c.key])
    .filter((c, i, all) => all.findIndex((x) => x.key === c.key) === i)
    .map((c) => ({ key: c.key, on: c.on !== false, reverse: !!c.reverse }))
  for (const d of DEFAULT_SORT) if (!list.some((c) => c.key === d.key)) list.push({ ...d, on: saved.length ? false : d.on })
  return list
}

function compareValues (a, b) {
  if (a === b) return 0
  if (a === null) return 1 // ohne Wert immer nach unten
  if (b === null) return -1
  if (typeof a === 'string' || typeof b === 'string') return String(a).localeCompare(String(b), 'de-CH')
  return a - b
}

export function sortIssues (issues) {
  const active = sortConfig().filter((c) => c.on)
  return issues
    .map((issue, index) => ({ issue, index, values: active.map((c) => SORT_CRITERIA[c.key].value(issue)) }))
    .sort((a, b) => {
      for (let i = 0; i < active.length; i++) {
        const va = a.values[i]
        const vb = b.values[i]
        if (va === null || vb === null) {
          const c = compareValues(va, vb)
          if (c) return c
          continue
        }
        const c = compareValues(va, vb) * (active[i].reverse ? -1 : 1)
        if (c) return c
      }
      return a.index - b.index // sonst Reihenfolge der Queue
    })
    .map((x) => x.issue)
}

/* ------------------------------------------------------------ sichern */

let sortSaveTimer = null

/** Gebündeltes Sichern von Sortierung und Ansicht – sofort auslösbar beim Schliessen. */
function persistView () {
  clearTimeout(sortSaveTimer)
  sortSaveTimer = null
  saveConfig().catch((err) => api.log(`Ticket-Ansicht nicht gespeichert: ${err.message}`))
}

/** Steht noch ein gebündeltes Sichern aus, jetzt sofort schicken. */
export function flushTicketView () {
  if (sortSaveTimer) persistView()
}

function saveSort (list) {
  state.config = { ...state.config, ticketSort: list }
  renderTickets(state.issues) // sofort umsortieren – Karten gleiten an ihren Platz
  clearTimeout(sortSaveTimer)
  sortSaveTimer = setTimeout(persistView, 400)
  updateSortButton()
}

/** Ansicht (Gruppen, Auf-/Zuklappen) sofort zeigen und gebündelt sichern. */
export function saveTicketView (changes) {
  state.config = { ...state.config, ...changes }
  renderTickets(state.issues)
  clearTimeout(sortSaveTimer)
  sortSaveTimer = setTimeout(persistView, 400)
}

/* ------------------------------------------------------- sortier-menü */

function sortRow (list, index, rerender) {
  const c = list[index]
  const def = SORT_CRITERIA[c.key]
  const row = el('div', `sort-row${c.on ? '' : ' off'}`)

  row.dataset.key = c.key
  row.title = 'Ziehen, um die Wichtigkeit zu ändern'

  const grip = icon(ICONS.grip)
  grip.classList.add('sort-grip')

  const check = el('button', `sort-check${c.on ? ' on' : ''}`)
  check.type = 'button'
  check.title = c.on ? 'Ausschalten' : 'Einschalten'
  check.setAttribute('role', 'checkbox')
  check.setAttribute('aria-checked', String(c.on))
  check.appendChild(icon(ICONS.check))
  check.addEventListener('click', () => { c.on = !c.on; saveSort(list); rerender() })

  const rank = el('span', 'sort-rank', c.on ? String(list.filter((x, i) => x.on && i <= index).length) : '')
  const label = el('span', 'sort-label', def.label)

  const dir = el('button', 'sort-dir', c.reverse ? def.reverse : def.normal)
  dir.type = 'button'
  dir.title = 'Richtung umkehren'
  dir.disabled = !c.on
  dir.addEventListener('click', () => { c.reverse = !c.reverse; saveSort(list); rerender() })

  row.append(grip, check, rank, label, dir)
  return row
}

function toggleRow (label, on, onChange, title) {
  const row = el('div', `sort-row${on ? '' : ' off'}`)
  if (title) row.title = title
  const check = el('button', `sort-check${on ? ' on' : ''}`)
  check.type = 'button'
  check.setAttribute('role', 'checkbox')
  check.setAttribute('aria-checked', String(on))
  check.appendChild(icon(ICONS.check))
  row.append(check, el('span', 'sort-label', label))
  row.addEventListener('click', () => onChange(!on))
  return row
}

function openSortMenu (anchor) {
  const list = sortConfig()
  const box = el('div', 'sort-menu')

  const render = () => {
    const head = el('div', 'menu-head', 'Tickets sortieren nach')
    const rows = el('div', 'sort-list')
    list.forEach((_, i) => {
      const row = sortRow(list, i, render)
      row.addEventListener('pointerdown', (e) => startRowDrag(e, row, rows, (order) => {
        const keys = order.map((r) => r.dataset.key)
        list.sort((a, b) => keys.indexOf(a.key) - keys.indexOf(b.key))
        saveSort(list)
        render()
      }))
      rows.appendChild(row)
    })
    const reset = el('button', 'link-btn', 'Standard wiederherstellen')
    reset.type = 'button'
    reset.addEventListener('click', () => {
      list.splice(0, list.length, ...DEFAULT_SORT.map((d) => ({ ...d })))
      saveSort(list)
      render()
    })
    const foot = el('div', 'sort-foot')
    foot.appendChild(reset)

    const options = el('div', 'sort-list sort-options')
    options.append(
      toggleRow('Nach eigenem Status gruppieren', state.config.ticketGroup !== false, (on) => {
        saveTicketView({ ticketGroup: on })
        render()
      }),
      toggleRow('Status automatisch anpassen', state.config.autoStatus?.enabled !== false, (on) => {
        // Beim Einschalten zählen nur Kommentare ab jetzt.
        const auto = { ...state.config.autoStatus, enabled: on }
        if (on) auto.since = new Date().toISOString()
        saveTicketView({ autoStatus: auto })
        render()
      }, 'Schreibt jemand anderes im Ticket → „Waiting for support“.\nAntwortest du danach selbst → „Waiting on customer“.\nKommentar und Notiz bleiben unverändert.')
    )
    box.replaceChildren(el('div', 'menu-head', 'Ansicht'), options, head, rows, foot)
  }

  render()
  openPopover(box, { anchor, align: 'right', className: 'sort-pop' })
}

/** Tooltip des Knopfs zeigt die aktive Reihenfolge. */
function updateSortButton () {
  const btn = $('sort-tickets')
  if (!btn) return
  const active = sortConfig().filter((c) => c.on).map((c) => SORT_CRITERIA[c.key].label)
  btn.title = `Sortierung: ${active.length ? active.join(' › ') : 'Reihenfolge der Queue'}`
}

export function initTicketSort () {
  const btn = $('sort-tickets')
  btn.addEventListener('click', (e) => {
    e.stopPropagation()
    if (!isPopoverOpen('sort-pop')) openSortMenu(btn)
  })
  btn.addEventListener('dblclick', (e) => e.stopPropagation())
  updateSortButton()
}
