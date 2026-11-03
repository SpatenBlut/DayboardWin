// HUB: Startseite mit den Werkzeugen als Kacheln und den Einstellungen als
// zweitem Reiter. Die Ansicht steht als data-view auf <html> („hub“ oder die
// id eines Werkzeugs) – CSS blendet damit .hub-only / .<id>-only / .tool-only
// aus. boot.js setzt die zuletzt offene Ansicht schon vor dem ersten Bild.

import { $, el, icon, fmtTime } from './util.js'
import { state } from './state.js'
import { api } from './api.js'
import { mountSettings, unmountSettings, guardLeave } from './settings.js'
import { greeting } from './welcome.js'
import { reportTile } from './weekly-report.js'
import { initSegmented } from './segmented.js'

const VIEW_KEY = 'hub.view'

/** Das Dayboard-Symbol (gleiches Motiv wie assets/dayboard.ico). */
const DAYBOARD_ICON = '<svg width="44" height="44" viewBox="0 0 256 256" aria-hidden="true"><defs><linearGradient id="ht-db" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7aa7ff"/><stop offset="1" stop-color="#6a4cf5"/></linearGradient></defs><rect x="8" y="8" width="240" height="240" rx="60" fill="url(#ht-db)"/><rect x="48" y="66" width="160" height="142" rx="26" fill="#fff"/><rect x="84" y="44" width="18" height="40" rx="9" fill="#fff"/><rect x="154" y="44" width="18" height="40" rx="9" fill="#fff"/><rect x="68" y="122" width="34" height="66" rx="9" fill="#5b8cff"/><rect x="111" y="122" width="34" height="44" rx="9" fill="#9a86ff"/><rect x="154" y="122" width="34" height="28" rx="9" fill="#c7d3f5"/></svg>'

const AI_ICON = '<svg width="44" height="44" viewBox="0 0 256 256" aria-hidden="true"><defs><linearGradient id="ht-ai" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f6a5ff"/><stop offset="1" stop-color="#7a5bff"/></linearGradient></defs><rect x="8" y="8" width="240" height="240" rx="60" fill="url(#ht-ai)"/><path d="M128 52l16 44 44 16-44 16-16 44-16-44-44-16 44-16z" fill="#fff"/><path d="M186 156l7 19 19 7-19 7-7 19-7-19-19-7 19-7z" fill="#fff" opacity=".8"/></svg>'

const TICKETS_ICON = '<svg width="44" height="44" viewBox="0 0 256 256" aria-hidden="true"><defs><linearGradient id="ht-tk" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffb86b"/><stop offset="1" stop-color="#ff6b8b"/></linearGradient></defs><rect x="8" y="8" width="240" height="240" rx="60" fill="url(#ht-tk)"/><rect x="52" y="64" width="152" height="30" rx="10" fill="#fff"/><rect x="52" y="113" width="152" height="30" rx="10" fill="#fff" opacity=".85"/><rect x="52" y="162" width="104" height="30" rx="10" fill="#fff" opacity=".7"/><circle cx="70" cy="79" r="7" fill="#ff6b8b"/></svg>'

const CHAT_ICON = '<svg width="44" height="44" viewBox="0 0 256 256" aria-hidden="true"><defs><linearGradient id="ht-ch" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#6ee7c8"/><stop offset="1" stop-color="#5b8cff"/></linearGradient></defs><rect x="8" y="8" width="240" height="240" rx="60" fill="url(#ht-ch)"/><path d="M62 70h132a14 14 0 0 1 14 14v70a14 14 0 0 1-14 14h-70l-34 28v-28H62a14 14 0 0 1-14-14V84a14 14 0 0 1 14-14z" fill="#fff"/><circle cx="96" cy="119" r="10" fill="#5b8cff"/><circle cx="128" cy="119" r="10" fill="#5b8cff" opacity=".75"/><circle cx="160" cy="119" r="10" fill="#5b8cff" opacity=".5"/></svg>'

const PLUS_ICON = '<svg width="22" height="22" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>'

/**
 * Die Werkzeuge im HUB. size: Kachelgrösse im Raster (large = 2×2, wide = 2×1, sonst 1×1).
 * Neue Werkzeuge hier eintragen; soon = noch nicht verfügbar, nur angekündigt.
 */
const TOOLS = [
  { id: 'dayboard', title: 'Dayboard', desc: 'Tickets, Meetings und Todos an einem Ort.', size: 'large', icon: DAYBOARD_ICON, stats: dayboardStats },
  { id: 'tickets', title: 'Tickets', desc: 'Der ganze Service Desk auf einen Blick – neueste oben, mit Verlauf und Kommentaren.', size: 'wide', icon: TICKETS_ICON, stats: ticketsStats },
  { id: 'chat', title: 'KI-Chat', desc: 'Mit der lokalen KI chatten – oder über einen Cloud-Anbieter wie DeepSeek. Zeigt Tempo, Tokens und Denkzeit.', size: 'wide', icon: CHAT_ICON, stats: chatStats },
  { id: 'ticket-ai', title: 'Ticket-KI', desc: 'Tickets automatisch analysieren und lösen lassen.', size: 'wide', icon: AI_ICON, soon: true }
]

