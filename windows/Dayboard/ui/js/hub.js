// HUB: Startseite mit den Werkzeugen als Kacheln und den Einstellungen als
// zweitem Reiter. Die Ansicht steht als data-view auf <html> („hub“ oder die
// id eines Werkzeugs) – CSS blendet damit .hub-only / .<id>-only / .tool-only
// aus. boot.js setzt die zuletzt offene Ansicht schon vor dem ersten Bild.

import { $, el, icon } from './util.js'
import { state, onData } from './state.js'
import { api } from './api.js'
import { mountSettings, unmountSettings, guardLeave } from './settings.js'
import { greeting } from './welcome.js'
import { reportTile, dailyTile, REPORT_FIELDS, DAILY_FIELDS } from './weekly-report.js'
import { tasksTile } from './tasks.js'
import { initSegmented } from './segmented.js'
import { layoutTiles, fieldOn, orderTiles, resetLayout } from './hub-layout.js'
import { moved, setRestorer, initNav } from './nav.js'
import { editControls, startTileDrag, isDraggingTile, onPress, addTile, openTilePicker, pressedJustNow } from './hub-edit.js'

const VIEW_KEY = 'hub.view'

const AI_ICON = '<svg width="44" height="44" viewBox="0 0 256 256" aria-hidden="true"><defs><linearGradient id="ht-ai" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f6a5ff"/><stop offset="1" stop-color="#7a5bff"/></linearGradient></defs><rect x="8" y="8" width="240" height="240" rx="60" fill="url(#ht-ai)"/><path d="M128 52l16 44 44 16-44 16-16 44-16-44-44-16 44-16z" fill="#fff"/><path d="M186 156l7 19 19 7-19 7-7 19-7-19-19-7 19-7z" fill="#fff" opacity=".8"/></svg>'

const TICKETS_ICON = '<svg width="44" height="44" viewBox="0 0 256 256" aria-hidden="true"><defs><linearGradient id="ht-tk" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffb86b"/><stop offset="1" stop-color="#ff6b8b"/></linearGradient></defs><rect x="8" y="8" width="240" height="240" rx="60" fill="url(#ht-tk)"/><rect x="52" y="64" width="152" height="30" rx="10" fill="#fff"/><rect x="52" y="113" width="152" height="30" rx="10" fill="#fff" opacity=".85"/><rect x="52" y="162" width="104" height="30" rx="10" fill="#fff" opacity=".7"/><circle cx="70" cy="79" r="7" fill="#ff6b8b"/></svg>'

const CHAT_ICON = '<svg width="44" height="44" viewBox="0 0 256 256" aria-hidden="true"><defs><linearGradient id="ht-ch" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#6ee7c8"/><stop offset="1" stop-color="#5b8cff"/></linearGradient></defs><rect x="8" y="8" width="240" height="240" rx="60" fill="url(#ht-ch)"/><path d="M62 70h132a14 14 0 0 1 14 14v70a14 14 0 0 1-14 14h-70l-34 28v-28H62a14 14 0 0 1-14-14V84a14 14 0 0 1 14-14z" fill="#fff"/><circle cx="96" cy="119" r="10" fill="#5b8cff"/><circle cx="128" cy="119" r="10" fill="#5b8cff" opacity=".75"/><circle cx="160" cy="119" r="10" fill="#5b8cff" opacity=".5"/></svg>'

const PLUS_ICON = '<svg width="22" height="22" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>'

/**
 * Die Werkzeuge im HUB. Grösse und Reihenfolge stehen in hub-layout.js (large = 2×2,
 * wide = 2×1, small = 1×1). Neue Werkzeuge hier und dort eintragen.
 * fields: was sich auf der Kachel ein- und ausblenden lässt.
 */
