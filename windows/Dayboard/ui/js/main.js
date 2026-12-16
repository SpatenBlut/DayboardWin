// Start der Oberfläche: HUB, Daten laden (Tickets, Termine, Todos für Desktop und Werkzeuge), Fenster und Tastatur.

import { api, on } from './api.js'
import { checkNotebooksWithAi } from './ticket-checklist.js'
import { migrateParams } from './pipeline-params.js'
import { state, normalizeTicketStatus, ensureDefaults, migrateStatusModel, migratePipelines, migrateOnboarding, saveConfig, configSaved, dataChanged, markPipelines } from './state.js'
import { $, el, fmtTime, icon, ICONS } from './util.js'
import { flushPendingNote } from './ticket-status-menu.js'
import { applyAutoStatus, clearResolved } from './ticket-auto-status.js'
import { autoGenerateTasks } from './tasks.js'
import { afterRefresh } from './pipeline-automations.js'
import { loadEndpoints } from './endpoints.js'
import { syncLanguage, translateStatic, t } from './i18n.js'
import { initSettings, isSettingsDirty, saveShortcut, refreshLabel, refreshMinutes, refreshSteps, refreshMinutesChanged } from './settings.js'
import { initHub, openSettings, leaveSettings, isSettingsOpen, currentView, renderTiles, isHubEditing, setEditing } from './hub.js'
import { setupIfNeeded, adoptCompany, isSetupOpen } from './setup-wizard.js'
import { loadCompany, watchCompany, usedStatuses } from './company.js'
import { watchMine } from './my-profile.js'
import { notOthers } from './team-view.js'
import { initTicketsTool } from './tickets-tool.js'
import { initTicketAi } from './ticket-ai.js'
import { initDesktop, flushDesktop } from './desktop.js'
import { initNotifications, loadNotifications } from './notifications.js'
import { closePopover, isPopoverOpen, openPopover, menuItem, menuHead } from './popover.js'
import { showPatchNotes } from './patchnotes.js'
import { applyAppearance } from './appearance.js'
import { initTeamSync } from './team-sync.js'
import { initKeepTyping } from './keep-typing.js'

let refreshTimer = null

/* ------------------------------------------------------------- laden */

/** Lädt die Tickets; true bei Erfolg. Ein Fehlschlag steht danach in der Titelleiste. */
async function loadTickets () {
  let res
  try {
    res = await api.fetchJira()
  } catch (err) {
    res = { ok: false, error: err.message }
  }
  loadNotifications()
  if (res.ok) {
    // Den Stand von Tickets anderer Teammitglieder führen diese selbst.
    const mine = notOthers(res.items)
    applyAutoStatus(mine)
    markPipelines(mine)
    checkNotebooksWithAi(mine)
    state.issues = res.items
    dataChanged()
    // Automationen der Pipelines: neue Kommentare und „bei jedem Abruf“.
    afterRefresh(mine)
    // Status und Notizen erledigter Tickets räumt der HUB selbst ab.
    clearResolved(res.items)
    autoGenerateTasks()
    // Wochenbericht im HUB nebenher nachladen – der Ticket-Abruf wartet nicht darauf.
    api.fetchWeekly().then((weekly) => {
      state.weekly = weekly
      renderTiles()
    }).catch(() => {})
    // Gelöste Tickets fürs KI-Gedächtnis nachtragen (lokal, höchstens alle 5 Minuten).
    api.ticketsLearn().catch(() => {})
    // Verläufe der offenen Tickets im Vault der Ticket-KI nachführen (AI\tickets, nur Geändertes).
    api.ticketAiArchive(res.items.map((i) => ({ key: i.key, stamp: `${i.status || ''}|${i.lastComment?.id || ''}|${i.assignee || ''}` }))).catch(() => {})
  }
  else {
    api.log(`tickets laden FEHLER: ${res.error}`)
  }
  return res.ok
}