const TAB_KEY = 'hub.tab'
const TABS = ['tools', 'desktop', 'settings']
let tab = 'tools'
let returnTo = null // Ansicht, aus der die Einstellungen geöffnet wurden (Esc führt dorthin zurück)

/** Ansichten, die es gibt: der HUB selbst und jedes verfügbare Werkzeug. */
export const VIEWS = ['hub', ...TOOLS.filter((t) => !t.soon).map((t) => t.id)]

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
  if (view === 'hub') renderTiles()
  else if (tab === 'settings') showTab('tools')
  for (const fn of viewListeners) fn(view)
}

const tabListeners = []
/** Wer wissen muss, wann ein Reiter sichtbar wird (z. B. der Desktop zum Laden). */
export const onTab = (fn) => tabListeners.push(fn)
export const currentTab = () => tab

export function showTab (next) {
  if (!TABS.includes(next)) next = 'tools'
  if (next !== 'settings') returnTo = null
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
}

/** Einstellungen im HUB öffnen – auf einer bestimmten Seite oder der zuletzt gewählten. */
export function openSettings (page) {
  // Schon offen: nur die Seite wechseln, Ungespeichertes bleibt stehen.
  if (isSettingsOpen() && !page) return
  const from = currentView() === 'dayboard' ? 'dayboard' : returnTo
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
  const stats = [[String(state.issues.length), 'in der Queue']]
  if (fresh) stats.push([String(fresh), fresh === 1 ? 'neu heute' : 'neu seit gestern'])
  return stats
}

function chatStats () {
  const { answers, tps, cloud } = state.chat
  if (!answers) return cloud ? [['Cloud', cloud]] : [['lokal', 'nichts verlässt den PC']]
  return [[tps.toLocaleString('de-CH', { maximumFractionDigits: 1 }), 'Tokens/s im Schnitt'], [String(answers), answers === 1 ? 'Antwort' : 'Antworten']]
}

function dayboardStats () {
  const stats = []
  if (state.issues.length) stats.push([String(state.issues.length), state.issues.length === 1 ? 'Ticket' : 'Tickets'])
  const open = state.todos.filter((t) => !t.done).length
  stats.push([String(open), open === 1 ? 'Todo offen' : 'Todos offen'])
  const now = new Date()
  const next = state.events
    .filter((ev) => !ev.allDay && new Date(ev.end) > now)
    .sort((a, b) => new Date(a.start) - new Date(b.start))[0]
  if (next) {
    const start = new Date(next.start)
    const sameDay = start.toDateString() === now.toDateString()
    stats.push([start <= now ? 'jetzt' : sameDay ? fmtTime(start) : start.toLocaleDateString('de-CH', { weekday: 'short' }), next.summary || 'Meeting'])
  }
  return stats
}

function tile (tool, index) {
  const node = el(tool.soon ? 'div' : 'button', `hub-tile size-${tool.size || 'small'}${tool.soon ? ' soon' : ''}`)
  node.style.setProperty('--i', String(index))
  if (!tool.soon) {
    node.type = 'button'
    node.addEventListener('click', () => showView(tool.id))
  }

  const head = el('div', 'hub-tile-head')
  head.appendChild(icon(tool.icon))
  if (tool.soon) head.appendChild(el('span', 'hub-badge', 'Bald'))
  node.appendChild(head)

  const text = el('div', 'hub-tile-text')
  text.append(el('h3', null, tool.title), el('p', null, tool.desc))
  node.appendChild(text)

  const stats = tool.stats?.() || []
  if (stats.length) {
    const row = el('div', 'hub-stats')
    for (const [value, label] of stats) {
      const stat = el('div', 'hub-stat')
      stat.append(el('strong', null, value), el('span', null, label))
      row.appendChild(stat)
    }
    node.appendChild(row)
  }
  if (!tool.soon) node.appendChild(el('span', 'hub-open', 'Öffnen →'))
  return node
}

export function renderTiles () {
  if (currentView() !== 'hub' || tab !== 'tools') return
  const grid = $('hub-grid')
  // Neu zeichnen (z. B. nach dem Laden der Zahlen) ohne die Kacheln erneut einfliegen zu lassen.
  grid.classList.toggle('settled', grid.childElementCount > 0)
  const tiles = TOOLS.map(tile)
  // Wochenbericht direkt unter dem Dayboard.
  tiles.splice(1, 0, reportTile(1))
  grid.replaceChildren(...tiles)
  const more = el('div', 'hub-tile size-small more')
  more.style.setProperty('--i', String(tiles.length))
  more.append(icon(PLUS_ICON), el('span', null, 'Weitere Werkzeuge folgen'))
  grid.appendChild(more)

  $('hub-greeting').textContent = greeting()
  $('hub-date').textContent = new Date().toLocaleDateString('de-CH', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' })
}

export function initHub () {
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
  let saved = 'tools'
  try { saved = localStorage.getItem(TAB_KEY) || 'tools' } catch { /* Standard */ }
  showTab(saved === 'desktop' ? 'desktop' : 'tools')
  // Ansicht vom letzten Start (boot.js) übernehmen und alle Werkzeuge informieren.
  showView(currentView())
}
