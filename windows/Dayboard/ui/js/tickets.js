// Tickets: Karten, Sortierung, eigener Status, Kommentar mit Notizen,
// Rechtsklick-Menü.

import { api } from './api.js'
import { state, entryOf, setEntry, ownStatuses, statusDef, statusByRole, noteTemplates, saveTicketStatus } from './state.js'
import { $, el, icon, ICONS, fmtShortDate, fmtTime, relativeTime, startOfDay, stagger, validColor, HEX_COLOR, startRowDrag } from './util.js'
import { openPopover, closePopover, isPopoverOpen, menuItem, menuSep } from './popover.js'
import { renderState } from './panels.js'

/* --------------------------------------------------- automatischer status */

/**
 * Jira liefert pro Ticket den neuesten Kommentar mit (`lastComment`). Schreibt
 * jemand anderes, wechselt der eigene Status auf „Waiting for support“ (ich bin
 * dran). Antworte ich selbst, während er dort steht, geht er auf „Waiting on
 * customer“. Jeder Kommentar wirkt nur einmal (`autoSeen`) – danach gilt, was
 * ich von Hand wähle. Kommentar und Notiz bleiben immer unverändert.
 */
export function applyAutoStatus (issues) {
  const auto = state.config?.autoStatus
  if (!auto || auto.enabled === false) return
  const since = Date.parse(auto.since || '') || 0
  const support = statusByRole('support')
  const customer = statusByRole('customer')
  const changed = []

  for (const issue of issues) {
    const c = issue.lastComment
    if (!c?.id) continue
    const created = Date.parse(c.created || '')
    if (!Number.isFinite(created) || created <= since) continue
    const entry = entryOf(issue.key)
    if (entry.autoSeen === c.id) continue

    let next = null
    if (!c.mine && support && entry.status !== support.id) next = support
    else if (c.mine && customer && support && entry.status === support.id) next = customer

    if (next) {
      state.ticketStatus[issue.key] = {
        ...entry,
        status: next.id,
        autoSeen: c.id,
        auto: { from: entry.status || null, by: c.mine ? '' : c.author || '', at: c.created }
      }
      changed.push(`${issue.key}: ${entry.status || '-'} → ${next.id}`)
    } else if (state.ticketStatus[issue.key]) {
      state.ticketStatus[issue.key].autoSeen = c.id
    }
  }

  if (changed.length) {
    api.log(`auto-status: ${changed.join(', ')}`)
    saveTicketStatus()
  }
}

/* ---------------------------------------------------------- sortierung */

function prioClass (priority) {
  if (/^(highest|blocker|critical|high)$/i.test(priority)) return 'p-high'
  if (/^(medium|normal)$/i.test(priority)) return 'p-mid'
  if (/^(low|lowest|minor|trivial)$/i.test(priority)) return 'p-low'
  return ''
}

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
const normNote = (text) => (text || '').trim().toLocaleLowerCase('de-CH')

/**
 * Passender Eintrag der Notizliste zu einem Text: die Notiz mit gleichem Text,
 * sonst „Custom“. So folgen Farbe und Sortierung immer demselben Eintrag.
 */
function noteTemplateFor (text) {
  const list = noteTemplates()
  const note = normNote(text)
  return list.find((t) => !t.custom && normNote(t.text) === note) || list.find((t) => t.custom) || null
}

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

