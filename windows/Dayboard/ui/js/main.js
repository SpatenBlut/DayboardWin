// Start der Oberfläche: HUB, Daten laden, Panels des Dayboards füllen, Fenster und Tastatur.

import { api, on } from './api.js'
import { state, normalizeTicketStatus, ensureDefaults, migrateStatusModel } from './state.js'
import { $, fmtTime, icon, ICONS } from './util.js'
import { initLayout, layout } from './layout.js'
import { toggleExpanded } from './layout-expand.js'
import { handleZoomKey } from './layout-zoom.js'
import { renderTickets } from './tickets.js'
import { flushPendingNote, isStatusMenuOpen } from './ticket-status-menu.js'
import { initTicketSort } from './ticket-sort.js'
import { applyAutoStatus } from './ticket-auto-status.js'
import { initTicketSearch, openSearch } from './ticket-search.js'
import { renderMeetings } from './meetings.js'
import { renderTodos, initTodos } from './todos.js'
import { initSettings } from './settings.js'
import { initHub, openSettings, leaveSettings, isSettingsOpen, currentView, renderTiles } from './hub.js'
import { askNameIfMissing } from './welcome.js'
import { initNotifications, loadNotifications } from './notifications.js'
import { closePopover, isPopoverOpen } from './popover.js'
import { renderState } from './panels.js'
import { showPatchNotes } from './patchnotes.js'
import { applyAppearance } from './appearance.js'

let refreshTimer = null
let firstLoad = true

/* ------------------------------------------------------------- laden */

async function loadTickets () {
  if (!state.issues.length) renderState($('tickets'), 'loading')
  const res = await api.fetchJira()
  loadNotifications()
  if (res.ok) {
    applyAutoStatus(res.items)
    renderTickets(res.items, { animate: firstLoad })
    // Wochenbericht im HUB nebenher nachladen – der Ticket-Abruf wartet nicht darauf.
    api.fetchWeekly().then((weekly) => {
      state.weekly = weekly
      renderTiles()
    }).catch(() => {})
  }
  else renderState($('tickets'), 'error', res.error, loadTickets)
}

async function loadMeetings () {
  const cal = state.config.calendar
  if (cal.source === 'ics' && !cal.icsUrl) return renderMeetings([], null)
  if (!state.events.length) renderState($('meetings'), 'loading')
  const res = await api.fetchCalendar()
  if (res.ok) renderMeetings(res.items, res.range, { animate: firstLoad })
  else renderState($('meetings'), 'error', res.error, loadMeetings)
}

async function refreshAll () {
  const btn = $('refresh')
  btn.classList.add('spinning')
  await Promise.allSettled([state.config.jira.token ? loadTickets() : Promise.resolve(), loadMeetings()])
  firstLoad = false
  btn.classList.remove('spinning')
  const info = $('synced')
  if (!info.classList.contains('problem')) info.textContent = `aktualisiert ${fmtTime(new Date())}`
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
  if (state.issues.length && !isStatusMenuOpen()) renderTickets(state.issues)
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
  $('win-close').addEventListener('click', () => {
    flushPendingNote()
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

  const install = () => {
    // Offenen Kommentar zuerst sichern – danach startet die App neu.
    flushPendingNote()
    $('update-apply').disabled = true
    $('update-apply').textContent = 'Wird installiert …'
    setTimeout(() => api.applyUpdate(), 400)
  }
  $('update-apply').addEventListener('click', install)
  // Beim Start gefundenes Update ohne Klick installieren (Einstellung „Updates automatisch installieren“).
  on('update.auto', (version) => { show(version); install() })
  $('update-later').addEventListener('click', () => { toast.hidden = true })
}

/* ---------------------------------------------------------- tastatur */

function onKey (e) {
  if (handleZoomKey(e)) return
  const ctrl = e.ctrlKey || e.metaKey

  if (e.key === 'Escape') {
    // Offenes Menü (z. B. ein Auswahlfeld) schliesst nur sich selbst.
    if (isPopoverOpen()) return closePopover()
    if (isSettingsOpen()) leaveSettings()
    else if (currentView() === 'dayboard' && layout.expanded && !document.activeElement?.matches('input, textarea')) toggleExpanded(layout.expanded)
  }
  if (ctrl && e.key === ',') { e.preventDefault(); openSettings() }
  // Ab hier nur im Dayboard.
  if (currentView() !== 'dayboard') return
  if (ctrl && e.key.toLowerCase() === 'r') { e.preventDefault(); refreshAll() }
  if (ctrl && e.key.toLowerCase() === 'n') { e.preventDefault(); $('todo-input').focus() }
  if (ctrl && e.key.toLowerCase() === 'f') { e.preventDefault(); closePopover(); openSearch() }
}

/* ------------------------------------------------------------- start */

async function init () {
  initWindow()
  initHub()

  state.config = ensureDefaults(await api.getConfig())
  applyAppearance(state.config)
  if (migrateStatusModel(state.config)) {
    api.log(`status-ablauf eingerichtet: ${state.config.ownStatuses.map((s) => s.id).join(', ')}`)
    state.config = ensureDefaults(await api.setConfig(state.config))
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
  // Letzte Rettung: beim Schliessen noch Offenes wegschreiben.
  window.addEventListener('beforeunload', flushPendingNote)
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
  document.body.insertAdjacentHTML('beforeend', '<div class="error" style="position:fixed;bottom:16px;left:16px;right:16px">HUB konnte nicht starten. Details in debug.log.</div>')
})