const TOOLS = [
  { id: 'tickets', title: 'Tickets', desc: 'Der ganze Service Desk auf einen Blick – neueste oben, mit Verlauf, Kommentaren und Notizen.', icon: TICKETS_ICON, stats: ticketsStats, fields: [['desc', 'Beschreibung'], ['queue', 'In der Queue'], ['fresh', 'Neue Tickets']] },
  { id: 'chat', title: 'KI-Chat', desc: 'Mit der lokalen KI chatten – oder über Claude oder einen Cloud-Anbieter wie DeepSeek. Zeigt Tempo, Tokens und Denkzeit.', icon: CHAT_ICON, stats: chatStats, fields: [['desc', 'Beschreibung'], ['stats', 'Zahlen']] },
  { id: 'ticket-ai', title: 'Ticket-KI', desc: 'Fragen zu Tickets und zur Firmendokumentation – lokal oder mit Claude, ändert nur lokale Daten.', icon: AI_ICON, stats: ticketAiStats, fields: [['desc', 'Beschreibung'], ['stats', 'Zahlen']] }
]

/** Alle Kacheln: Werkzeuge, Berichte und Aufgaben. „Hinzufügen“ erscheint nur beim Bearbeiten (moreTile). */
const TILES = {
  ...Object.fromEntries(TOOLS.map((t) => [t.id, { title: t.title, fields: t.fields, render: (i, size) => tile(t, i, size) }])),
  report: { title: 'Wochenbericht', fields: REPORT_FIELDS, render: (i, size) => reportTile(i, size) },
  daily: { title: 'Tagesbericht', fields: DAILY_FIELDS, render: (i, size) => dailyTile(i, size) },
  tasks: { title: 'Deine Aufgaben', render: (i, size) => tasksTile(i, size, { editing }) }
}

let editing = false // Bearbeitungsmodus: Kacheln wackeln, lassen sich ziehen und ändern

const TAB_KEY = 'hub.tab'
const TABS = ['tools', 'desktop', 'settings']
let tab = 'tools'
let returnTo = null // Ansicht, aus der die Einstellungen geöffnet wurden (Esc führt dorthin zurück)

/** Ansichten, die es gibt: der HUB selbst und jedes Werkzeug. */
export const VIEWS = ['hub', ...TOOLS.map((t) => t.id)]

export const currentView = () => (VIEWS.includes(document.documentElement.dataset.view) ? document.documentElement.dataset.view : 'hub')
export const isSettingsOpen = () => currentView() === 'hub' && tab === 'settings'

const viewListeners = []
/** Werkzeuge melden sich hier an, um zu erfahren, wann sie sichtbar werden (z. B. zum Laden). */
export const onView = (fn) => viewListeners.push(fn)

export function showView (view) {
  if (!VIEWS.includes(view)) view = 'hub'
  document.documentElement.dataset.view = view
  try {
    localStorage.setItem(VIEW_KEY, view)
  } catch {
    // Ohne Zwischenspeicher startet die App im HUB.
  }
  $('crumb-title').textContent = TOOLS.find((t) => t.id === view)?.title || ''
  moved({ view, tab })
  if (view === 'hub') renderTiles()
  else {
    setEditing(false)
    if (tab === 'settings') showTab('tools')
  }
  for (const fn of viewListeners) fn(view)
}

const tabListeners = []
/** Wer wissen muss, wann ein Reiter sichtbar wird (z. B. der Desktop zum Laden). */
export const onTab = (fn) => tabListeners.push(fn)
export const currentTab = () => tab

function showTab (next) {
  if (!TABS.includes(next)) next = 'tools'
  if (next !== 'settings') returnTo = null
  if (next !== 'tools') setEditing(false)
  if (tab === 'settings' && next !== 'settings') unmountSettings()
  tab = next
  for (const btn of document.querySelectorAll('.hub-tabs button')) {
    const active = btn.dataset.tab === next
    btn.classList.toggle('active', active)
    btn.setAttribute('aria-selected', String(active))
  }
  $('hub-tools').hidden = next !== 'tools'
  $('hub-desktop').hidden = next !== 'desktop'
  $('hub-settings').hidden = next !== 'settings'
  // Werkzeuge oder Desktop merken – wer den Desktop nutzt, landet beim nächsten Start dort.
  if (next !== 'settings') {
    try { localStorage.setItem(TAB_KEY, next) } catch { /* nur Komfort */ }
  }
  if (next === 'tools') renderTiles()
  for (const fn of tabListeners) fn(next)
  if (currentView() === 'hub') moved({ tab: next })
}