function sortIssues (issues) {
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

/* ------------------------------------------------------- sortier-menü */

let sortSaveTimer = null

function saveSort (list) {
  state.config = { ...state.config, ticketSort: list }
  renderTickets(state.issues) // sofort umsortieren – Karten gleiten an ihren Platz
  clearTimeout(sortSaveTimer)
  sortSaveTimer = setTimeout(async () => {
    try {
      state.config = { ...(await api.setConfig(state.config)), ticketSort: list }
    } catch (err) {
      api.log(`Sortierung nicht gespeichert: ${err.message}`)
    }
  }, 400)
  updateSortButton()
}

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

/* --------------------------------------------------------------- öffnen */

// Ein Doppelklick darf ein Ticket nicht zweimal öffnen.
let lastOpen = { key: null, at: 0 }

export function openTicket (issue) {
  const now = Date.now()
  if (lastOpen.key === issue.key && now - lastOpen.at < 800) return
  lastOpen = { key: issue.key, at: now }
  api.openTicket(issue.url, issue.key)
}

function openContextMenu (issue, x, y) {
  const inBrowser = state.config.openTicketsInBrowser !== false
  const menu = el('div')
  menu.appendChild(menuItem(inBrowser ? 'Im Browser öffnen' : 'Im Fenster öffnen', () => openTicket(issue)))
  menu.appendChild(menuItem(inBrowser ? 'Im Fenster öffnen' : 'Im Browser öffnen', () => {
    if (inBrowser) api.openInWindow(issue.url, issue.key)
    else api.openInBrowser(issue.url)
  }))
  menu.appendChild(menuSep())
  menu.appendChild(menuItem(`${issue.key} kopieren`, () => api.copy(issue.key)))
  menu.appendChild(menuItem('Link kopieren', () => api.copy(issue.url)))
  menu.appendChild(menuSep())
  menu.appendChild(menuItem('Status & Kommentar …', () => {
    const chip = document.querySelector(`.card[data-key="${CSS.escape(issue.key)}"] .own-status`)
    if (chip) openStatusMenu(chip, issue.key)
  }))
  openPopover(menu, { x, y })
}

/* ---------------------------------------------------------- statusmenü */

// Noch nicht geschriebener Kommentar – wird beim Schliessen sofort gesichert.
let noteSaveTimer = null
let pendingNoteSave = null

export function flushPendingNote () {
  clearTimeout(noteSaveTimer)
  if (!pendingNoteSave) return
  const save = pendingNoteSave
  pendingNoteSave = null
  save()
}

function openStatusMenu (anchor, key) {
  const menu = el('div', 'status-menu')
  const entry = entryOf(key)
  const syncers = []
  let savedTimer = null

  // Das Menü bleibt offen: Auswahl setzen, Markierungen nachziehen, kurz „Gespeichert“ zeigen.
  // Die Karten zeichnen sich erst beim Schliessen neu (onClose).
  const saved = el('span', 'sm-saved')
  saved.append(icon(ICONS.check), document.createTextNode('Gespeichert'))
  const flashSaved = () => {
    saved.classList.remove('show')
    void saved.offsetWidth // Animation neu starten
    saved.classList.add('show')
    clearTimeout(savedTimer)
    savedTimer = setTimeout(() => saved.classList.remove('show'), 1600)
  }
  const sync = () => syncers.forEach((fn) => fn())
  const choose = (status) => () => {
    // Von Hand gewählt: der Hinweis „automatisch gesetzt“ fällt weg.
    setEntry(key, { status, auto: null })
    sync()
    flashSaved()
  }

  const head = el('div', 'sm-head')
  head.append(el('span', 'sm-title', key), saved)
  const closeBtn = el('button', 'icon-btn sm-close')
  closeBtn.type = 'button'
  closeBtn.title = 'Schliessen (Esc)'
  closeBtn.setAttribute('aria-label', 'Schliessen')
  closeBtn.appendChild(icon(ICONS.x))
  closeBtn.addEventListener('click', () => closePopover())
  head.appendChild(closeBtn)
  menu.appendChild(head)

  // Stati als Kacheln: Farbe, Kürzel, Beschreibung; der aktive ist markiert.
  menu.appendChild(el('div', 'sm-label first', 'Status'))
  const grid = el('div', 'sm-statuses')
  for (const s of ownStatuses()) {
    // Der Standard „Kein Status“ steht an der Stelle, die er in den Einstellungen hat.
    const isNone = !!s.default
    const tile = el('button', 'sm-status')
    tile.type = 'button'
    tile.style.setProperty('--st-color', validColor(s.color))
    const text = el('span', 'sm-status-text')
    text.appendChild(el('span', 'sm-status-label', s.label || s.menu))
    if (!isNone && s.menu && s.menu !== s.label) text.appendChild(el('span', 'sm-status-menu', s.menu))
    const dot = el('span', 'swatch')
    dot.style.setProperty('--st-color', validColor(s.color))
    const tick = icon(ICONS.check)
    tick.classList.add('tick')
    tile.append(dot, text, tick)
    tile.title = isNone ? 'Eigenen Status entfernen' : s.menu || s.label
    tile.addEventListener('click', choose(isNone ? null : s.id))
    syncers.push(() => {
      const cur = entryOf(key).status
      tile.classList.toggle('on', isNone ? !cur : cur === s.id)
    })
    grid.appendChild(tile)
  }
  menu.appendChild(grid)

  menu.appendChild(el('div', 'sm-label', 'Kommentar'))
  const note = el('textarea', 'status-note')
  note.rows = 2
  note.placeholder = 'Kommentar …'
  note.value = entry.note || ''
  note.setAttribute('aria-label', `Kommentar zu ${key}`)

  // Beim Tippen gebündelt sichern, beim Schliessen sofort. Die Farbe folgt dem
  // Text: passt er zu keiner Notiz mehr, gilt die Farbe von „Custom“.
  note.addEventListener('input', () => {
    clearTimeout(noteSaveTimer)
    pendingNoteSave = () => {
      const text = note.value.trim()
      const color = text ? noteTemplateFor(text)?.color : null
      setEntry(key, text ? { note: text, noteColor: color ? validColor(color) : null } : { note: '', noteColor: null })
      flashSaved()
    }
    noteSaveTimer = setTimeout(flushPendingNote, 300)
    sync()
  })
  note.addEventListener('blur', flushPendingNote)
  // Enter speichert und schliesst, Shift+Enter macht einen Zeilenumbruch.
  note.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      closePopover()
    }
  })
  menu.appendChild(note)

  // Notizen: Klick ersetzt den Kommentar, übernimmt die Farbe. „Custom“ ist der
  // Standard (frei getippter Text). Als Liste mit vollem Text; bei vielen scrollt nur die Liste.
  const entries = noteTemplates().filter((t) => t && (t.custom || t.text))
  if (entries.length) {
    menu.appendChild(el('div', 'sm-label', 'Notizen'))
    const list = el('div', 'templates')
    for (const t of entries) {
      const item = el('button', 'template')
      item.type = 'button'
      item.title = t.custom ? 'Eigenen Text im Kommentarfeld schreiben' : t.text
      item.style.setProperty('--st-color', validColor(t.color))
      const dot = el('span', 'swatch')
      dot.style.setProperty('--st-color', validColor(t.color))
      const tick = icon(ICONS.check)
      tick.classList.add('tick')
      item.append(dot, el('span', 'template-text', t.custom ? t.text || 'Custom' : t.text), tick)
      syncers.push(() => {
        const current = note.value.trim()
        const isCustomNote = !!current && !entries.some((x) => !x.custom && x.text.trim() === current)
        item.classList.toggle('on', t.custom ? isCustomNote : current === t.text.trim())
      })
      item.addEventListener('click', () => {
        if (t.custom) {
          // Eigener Text: Farbe des Standards übernehmen und ins Feld schreiben.
          if (note.value.trim()) setEntry(key, { noteColor: validColor(t.color) })
          note.focus()
          note.select()
          return
        }
        clearTimeout(noteSaveTimer)
        pendingNoteSave = null
        setEntry(key, { note: t.text, noteColor: validColor(t.color) })
        note.value = t.text
        sync()
        flashSaved()
      })
      list.appendChild(item)
    }
    menu.appendChild(list)
  }

  const foot = el('div', 'sm-foot')
  const done = el('button', 'btn btn-primary sm-done', 'Fertig')
  done.type = 'button'
  done.addEventListener('click', () => closePopover())
  foot.append(el('span', 'sm-keys', 'Enter schliesst · Shift+Enter neue Zeile'), done)
  menu.appendChild(foot)
  sync()

  openPopover(menu, {
    anchor,
    className: 'status-pop',
    onClose: () => {
      clearTimeout(savedTimer)
      flushPendingNote() // erst sichern, dann wegräumen
      renderTickets(state.issues) // Status/Kommentar sofort auf der Karte zeigen
    }
  })
  setTimeout(() => note.focus(), 30)
}