/** Lädt die Meetings; true bei Erfolg. */
async function loadMeetings () {
  const cal = state.config.calendar
  if (cal.source === 'ics' && !cal.icsUrl) {
    state.events = []
    dataChanged()
    return true
  }
  let res
  try {
    res = await api.fetchCalendar()
  } catch (err) {
    res = { ok: false, error: err.message }
  }
  if (res.ok) {
    state.events = res.items
    if (res.range) state.range = res.range
    dataChanged()
  } else {
    api.log(`meetings laden FEHLER: ${res.error}`)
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
  btn.classList.remove('spinning')
  // Statuszeile: Speicherfehler (problem) haben Vorrang; sonst ehrlich melden, ob der Abruf klappte.
  const info = $('synced')
  if (!info.classList.contains('problem')) {
    const ok = results.every(Boolean)
    info.textContent = ok ? t('aktualisiert {time}', { time: fmtTime(new Date()) }) : t('Abruf fehlgeschlagen {time}', { time: fmtTime(new Date()) })
    info.classList.toggle('stale', !ok)
  }
  renderTiles() // Zahlen auf den Kacheln
}

function scheduleRefresh () {
  clearInterval(refreshTimer)
  const minutes = refreshMinutes()
  refreshTimer = setInterval(refreshAll, minutes * 60_000)
}

/** Abstand direkt setzen (Menü am Aktualisieren-Knopf): speichern, Takt neu starten, offene Einstellungen nachziehen. */
async function setRefreshMinutes (minutes) {
  if (minutes === refreshMinutes()) return
  try {
    await saveConfig({ refreshMinutes: minutes })
  } catch (err) {
    api.log(`aktualisierungs-intervall speichern FEHLER: ${err.message}`)
  }
  // Auch wenn das Speichern scheiterte: state.config trägt den neuen Wert, also gilt er für diese Sitzung.
  scheduleRefresh()
  refreshMinutesChanged()
}

/** Rechtsklick auf den Aktualisieren-Knopf: Abstand wählen oder sofort neu laden. */
function openRefreshMenu () {
  const btn = $('refresh')
  const current = refreshMinutes()
  const menu = el('div', 'refresh-menu')
  menu.appendChild(menuHead(t('Automatisch aktualisieren')))
  for (const minutes of refreshSteps(current)) {
    menu.appendChild(menuItem(refreshLabel(minutes), () => setRefreshMinutes(minutes), { mark: minutes === current ? '✓' : '' }))
  }
  menu.appendChild(el('div', 'menu-sep'))
  menu.appendChild(menuItem(t('Jetzt aktualisieren'), refreshAll, { hint: t('Strg+R') }))
  // Ohne Anker: der Knopf soll beim nächsten Linksklick normal reagieren. Am rechten Rand klappt das Menü von selbst ein.
  const rect = btn.getBoundingClientRect()
  openPopover(menu, { x: rect.left, y: rect.bottom + 6, align: 'right', className: 'refresh-pop' })
  menu.querySelector('.menu-item .mark:not(:empty)')?.parentElement.focus()
}

function initRefreshButton () {
  const btn = $('refresh')
  btn.title = t('Aktualisieren (Strg+R) · Rechtsklick: Intervall')
  btn.addEventListener('click', refreshAll)
  btn.addEventListener('contextmenu', (e) => {
    e.preventDefault()
    openRefreshMenu()
  })
}

/* --------------------------------------------------------- fenster */

function setMaximized (maximized) {
  document.body.classList.toggle('maximized', maximized)
  const btn = $('win-max')
  btn.replaceChildren(icon(maximized ? ICONS.restore : ICONS.maximize))
  btn.title = maximized ? t('Verkleinern') : t('Maximieren')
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
    $('update-apply').textContent = t('Wird installiert …')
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
 * Speichervorgänge des Desktops, dann auf die Config-Kette warten. Höchstens
 * 2 s – Schliessen soll nicht hängen.
 */
function flushAll () {
  flushPendingNote()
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
  const ctrl = e.ctrlKey || e.metaKey

  if (e.key === 'Escape') {
    if (document.querySelector('.tt-lightbox')) return // die Bildansicht schliesst sich selbst
    // Offenes Menü (z. B. ein Auswahlfeld) schliesst nur sich selbst.
    if (isPopoverOpen()) return closePopover()
    if (isHubEditing()) return setEditing(false)
    if (isSettingsOpen()) leaveSettings()
  }
  if (ctrl && e.key === ',') { e.preventDefault(); openSettings() }
  if (ctrl && e.key.toLowerCase() === 's' && isSettingsOpen()) { e.preventDefault(); saveShortcut() }
  // Das Werkzeug „Tickets“ hat sein eigenes Strg+R.
  if (ctrl && e.key.toLowerCase() === 'r' && currentView() !== 'tickets') { e.preventDefault(); refreshAll() }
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
  // Sprache aus der Config (Standard Englisch): passt die gemerkte nicht, lädt die Seite neu.
  if (syncLanguage(state.config)) return
  translateStatic()
  applyAppearance(state.config)
  // Liste der KI-Endpunkte vor dem ersten Abruf: Automationen fragen, was an ist.
  await loadEndpoints().catch((err) => api.log(`ki-endpunkte laden FEHLER: ${err.message}`))
  // Vor den Umstellungen lesen: Beides fehlt nur bei einer neuen Installation.
  const usedBefore = state.config.statusModel != null || !!state.config.unreadSince
  if (migrateStatusModel(state.config)) {
    api.log(`status-ablauf eingerichtet: ${state.config.ownStatuses.map((s) => s.id).join(', ')}`)
    await saveConfig()
  }
  // Ungelesen zählt erst ab jetzt, sonst leuchten beim ersten Start alle alten Tickets.
  if (!state.config.unreadSince) await saveConfig({ unreadSince: new Date().toISOString() })
  state.todos = await api.getTodos()
  const rawStatus = await api.getTicketStatus()
  // Pipelines: Wer den HUB schon hatte, behält die Notebook-Checkliste; neue Installationen beginnen ohne.
  const hadChecklist = Object.values(rawStatus || {}).some((v) => v && typeof v === 'object' && v.checklist)
  if (migratePipelines(state.config, usedBefore || hadChecklist)) {
    api.log(`pipelines eingerichtet: ${state.config.pipelines.map((p) => p.name).join(', ') || 'keine'}`)
    await saveConfig()
  }
  // Beides immer ausführen: Eine eben ergänzte Pipeline braucht auch ihre Parameter.
  const added = migrateOnboarding(state.config)
  if (migrateParams(state.config) || added) await saveConfig()
  state.ticketStatus = normalizeTicketStatus(rawStatus)
  await loadCompany().catch((err) => api.log(`firmenprofil laden FEHLER: ${err.message}`))
  // Erster Start: Firma beitreten, Name, Zugänge. Wer den HUB schon hat, wird einmal nach der Firma gefragt.
  const guided = await setupIfNeeded().catch((err) => {
    api.log(`assistent FEHLER: ${err.message}`)
    return false
  })
  applyAppearance(state.config)
  renderTiles()

  initKeepTyping()
  initNotifications()
  initUpdates()
  initTicketsTool()
  initTicketAi()
  initDesktop()
  await initTeamSync()
  const busy = () => isSettingsDirty() || isSetupOpen()
  watchCompany({ busy, adopt: adoptCompany })
  watchMine({ busy, used: usedStatuses })
  // Einstellungen kamen von der Firma: mit neuer Queue und neuen Reitern neu laden.
  window.addEventListener('hub:company', () => {
    scheduleRefresh()
    renderTiles()
    if (state.config.jira.token) refreshAll()
  })
  showPatchNotes().catch(() => {})
  initSettings(() => {
    // Geänderte Stati und Notizen sofort zeigen – nicht erst, wenn Jira wieder geantwortet hat.
    dataChanged()
    scheduleRefresh()
    refreshAll()
  })

  // „läuft jetzt“ und „vor x Min.“ auf dem Desktop wandern mit der Uhr weiter.
  setInterval(dataChanged, 30_000)

  initRefreshButton()
  document.addEventListener('keydown', onKey)
  initClosing()
  document.addEventListener('contextmenu', (e) => {
    if (!e.target.closest('input, textarea')) e.preventDefault()
  })

  scheduleRefresh()

  if (!state.config.jira.token) {
    // Im Assistenten eben übersprungen: nicht gleich noch einmal danach fragen.
    if (!guided) openSettings('connections')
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
  banner.textContent = t('HUB konnte nicht starten. Details in debug.log.')
  document.body.appendChild(banner)
})
