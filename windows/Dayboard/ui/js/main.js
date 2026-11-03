// Start der Oberfläche: HUB, Daten laden, Panels des Dayboards füllen, Fenster und Tastatur.

import { api, on } from './api.js'
import { state, normalizeTicketStatus, ensureDefaults, migrateStatusModel, saveConfig, configSaved } from './state.js'
import { $, fmtTime, icon, ICONS } from './util.js'
import { initLayout, layout, flushLayout } from './layout.js'
import { toggleExpanded } from './layout-expand.js'
import { handleZoomKey } from './layout-zoom.js'
import { renderTickets, refreshTicketTimes } from './tickets.js'
import { flushPendingNote, isStatusMenuOpen } from './ticket-status-menu.js'
import { initTicketSort, flushTicketView } from './ticket-sort.js'
import { applyAutoStatus } from './ticket-auto-status.js'
import { initTicketSearch, openSearch } from './ticket-search.js'
import { renderMeetings } from './meetings.js'
import { renderTodos, initTodos } from './todos.js'
import { initSettings, saveShortcut } from './settings.js'
import { initHub, openSettings, leaveSettings, isSettingsOpen, currentView, renderTiles } from './hub.js'
import { askNameIfMissing } from './welcome.js'
import { initTicketsTool } from './tickets-tool.js'
import { initAiChat } from './ai-chat.js'
import { initDesktop, flushDesktop } from './desktop.js'
import { initNotifications, loadNotifications } from './notifications.js'
import { closePopover, isPopoverOpen } from './popover.js'
import { renderState } from './panels.js'
import { showPatchNotes } from './patchnotes.js'
import { applyAppearance } from './appearance.js'

let refreshTimer = null
let firstLoad = true

/* ------------------------------------------------------------- laden */

/** Lädt die Tickets; true bei Erfolg. Auch ein Fehler der Brücke landet sichtbar im Panel. */
async function loadTickets () {
  if (!state.issues.length) renderState($('tickets'), 'loading')
  let res
  try {
    res = await api.fetchJira()
  } catch (err) {
    res = { ok: false, error: err.message }
  }
  loadNotifications()
  if (res.ok) {
    applyAutoStatus(res.items)
    renderTickets(res.items, { animate: firstLoad })
    // Wochenbericht im HUB nebenher nachladen – der Ticket-Abruf wartet nicht darauf.
    api.fetchWeekly().then((weekly) => {
      state.weekly = weekly
      renderTiles()
    }).catch(() => {})
    // Gelöste Tickets fürs KI-Gedächtnis nachtragen (lokal, höchstens alle 5 Minuten).
    api.ticketsLearn().catch(() => {})
  }
  else {
    api.log(`tickets laden FEHLER: ${res.error}`)
    renderState($('tickets'), 'error', res.error, loadTickets)
  }
  return res.ok
}

/** Lädt die Meetings; true bei Erfolg. */
async function loadMeetings () {
  const cal = state.config.calendar
  if (cal.source === 'ics' && !cal.icsUrl) {
    renderMeetings([], null)
    return true
  }
  if (!state.events.length) renderState($('meetings'), 'loading')
  let res
  try {
    res = await api.fetchCalendar()
  } catch (err) {
    res = { ok: false, error: err.message }
  }
  if (res.ok) renderMeetings(res.items, res.range, { animate: firstLoad })
  else {
    api.log(`meetings laden FEHLER: ${res.error}`)
    renderState($('meetings'), 'error', res.error, loadMeetings)
  }
  return res.ok
}

let refreshing = null
let refreshAgain = false

/**
 * Alles neu laden. Läuft schon ein Abruf (Intervall, Knopf und „nach dem
 * Speichern“ können sich treffen), startet kein zweiter daneben – es wird
 * genau einmal nachgeladen, sobald der laufende fertig ist.
 */
function refreshAll () {
  if (refreshing) {
    refreshAgain = true
    return refreshing
  }
  refreshing = runRefresh().finally(() => {
    refreshing = null
    if (refreshAgain) {
      refreshAgain = false
      refreshAll()
    }
  })
  return refreshing
}