/* ------------------------------------------------------------- karten */

function statusChip (issue) {
  const own = entryOf(issue.key).status
  const def = own ? statusDef(own) : null
  const chip = el('button', 'own-status')
  chip.type = 'button'

  if (def) {
    chip.style.setProperty('--st-color', validColor(def.color))
    if (def.id === 'todo') chip.appendChild(icon(ICONS.bang))
    else if (def.role === 'support') chip.appendChild(icon(ICONS.bubble))
    else if (def.role === 'customer' || def.id === 'waiting') chip.appendChild(icon(ICONS.hourglass))
    else if (def.role === 'done') chip.appendChild(icon(ICONS.check))
    chip.appendChild(el('span', null, def.label))
    chip.title = def.menu || def.label
    const auto = entryOf(issue.key).auto
    if (auto) {
      const when = auto.at ? new Date(auto.at) : null
      const at = when && !Number.isNaN(when.getTime()) ? ` (${fmtShortDate(when)} ${fmtTime(when)})` : ''
      chip.title += `\nAutomatisch gesetzt: ${auto.by ? `${auto.by} hat geschrieben` : 'du hast geantwortet'}${at}`
      chip.classList.add('auto')
    }
  } else if (own) {
    chip.classList.add('unknown')
    chip.textContent = '?'
    chip.title = 'Status wurde in den Einstellungen entfernt – neu wählen'
  } else {
    chip.classList.add('add')
    chip.appendChild(icon(entryOf(issue.key).note ? ICONS.bubble : ICONS.plus))
    chip.title = 'Eigenen Status oder Kommentar setzen'
  }

  chip.addEventListener('click', (e) => {
    e.stopPropagation() // sonst öffnet sich zusätzlich das Ticket
    openStatusMenu(chip, issue.key)
  })
  chip.addEventListener('contextmenu', (e) => e.stopPropagation())
  return chip
}