/** Einstellungen im HUB öffnen – auf einer bestimmten Seite oder der zuletzt gewählten. */
export function openSettings (page) {
  // Schon offen: nur die Seite wechseln, Ungespeichertes bleibt stehen.
  if (isSettingsOpen() && !page) return
  // Aus einem Werkzeug geöffnet: Esc führt dorthin zurück.
  const from = currentView() !== 'hub' ? currentView() : returnTo
  if (currentView() !== 'hub') showView('hub')
  showTab('settings')
  returnTo = from
  mountSettings($('hub-settings'), page).catch((err) => api.log(`einstellungen öffnen FEHLER: ${err.message}`))
}

/** Einstellungen verlassen dürfen – bei Ungespeichertem erst nach Rückfrage. */
const mayLeaveSettings = async () => !isSettingsOpen() || await guardLeave()

/** Esc in den Einstellungen: zurück dorthin, wo man herkam. */
export async function leaveSettings () {
  if (!(await mayLeaveSettings())) return
  const back = returnTo
  showTab('tools')
  if (back) showView(back)
}

/* ------------------------------------------------------------- kacheln */

function ticketsStats () {
  const fresh = state.issues.filter((i) => Date.now() - Date.parse(i.created || '') < 86_400_000).length
  const stats = [[String(state.issues.length), 'in der Queue', 'queue']]
  if (fresh) stats.push([String(fresh), fresh === 1 ? 'neu heute' : 'neu seit gestern', 'fresh'])
  return stats
}

function chatStats () {
  const { answers, tps, cloud } = state.chat
  if (!answers) return cloud ? [['Cloud', cloud]] : [['lokal', 'Websuche nur auf Wunsch']]
  return [[tps.toLocaleString('de-CH', { maximumFractionDigits: 1 }), 'Tokens/s im Schnitt'], [String(answers), answers === 1 ? 'Antwort' : 'Antworten']]
}

function ticketAiStats () {
  const pages = (state.knowledge?.pages || 0) + (state.knowledge?.vaultPages || 0)
  return pages
    ? [[pages.toLocaleString('de-CH'), pages === 1 ? 'Seite oder Notiz' : 'Seiten und Notizen']]
    : [['Chat', 'lokal oder mit Claude']]
}

function tile (tool, index, size) {
  // Im Bearbeitungsmodus kein Knopf: Knöpfe in Knöpfen klicken unzuverlässig, und öffnen soll sie dort nichts.
  const node = el(editing ? 'div' : 'button', `hub-tile size-${size}`)
  node.style.setProperty('--i', String(index))
  if (!editing) {
    node.type = 'button'
    node.addEventListener('click', () => showView(tool.id))
  }

  const head = el('div', 'hub-tile-head')
  head.appendChild(icon(tool.icon))
  node.appendChild(head)

  const text = el('div', 'hub-tile-text')
  text.append(el('h3', null, tool.title))
  if (fieldOn(tool.id, 'desc')) text.appendChild(el('p', null, tool.desc))
  node.appendChild(text)

  const stats = (tool.stats?.() || []).filter(([, , key]) => fieldOn(tool.id, key || 'stats')).slice(0, size === 'small' ? 1 : undefined)
  if (stats.length) {
    const row = el('div', 'hub-stats')
    for (const [value, label] of stats) {
      const stat = el('div', 'hub-stat')
      stat.append(el('strong', null, value), el('span', null, label))
      row.appendChild(stat)
    }
    node.appendChild(row)
  }
  if (!editing) node.appendChild(el('span', 'hub-open', 'Öffnen →'))
  return node
}

/** Nur beim Bearbeiten: ein Klick zeigt alle entfernten Kacheln als Vorschau, ein weiterer holt eine zurück. */
function moreTile (index, hidden) {
  const more = el(hidden.length ? 'button' : 'div', 'hub-tile size-small more')
  more.style.setProperty('--i', String(index))
  more.dataset.tile = 'more'
  more.append(icon(PLUS_ICON), el('span', null, hidden.length ? 'Werkzeug hinzufügen' : 'Alle Werkzeuge sind da'))
  if (hidden.length) {
    more.type = 'button'
    onPress(more, () => openTilePicker(
      more,
      hidden.map((entry) => ({ id: entry.id, title: TILES[entry.id].title, preview: TILES[entry.id].render(0, 'wide') })),
      (id) => addTile($('hub-grid'), id, renderTiles)
    ))
  }
  return more
}