async function runRefresh () {
  const btn = $('refresh')
  btn.classList.add('spinning')
  const results = await Promise.all([state.config.jira.token ? loadTickets() : true, loadMeetings()])
  firstLoad = false
  btn.classList.remove('spinning')
  // Statuszeile: Speicherfehler (problem) haben Vorrang; sonst ehrlich melden, ob der Abruf klappte.
  const info = $('synced')
  if (!info.classList.contains('problem')) {
    const ok = results.every(Boolean)
    info.textContent = ok ? `aktualisiert ${fmtTime(new Date())}` : `Abruf fehlgeschlagen ${fmtTime(new Date())}`
    info.classList.toggle('stale', !ok)
  }
  renderTiles() // Zahlen auf der Dayboard-Kachel
}

function scheduleRefresh () {
  clearInterval(refreshTimer)
  const minutes = Math.max(1, Number(state.config.refreshMinutes) || 10)
  refreshTimer = setInterval(refreshAll, minutes * 60_000)
}

/* ------------------------------------------------------------ uhr */

function updateClock () {
  $('today').textContent = new Date().toLocaleDateString('de-CH', {
    weekday: 'long', day: '2-digit', month: 'long', year: 'numeric'
  })
  // „läuft jetzt“ und „vor x Min.“ wandern mit der Uhr weiter.
  if (state.range) renderMeetings(state.events, state.range)
  if (!isStatusMenuOpen()) refreshTicketTimes()
}

/* --------------------------------------------------------- fenster */

function setMaximized (maximized) {
  document.body.classList.toggle('maximized', maximized)
  const btn = $('win-max')
  btn.replaceChildren(icon(maximized ? ICONS.restore : ICONS.maximize))
  btn.title = maximized ? 'Verkleinern' : 'Maximieren'
}

function initWindow () {
  $('win-min').addEventListener('click', () => api.minimize())
  $('win-max').addEventListener('click', async () => setMaximized(await api.toggleMaximize()))
  $('win-close').addEventListener('click', async () => {
    await flushAll()
    api.close()
  })
  on('window.state', (s) => setMaximized(s === 'maximized'))
  api.isMaximized().then(setMaximized).catch(() => {})

  // Fenstergrösse an den Kanten ändern (das Fenster hat keinen Systemrahmen).
  for (const edge of document.querySelectorAll('.resize-edge')) {
    edge.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return
      e.preventDefault()
      api.startResize(edge.dataset.edge)
    })
  }
}

/* ---------------------------------------------------------- update */

function initUpdates () {
  const toast = $('update-toast')
  const show = (version) => {
    $('update-version').textContent = version
    toast.hidden = false
  }
  on('update.ready', show)
  api.appInfo().then((info) => { if (info.pendingUpdate) show(info.pendingUpdate) }).catch(() => {})

  const install = async () => {
    $('update-apply').disabled = true
    $('update-apply').textContent = 'Wird installiert …'
    // Offenes zuerst sichern – danach startet die App neu.
    await flushAll()
    setTimeout(() => api.applyUpdate(), 400)
  }
  $('update-apply').addEventListener('click', install)
  // Beim Start gefundenes Update ohne Klick installieren (Einstellung „Updates automatisch installieren“).
  on('update.auto', (version) => { show(version); install() })
  $('update-later').addEventListener('click', () => { toast.hidden = true })
}

/* ------------------------------------------------------- schliessen */

/**
 * Alles noch Ausstehende wegschicken: offener Kommentar und die gebündelten
 * Speichervorgänge (Layout 300 ms, Sortierung/Ansicht 400 ms), dann auf die
 * Config-Kette warten. Höchstens 2 s – Schliessen soll nicht hängen.
 */
function flushAll () {
  flushPendingNote()
  flushLayout()
  flushTicketView()
  flushDesktop()
  return Promise.race([configSaved(), new Promise((resolve) => setTimeout(resolve, 2000))])
}