function card (issue, index, today, animate) {
  const node = el('div', 'card')
  node.dataset.key = issue.key
  if (statusDef(entryOf(issue.key).status)?.role === 'done') node.classList.add('is-done')
  node.title = issue.status ? `Jira-Status: ${issue.status}` : ''
  if (animate) stagger(node, index)
  node.addEventListener('click', () => openTicket(issue))
  node.addEventListener('contextmenu', (e) => {
    e.preventDefault()
    openContextMenu(issue, e.clientX, e.clientY)
  })

  const main = el('div', 'card-main')
  const top = el('div', 'card-top')
  top.append(el('span', 'key', issue.key), statusChip(issue))

  if (issue.reporter) {
    const user = el('span', 'card-user')
    user.append(icon(ICONS.user), el('span', null, issue.reporter))
    user.title = `Melder: ${issue.reporter}` + (issue.assignee ? `\nBearbeiter: ${issue.assignee}` : '')
    top.appendChild(user)
  }
  main.appendChild(top)
  main.appendChild(el('div', 'card-title', issue.summary))

  const entry = entryOf(issue.key)
  if (entry.note) {
    const note = el('div', 'card-note')
    note.appendChild(el('span', null, entry.note))
    note.title = entry.note
    // Farbe aus dem Text ableiten: weggetippte Notizen werden zu „Custom“.
    const noteColor = noteTemplateFor(entry.note)?.color
    if (HEX_COLOR.test(noteColor || '')) note.style.color = noteColor
    main.appendChild(note)
  }

  if (issue.due) {
    const due = new Date(issue.due)
    main.appendChild(el('div', `card-meta${due < today ? ' overdue' : ''}`, `fällig ${fmtShortDate(due)}`))
  }
  node.appendChild(main)

  const side = el('div', 'card-side')
  if (issue.priority) side.appendChild(el('span', `prio ${prioClass(issue.priority)}`, issue.priority))
  if (issue.updated) {
    const updated = new Date(issue.updated)
    if (!Number.isNaN(updated.getTime())) {
      const when = el('span', 'updated', relativeTime(updated))
      when.title = `Letzte Aktivität in Jira: ${fmtShortDate(updated)} ${fmtTime(updated)}`
      side.appendChild(when)
    }
  }
  if (side.childElementCount) node.appendChild(side)
  return node
}