/* ------------------------------------------------------ bearbeitungsmodus */

export const isHubEditing = () => editing

export function setEditing (on) {
  if (editing === on) return
  editing = on
  $('hub-grid').classList.toggle('editing', on)
  $('hub-edit-bar').hidden = !on
  $('hub-date').hidden = on
  renderTiles()
}

export function renderTiles () {
  if (currentView() !== 'hub' || tab !== 'tools' || isDraggingTile()) return
  const grid = $('hub-grid')
  // Neu zeichnen (z. B. nach dem Laden der Zahlen) ohne die Kacheln erneut einfliegen zu lassen.
  grid.classList.toggle('settled', grid.childElementCount > 0)
  const entries = layoutTiles()
  const shown = entries.filter((t) => !t.hidden)
  const nodes = shown.map((entry, index) => {
    const def = TILES[entry.id]
    const node = def.render(index, entry.size)
    node.dataset.tile = entry.id
    if (editing) node.appendChild(editControls(entry, def, renderTiles))
    return node
  })
  if (editing) nodes.push(moreTile(shown.length, entries.filter((t) => t.hidden)))
  grid.replaceChildren(...nodes)

  $('hub-greeting').textContent = greeting()
  $('hub-date').textContent = new Date().toLocaleDateString('de-CH', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' })
}

function initEditing () {
  const tools = $('hub-tools')
  const grid = $('hub-grid')
  // Doppelklick auf freie Fläche schaltet um, wie auf dem Schreibtisch beim Mac.
  tools.addEventListener('dblclick', (e) => {
    if (e.target.closest('.hub-tile, button, .hub-edit-bar') || pressedJustNow()) return
    window.getSelection()?.removeAllRanges()
    setEditing(!editing)
  })
  grid.addEventListener('pointerdown', (e) => {
    if (editing) startTileDrag(e, grid, (ids) => { orderTiles(ids) })
  })
  $('hub-edit-done').addEventListener('click', () => setEditing(false))
  $('hub-edit-reset').addEventListener('click', () => {
    resetLayout()
    renderTiles()
  })
  // Neue Zahlen und Aufgaben auf die Kacheln bringen.
  onData(renderTiles)
}

/** Zurück/Vor (nav.js): Ansicht und Reiter wiederherstellen. Ungespeicherte Einstellungen fragen erst. */
async function restorePlace (place) {
  const toSettings = place.view === 'hub' && place.tab === 'settings'
  if (!toSettings && !(await mayLeaveSettings())) return false
  if (toSettings) {
    openSettings()
    return true
  }
  if (tab === 'settings') showTab('tools')
  if (place.view === 'hub') {
    showView('hub')
    showTab(place.tab === 'desktop' ? 'desktop' : 'tools')
  } else {
    showView(place.view)
  }
  return true
}

export function initHub () {
  setRestorer(restorePlace)
  initNav()
  $('go-hub').addEventListener('click', async () => {
    if (!(await mayLeaveSettings())) return
    if (tab === 'settings') showTab('tools')
    showView('hub')
  })
  for (const btn of document.querySelectorAll('.hub-tabs button')) {
    btn.addEventListener('click', async () => {
      if (btn.dataset.tab === 'settings') return openSettings()
      if (await mayLeaveSettings()) showTab(btn.dataset.tab)
    })
  }
  initSegmented(document.querySelector('.hub-tabs'))
  initEditing()
  let saved = 'tools'
  try { saved = localStorage.getItem(TAB_KEY) || 'tools' } catch { /* Standard */ }
  showTab(saved === 'desktop' ? 'desktop' : 'tools')
  // Ansicht vom letzten Start (boot.js) übernehmen und alle Werkzeuge informieren.
  showView(currentView())
}