function initClosing () {
  // Der Host hält das Schliessen an (Alt+F4, Taskleiste …), bis hier alles geschickt ist.
  on('app.closing', async () => {
    await flushAll()
    api.close()
  })
  // Letzte Rettung beim Neuladen: was geht, sofort losschicken.
  window.addEventListener('beforeunload', () => { flushAll() })
}

/* ---------------------------------------------------------- tastatur */

function onKey (e) {
  if (handleZoomKey(e)) return
  const ctrl = e.ctrlKey || e.metaKey

  if (e.key === 'Escape') {
    if (document.querySelector('.tt-lightbox')) return // die Bildansicht schliesst sich selbst
    // Offenes Menü (z. B. ein Auswahlfeld) schliesst nur sich selbst.
    if (isPopoverOpen()) return closePopover()
    if (isSettingsOpen()) leaveSettings()
    else if (currentView() === 'dayboard' && layout.expanded && !document.activeElement?.matches('input, textarea')) toggleExpanded(layout.expanded)
  }
  if (ctrl && e.key === ',') { e.preventDefault(); openSettings() }
  if (ctrl && e.key.toLowerCase() === 's' && isSettingsOpen()) { e.preventDefault(); saveShortcut() }
  // Ab hier nur im Dayboard.
  if (currentView() !== 'dayboard') return
  if (ctrl && e.key.toLowerCase() === 'r') { e.preventDefault(); refreshAll() }
  if (ctrl && e.key.toLowerCase() === 'n') { e.preventDefault(); $('todo-input').focus() }
  if (ctrl && e.key.toLowerCase() === 'f') { e.preventDefault(); closePopover(); openSearch() }
}

/* ------------------------------------------------------------- start */

// Kein Fehler soll still verschwinden.
window.addEventListener('unhandledrejection', (e) => {
  api.log(`unbehandelt: ${e.reason?.message || e.reason}`).catch(() => {})
})
window.addEventListener('error', (e) => {
  api.log(`fehler: ${e.message} (${e.filename?.split('/').pop()}:${e.lineno})`).catch(() => {})
})

async function init () {
  initWindow()
  initHub()

  state.config = ensureDefaults(await api.getConfig())
  applyAppearance(state.config)
  if (migrateStatusModel(state.config)) {
    api.log(`status-ablauf eingerichtet: ${state.config.ownStatuses.map((s) => s.id).join(', ')}`)
    await saveConfig()
  }
  // Erster Start (auch nach dem Update auf den HUB): nach dem Namen fragen.
  await askNameIfMissing()
  renderTiles()
  state.todos = await api.getTodos()
  state.ticketStatus = normalizeTicketStatus(await api.getTicketStatus())

  await initLayout()
  initTodos()
  initTicketSort()
  initTicketSearch()
  initNotifications()
  initUpdates()
  initTicketsTool()
  initAiChat()
  initDesktop()
  showPatchNotes().catch(() => {})
  initSettings(() => {
    // Geänderte Stati und Notizen sofort auf den Karten zeigen – nicht erst,
    // wenn Jira wieder geantwortet hat.
    if (state.issues.length) renderTickets(state.issues)
    scheduleRefresh()
    refreshAll()
  })

  renderTodos({ animate: true })
  updateClock()
  setInterval(updateClock, 30_000)

  $('refresh').addEventListener('click', refreshAll)
  document.addEventListener('keydown', onKey)
  initClosing()
  document.addEventListener('contextmenu', (e) => {
    if (!e.target.closest('input, textarea')) e.preventDefault()
  })

  scheduleRefresh()

  if (!state.config.jira.token) {
    renderTickets([])
    openSettings('connections')
    await loadMeetings()
  } else {
    await refreshAll()
  }
}

init().catch((err) => {
  api.log(`init FEHLER: ${err.message}`)
  // Ohne style-Attribut: die CSP (style-src 'self') würde es blockieren.
  const banner = document.createElement('div')
  banner.className = 'error fatal-banner'
  banner.textContent = 'HUB konnte nicht starten. Details in debug.log.'
  document.body.appendChild(banner)
})