/* ------------------------------------------------------------ gruppen */

const collapsedGroups = () => (Array.isArray(state.config.ticketCollapsed) ? state.config.ticketCollapsed : [])

/**
 * Tickets nach eigenem Status gruppieren – in der Reihenfolge der Einstellungen.
 * Innerhalb einer Gruppe gilt die gewählte Sortierung. Stati, die es nicht mehr
 * gibt, landen in einer eigenen Gruppe ganz unten.
 */
function groupIssues (sorted) {
  const groups = ownStatuses().map((s) => ({ id: s.id, def: s, issues: [] }))
  const byId = new Map(groups.map((g) => [g.id, g]))
  const none = groups.find((g) => g.def.default)
  const unknown = { id: '?', def: null, issues: [] }
  for (const issue of sorted) {
    const own = entryOf(issue.key).status
    const group = own ? byId.get(own) || unknown : none || unknown
    group.issues.push(issue)
  }
  return [...groups, unknown].filter((g) => g.issues.length)
}

let viewSaveTimer = null

/** Ansicht (Gruppen, Auf-/Zuklappen) sofort zeigen und gebündelt sichern. */
function saveTicketView (changes) {
  state.config = { ...state.config, ...changes }
  renderTickets(state.issues)
  clearTimeout(viewSaveTimer)
  viewSaveTimer = setTimeout(async () => {
    try {
      state.config = { ...(await api.setConfig(state.config)), ...changes }
    } catch (err) {
      api.log(`Ticket-Ansicht nicht gespeichert: ${err.message}`)
    }
  }, 400)
}

function groupHeader (group, collapsed) {
  const head = el('button', `ticket-group${collapsed ? ' collapsed' : ''}`)
  head.type = 'button'
  head.dataset.group = group.id
  head.title = collapsed ? 'Aufklappen' : 'Zuklappen'
  head.style.setProperty('--st-color', validColor(group.def?.color || '#5c626d'))
  const chevron = icon(ICONS.down)
  chevron.classList.add('tg-chevron')
  const dot = el('span', 'swatch')
  dot.style.setProperty('--st-color', validColor(group.def?.color || '#5c626d'))
  const label = group.def ? (group.def.default ? 'Kein Status' : group.def.label || group.def.menu) : 'Unbekannter Status'
  head.append(chevron, dot, el('span', 'tg-label', label), el('span', 'tg-count', String(group.issues.length)))
  if (group.def?.menu && !group.def.default) head.appendChild(el('span', 'tg-desc', group.def.menu))
  head.addEventListener('click', () => {
    const list = collapsedGroups().filter((id) => id !== group.id)
    if (!collapsed) list.push(group.id)
    saveTicketView({ ticketCollapsed: list })
  })
  return head
}

/**
 * Karten rendern. Bestehende Karten gleiten bei einer neuen Sortierung an
 * ihren Platz (FLIP); neue erscheinen gestaffelt.
 */
export function renderTickets (issues, { animate = false } = {}) {
  state.issues = issues
  const box = $('tickets')
  $('count-tickets').textContent = issues.length || ''

  if (!issues.length) {
    renderState(box, 'empty', state.config.jira.token
      ? 'Keine offenen Tickets. 🎉'
      : 'Jira noch nicht verbunden – Token in den Einstellungen hinterlegen.')
    return
  }

  const before = new Map([...box.querySelectorAll('.card')].map((c) => [c.dataset.key, c.getBoundingClientRect()]))
  const today = startOfDay(new Date())
  const searching = searchTerms().length > 0
  const sorted = sortIssues(searching ? issues.filter(matchesSearch) : issues)
  const makeCard = (issue, i) => card(issue, i, today, animate || !before.has(issue.key))
  updateSearchHits(sorted.length, issues.length)

  if (searching && !sorted.length) {
    renderState(box, 'empty', 'Kein Ticket passt zur Suche.')
  } else if (state.config.ticketGroup === false) {
    box.replaceChildren(...sorted.map(makeCard))
  } else {
    const nodes = []
    let i = 0
    for (const group of groupIssues(sorted)) {
      // Beim Suchen sind alle Gruppen offen – sonst wären Treffer versteckt.
      const collapsed = !searching && collapsedGroups().includes(group.id)
      nodes.push(groupHeader(group, collapsed))
      if (!collapsed) for (const issue of group.issues) nodes.push(makeCard(issue, i++))
    }
    box.replaceChildren(...nodes)
  }

  if (!animate && before.size) {
    for (const node of box.querySelectorAll('.card')) {
      const old = before.get(node.dataset.key)
      if (!old) continue
      const dy = old.top - node.getBoundingClientRect().top
      if (Math.abs(dy) < 1) continue
      node.style.transition = 'none'
      node.style.transform = `translateY(${dy}px)`
      node.getBoundingClientRect()
      node.style.transition = 'transform 0.4s var(--spring)'
      node.style.transform = ''
      node.addEventListener('transitionend', () => { node.style.transition = '' }, { once: true })
    }
  }
}

export const isStatusMenuOpen = () => isPopoverOpen('status-pop')

/* ------------------------------------------------------------- suche */

const normSearch = (text) => (text || '').toLocaleLowerCase('de-CH')
const searchTerms = () => normSearch($('ticket-search-input')?.value).split(/\s+/).filter(Boolean)

/**
 * Jedes Suchwort muss irgendwo vorkommen: Nummer (auch nur die Zahl), Titel,
 * Melder, Bearbeiter, Kommentar, eigener Status oder Jira-Status.
 */
function matchesSearch (issue) {
  const entry = entryOf(issue.key)
  const own = entry.status ? statusDef(entry.status) : null
  const text = normSearch([
    issue.key, issue.summary, issue.reporter, issue.assignee, issue.status, issue.type,
    entry.note, own?.label
  ].filter(Boolean).join('\n'))
  return searchTerms().every((term) => text.includes(term))
}

function updateSearchHits (hits, total) {
  const box = $('ticket-search-hits')
  if (box) box.textContent = searchTerms().length ? `${hits} / ${total}` : ''
}

export const isSearchOpen = () => !$('ticket-search').hidden

export function openSearch () {
  const bar = $('ticket-search')
  const input = $('ticket-search-input')
  bar.hidden = false
  $('search-tickets-btn').classList.add('active')
  input.focus()
  input.select()
}

export function closeSearch () {
  const input = $('ticket-search-input')
  const had = !!input.value
  input.value = ''
  $('ticket-search').hidden = true
  $('search-tickets-btn').classList.remove('active')
  input.blur()
  if (had && state.issues.length) renderTickets(state.issues)
}

export function initTicketSearch () {
  const input = $('ticket-search-input')
  const close = $('ticket-search-close')
  close.appendChild(icon(ICONS.x))
  close.addEventListener('click', closeSearch)
  $('search-tickets-btn').addEventListener('click', (e) => {
    e.stopPropagation()
    if (isSearchOpen()) closeSearch()
    else openSearch()
  })
  $('search-tickets-btn').addEventListener('dblclick', (e) => e.stopPropagation())

  input.addEventListener('input', () => { if (state.issues.length) renderTickets(state.issues) })
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      closeSearch()
    } else if (e.key === 'Enter') {
      // Enter öffnet den obersten Treffer.
      e.preventDefault()
      const first = document.querySelector('#tickets .card')
      const issue = first && state.issues.find((i) => i.key === first.dataset.key)
      if (issue) openTicket(issue)
    }
  })
}
