// Einstellungen – ein Reiter im HUB (hub.js). Links eine Seitenleiste mit den
// Seiten des HUB (Darstellung, Verbindungen und Tokens, KI, System, Info) und der
// Bereiche (Tickets & Kalender: Ticket-Stati, Notizen, Tickets, Kalender), rechts die
// gewählte Seite. Alle Änderungen wirken erst mit „Speichern“; wer den Reiter
// mit Ungespeichertem verlässt, wird gefragt (guardLeave).
// Die Seiten mit eigener Logik liegen in settings-lists.js, settings-appearance.js
// und settings-info.js, die Bausteine in settings-parts.js.

import { api } from './api.js'
import { state, ensureDefaults, saveConfig } from './state.js'
import { $, el, icon, clamp, validColor } from './util.js'
import { hint, card, field, input, select, switchRow, addButton } from './settings-parts.js'
import { renderStatusEditor, renderTemplateEditor, carryTemplateChanges } from './settings-lists.js'
import { renderAppearance } from './settings-appearance.js'
import { BRAND_ICON, fillInfo } from './settings-info.js'
import { renderAiPage, renderAiConnections } from './settings-ai.js'

const WEEKDAYS = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag']

const svg = (paths) => `<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`

// group: Überschrift in der Seitenleiste – erst der HUB, dann je Werkzeug.
const PAGES = [
  { id: 'appearance', group: 'HUB', label: 'Darstellung', desc: 'Farben und Stil der Oberfläche – wirkt sofort.', icon: svg('<circle cx="8" cy="8" r="6.2"/><path d="M8 1.8a6.2 6.2 0 0 0 0 12.4z" fill="currentColor" stroke="none"/>') },
  { id: 'connections', group: 'HUB', label: 'Verbindungen', desc: 'Zugänge und Tokens für Jira, Confluence, Claude, Cloud-Anbieter und Websuche.', icon: svg('<rect x="2.6" y="7" width="10.8" height="7" rx="1.8"/><path d="M5 7V5a3 3 0 0 1 6 0v2"/><circle cx="8" cy="10.5" r=".9" fill="currentColor" stroke="none"/>') },
  { id: 'ai', group: 'HUB', label: 'KI', desc: 'Welches Modell antwortet, wie es läuft und mit welchen Anweisungen. Zugänge stehen unter Verbindungen.', icon: svg('<path d="M8 1.8l1.5 4.7L14.2 8l-4.7 1.5L8 14.2l-1.5-4.7L1.8 8l4.7-1.5z"/>') },
  { id: 'system', group: 'HUB', label: 'System', desc: 'Start mit Windows, Updates und wie Tickets geöffnet werden.', icon: svg('<rect x="1.8" y="2.4" width="12.4" height="8.6" rx="1.8"/><path d="M5.6 13.8h4.8M8 11v2.8"/>') },
  { id: 'info', group: 'HUB', label: 'Info', desc: 'Version, Updates und wo deine Daten liegen.', icon: svg('<circle cx="8" cy="8" r="6.2"/><path d="M8 7.3v3.6"/><circle cx="8" cy="5" r=".55" fill="currentColor"/>') },
  { id: 'status', group: 'Tickets & Kalender', label: 'Ticket-Status', desc: 'Eigene Stati für Tickets – Farbe, Kürzel und Text im Menü.', icon: svg('<path d="M2.5 3.6v3.3a1.2 1.2 0 0 0 .35.85l5.4 5.4a1.2 1.2 0 0 0 1.7 0l3.3-3.3a1.2 1.2 0 0 0 0-1.7l-5.4-5.4a1.2 1.2 0 0 0-.85-.35H3.7a1.2 1.2 0 0 0-1.2 1.2z"/><circle cx="5.4" cy="5.4" r="1" fill="currentColor" stroke="none"/>') },
  { id: 'templates', group: 'Tickets & Kalender', label: 'Notizen', desc: 'Vorlagen für Notizen, die du mit einem Klick auf ein Ticket setzt.', icon: svg('<path d="M3 2.8h10a1.2 1.2 0 0 1 1.2 1.2v6a1.2 1.2 0 0 1-1.2 1.2H8.2L5 13.6v-2.4H3A1.2 1.2 0 0 1 1.8 10V4A1.2 1.2 0 0 1 3 2.8z"/><path d="M4.8 5.8h6.4M4.8 8.2h4"/>') },
  { id: 'jira', group: 'Tickets & Kalender', label: 'Tickets', desc: 'Welche Jira-Tickets der HUB als deine Queue zeigt.', icon: svg('<path d="M8 1.8l6.2 3.3L8 8.4 1.8 5.1z"/><path d="M1.8 8.1L8 11.4l6.2-3.3M1.8 11L8 14.3l6.2-3.3"/>') },
  { id: 'calendar', group: 'Tickets & Kalender', label: 'Kalender', desc: 'Woher die Meetings kommen und welche Tage angezeigt werden.', icon: svg('<rect x="2" y="3" width="12" height="11" rx="2.2"/><path d="M2 6.6h12M5.4 1.8v2.4M10.6 1.8v2.4"/><circle cx="5.5" cy="9.6" r=".6" fill="currentColor"/><circle cx="8" cy="9.6" r=".6" fill="currentColor"/>') }
]

let statusDraft = []
let templateDraft = []
let currentPage = 'appearance'
let mounted = null // Element, in dem die Einstellungen gerade stehen
let snapshot = null // gespeicherter Stand beim Öffnen/Speichern – Vergleich für „ungespeichert“
let onSaved = () => {}
let savedTimer = null

/* ------------------------------------------------------------- aufbau */

function showPage (id) {
  currentPage = id
  for (const node of document.querySelectorAll('.settings-nav button')) node.classList.toggle('active', node.dataset.page === id)
  for (const node of document.querySelectorAll('.settings-page')) node.hidden = node.dataset.page !== id
  $('settings-pages').scrollTop = 0
}

function build () {
  const cfg = state.config
  const cal = cfg.calendar
  const confluence = cfg.confluence || { baseUrl: '', token: '', spaces: '' }
  const layout = el('div', 'settings-layout')
  const nav = el('nav', 'settings-nav')
  const pages = el('div', 'settings-pages')
  pages.id = 'settings-pages'
  layout.append(nav, pages)

  const page = {}
  let group = null
  for (const p of PAGES) {
    if (p.group !== group) {
      group = p.group
      nav.appendChild(el('div', 'settings-nav-group', group))
    }
    const btn = el('button')
    btn.type = 'button'
    btn.dataset.page = p.id
    btn.append(icon(p.icon), el('span', null, p.label))
    btn.addEventListener('click', () => showPage(p.id))
    nav.appendChild(btn)

    const node = el('section', 'settings-page')
    node.dataset.page = p.id
    const head = el('header', 'page-head')
    head.append(el('h3', null, p.label), el('p', null, p.desc))
    node.appendChild(head)
    pages.appendChild(node)
    page[p.id] = node
  }

  // Stati
  const statusList = el('div', 'edit-list')
  statusList.id = 'status-editor'
  page.status.append(
    card(statusList, addButton('Status hinzufügen', () => {
      statusDraft.push({ id: `s-${Date.now().toString(36)}`, label: '', menu: '', color: '#5b8cff', sortLast: false })
      renderStatusEditor(statusDraft)
      $('status-editor').querySelector('.edit-row:last-child .short')?.focus()
    })),
    hint('Reihenfolge (ziehen) = Reihenfolge im Menü und beim Sortieren. „Kein Status“ ist fest, steht aber an der Stelle, die du ihm gibst: Tickets ohne Status werden dort einsortiert. Nur die Farbe ist änderbar.'))

  // Notizen
  const templateList = el('div', 'edit-list')
  templateList.id = 'template-editor'
  page.templates.append(
    card(templateList, addButton('Notiz hinzufügen', () => {
      templateDraft.push({ text: '', color: '#8b909b' })
      renderTemplateEditor(templateDraft)
      $('template-editor').querySelector('.edit-row:last-child .grow')?.focus()
    })),
    hint('Erscheinen im Status-Menü unter dem Notizfeld. Ein Klick setzt den Text als deine Notiz und färbt sie. „Custom“ ist fest (frei getippter Text) und lässt sich ziehen.'))

  // Darstellung
  const themeGrid = el('div', 'look-grid themes')
  themeGrid.id = 'theme-grid'
  const styleGrid = el('div', 'look-grid styles')
  styleGrid.id = 'style-grid'
  const backdropGrid = el('div', 'look-grid styles')
  backdropGrid.id = 'backdrop-grid'
  page.appearance.append(
    el('div', 'look-label', 'Theme'),
    card(themeGrid),
    el('div', 'look-label', 'Stil'),
    card(styleGrid),
    el('div', 'look-label', 'Hintergrund'),
    card(backdropGrid))

  // Verbindungen: Zugänge, die alle Werkzeuge nutzen
  page.connections.append(
    el('div', 'look-label', 'Jira'),
    card(
      field('Basis-URL', input('cfg-jira-url', cfg.jira.baseUrl, { placeholder: 'https://jira.example.com' })),
      field('Personal Access Token', input('cfg-jira-token', cfg.jira.token, { type: 'password', placeholder: 'Jira → Profil → Personal Access Tokens' })),
      testRow('jira', () => api.testJira($('cfg-jira-url').value, $('cfg-jira-token').value),
        (res) => `Verbunden als ${res.name} ✓`)),
    el('div', 'look-label', 'Confluence (für die Ticket-KI)'),
    card(
      field('Basis-URL', input('cfg-confluence-url', confluence.baseUrl, { placeholder: 'https://confluence.firma.ch' })),
      field('Personal Access Token', input('cfg-confluence-token', confluence.token, { type: 'password', placeholder: 'Confluence → Profil → Personal Access Tokens' })),
      field('Bereiche (leer = alle, die du lesen darfst)', input('cfg-confluence-spaces', confluence.spaces, { placeholder: 'z. B. IT, HELP' })),
      testRow('confluence', () => api.ticketAiTest($('cfg-confluence-url').value, $('cfg-confluence-token').value),
        (res) => `Verbunden als ${res.name} ✓`),
      knowledgeRow()),
    hint('Nur lesend: Der HUB kann in Confluence nichts ändern. Die Seiten liegen danach als Kopie auf diesem PC, damit die Ticket-KI sie durchsuchen kann. Ist Claude gewählt, gehen passende Stellen mit der Frage an Anthropic.'),
    el('div', 'look-label', 'Obsidian-Vault (für die Ticket-KI)'),
    card(
      switchRow('cfg-ticket-vault', 'Eigenen Vault nutzen', 'Der HUB legt bei seinen Daten einen eigenen Vault an, und die Ticket-KI durchsucht die Notizen darin. Ist Claude gewählt, gehen passende Notizen mit der Frage an Anthropic. Ausgeschaltet bleiben die Dateien liegen, sie werden nur nicht mehr gelesen.', cfg.ticketVault !== false),
      vaultRow()),
    hint('Die Ticket-KI liest den Vault nur und ändert darin nichts. In Obsidian öffnest du ihn einmalig mit „Ordner als Vault öffnen“.'))

  // KI: wirkt sofort, eigener Stand vom Host. Die Zugänge stehen bei den Verbindungen.
  renderAiConnections(page.connections)
  renderAiPage(page.ai)

  // Tickets (Quelle in Jira)
  const queueRow = el('div', 'row')
  queueRow.id = 'row-queue'
  queueRow.append(
    field('Projekt', input('cfg-jira-project', cfg.jira.projectKey, { placeholder: 'SUP' })),
    field('Queue-ID', input('cfg-jira-queue', cfg.jira.queueId, { placeholder: '222' })))
  const jql = field('JQL', input('cfg-jira-jql', cfg.jira.jql))
  jql.id = 'row-jql'
  page.jira.append(
    card(
      field('Quelle', select('cfg-jira-mode', [['queue', 'Service-Desk-Queue'], ['jql', 'Eigene JQL-Abfrage']], cfg.jira.mode === 'jql' ? 'jql' : 'queue')),
      queueRow,
      jql))

  // Kalender
  const ics = field('ICS-URL (Outlook → Kalender freigeben → ICS-Link)', input('cfg-ics', cal.icsUrl, { placeholder: 'https://outlook.office365.com/owa/calendar/…/calendar.ics' }))
  ics.id = 'row-ics'
  const weekRow = el('div', 'row')
  weekRow.id = 'row-range-week'
  const days = WEEKDAYS.map((name, i) => [i + 1, name])
  weekRow.append(
    field('Von', select('cfg-week-from', days, clamp(cal.weekFrom, 1, 7, 1))),
    field('Bis', select('cfg-week-to', days, clamp(cal.weekTo, 1, 7, 3))))
  const daysRow = field('Anzahl Tage (heute mitgezählt)', input('cfg-days-ahead', clamp(cal.daysAhead, 1, 14, 7), { type: 'number' }))
  daysRow.id = 'row-range-days'
  const rangeHint = hint('')
  rangeHint.id = 'range-hint'
  page.calendar.append(
    card(
      field('Quelle', select('cfg-cal-source', [['outlook', 'Lokales Outlook (empfohlen, kein Token nötig)'], ['ics', 'Veröffentlichter ICS-Feed']], cal.source === 'ics' ? 'ics' : 'outlook')),
      ics,
      testRow('calendar', () => api.testCalendar($('cfg-cal-source').value, $('cfg-ics').value),
        (res) => `Klappt ✓ – ${res.count} ${res.count === 1 ? 'Termin' : 'Termine'} in den nächsten 14 Tagen`)),
    card(
      field('Zeitraum', select('cfg-range-mode', [['week', 'Feste Wochentage'], ['days', 'Ab heute']], cal.rangeMode === 'days' ? 'days' : 'week')),
      weekRow,
      daysRow,
      rangeHint),
    card(field('Auto-Refresh (Minuten)', input('cfg-refresh', cfg.refreshMinutes || 10, { type: 'number' }))))

  // System
  page.system.append(
    card(field('Dein Name (für die Begrüssung im HUB)', input('cfg-user-name', cfg.userName, { placeholder: 'z. B. Boss' }))),
    card(
      switchRow('cfg-autostart', 'Mit Windows starten', 'Der HUB öffnet sich nach der Anmeldung.', cfg.autostart !== false),
      switchRow('cfg-auto-update', 'Updates automatisch installieren', 'Beim Start nach Updates suchen und sie gleich installieren. Ohne Schalter erscheint nur ein Hinweis.', cfg.autoUpdate !== false)),
    card(
      switchRow('cfg-open-browser', 'Tickets im Browser öffnen', 'Ohne Schalter öffnen Tickets im eigenen App-Fenster mit dauerhafter Anmeldung.', cfg.openTicketsInBrowser !== false),
      field('Browser', select('cfg-browser', [['brave', 'Brave'], ['', 'Standardbrowser']], cfg.browser === 'brave' ? 'brave' : ''))),
    hint('Beide Wege stehen auch im Rechtsklick-Menü jeder Karte.'))

  // Info
  const about = el('div', 'about')
  about.append(icon(BRAND_ICON), el('div', 'about-text'))
  about.lastChild.id = 'version-row'
  const data = hint('')
  data.id = 'data-dir'
  page.info.append(card(about), card(data))

  return layout
}

/** Wo der Vault liegt und wie viele Notizen die KI darin sieht. */
function vaultRow () {
  const wrap = el('div', 'test-row')
  const open = el('button', 'btn btn-ghost', 'Ordner öffnen')
  open.type = 'button'
  const info = el('span', 'test-result')
  info.id = 'cfg-vault-info'
  open.addEventListener('click', () => api.ticketAiVaultOpen().catch((err) => {
    info.textContent = err.message
    info.className = 'test-result problem'
  }))
  api.ticketAiKnowledge().then(showVaultInfo).catch(() => {})
  wrap.append(open, info)
  return wrap
}

function showVaultInfo (k) {
  const info = $('cfg-vault-info')
  if (!info) return
  const count = k.vaultPages || 0
  const stand = k.vaultEnabled ? `${count.toLocaleString('de-CH')} ${count === 1 ? 'Notiz' : 'Notizen'}` : 'wird nicht gelesen'
  info.textContent = k.vaultError || `${k.vaultPath} · ${stand}`
  info.className = k.vaultError ? 'test-result problem' : 'test-result'
}

/** Lokale Kopie der Dokumentation samt Zugang wieder entfernen. */
function knowledgeRow () {
  const wrap = el('div', 'test-row')
  const forget = el('button', 'btn btn-ghost', 'Kopie und Zugang löschen')
  forget.type = 'button'
  forget.title = 'Löscht die lokale Kopie der Dokumentation und den gespeicherten Token. In Confluence ändert sich nichts.'
  const result = el('span', 'test-result')
  forget.addEventListener('click', async () => {
    if (!confirm('Lokale Kopie der Dokumentation und den Confluence-Token löschen?\nIn Confluence selbst ändert sich nichts.')) return
    try {
      const res = await api.ticketAiForget()
      if (!res.ok) throw new Error(res.error)
      state.config = ensureDefaults(res.config)
      for (const id of ['cfg-confluence-url', 'cfg-confluence-token', 'cfg-confluence-spaces']) $(id).value = ''
      snapshot = currentForm()
      updateFoot()
      result.textContent = 'Gelöscht ✓'
      result.className = 'test-result ok'
    } catch (err) {
      result.textContent = err.message
      result.className = 'test-result problem'
    }
  })
  wrap.append(forget, result)
  return wrap
}

/** Knopf „Verbindung testen“ mit Ergebnis daneben – prüft die eingetippten Werte, ohne zu speichern. */
function testRow (id, run, success) {
  const wrap = el('div', 'test-row')
  const btn = el('button', 'btn btn-ghost', 'Verbindung testen')
  btn.type = 'button'
  const result = el('span', 'test-result')
  btn.addEventListener('click', async () => {
    btn.disabled = true
    result.className = 'test-result'
    result.textContent = 'Prüfe …'
    try {
      const res = await run()
      if (!res.ok) throw new Error(res.error)
      result.textContent = success(res)
      result.classList.add('ok')
    } catch (err) {
      result.textContent = err.message
      result.classList.add('problem')
    }
    btn.disabled = false
  })
  wrap.append(btn, result)
  return wrap
}

/* ------------------------------------------------------------- prüfen */

const isUrl = (v) => /^https?:\/\/[^\s/]+\.\S+/i.test(v.trim())

// Feld → Fehlermeldung (leer = in Ordnung). Ausgeblendete Felder zählen nicht.
const RULES = {
  'cfg-jira-url': (v) => v.trim() && !isUrl(v) ? 'Keine gültige Adresse – sie beginnt mit https://' : '',
  'cfg-confluence-url': (v) => v.trim() && !isUrl(v) ? 'Keine gültige Adresse – sie beginnt mit https://' : '',
  'cfg-jira-project': (v) => $('cfg-jira-mode').value === 'queue' && v.trim() && !/^[A-Za-z][A-Za-z0-9_]*$/.test(v.trim()) ? 'Nur Buchstaben und Ziffern, z. B. SUP' : '',
  'cfg-jira-queue': (v) => $('cfg-jira-mode').value === 'queue' && v.trim() && !/^\d+$/.test(v.trim()) ? 'Nur Ziffern, z. B. 222' : '',
  'cfg-jira-jql': (v) => $('cfg-jira-mode').value === 'jql' && !v.trim() ? 'Ohne JQL zeigt die Queue keine Tickets' : '',
  'cfg-ics': (v) => $('cfg-cal-source').value === 'ics' && !/^(https?|webcal):\/\/\S+/i.test(v.trim()) ? 'Adresse des ICS-Links nötig (https://… oder webcal://…)' : '',
  'cfg-days-ahead': (v) => $('cfg-range-mode').value === 'days' && !(Number(v) >= 1 && Number(v) <= 14) ? 'Zwischen 1 und 14 Tagen' : '',
  'cfg-refresh': (v) => !(Number(v) >= 1 && Number(v) <= 120) ? 'Zwischen 1 und 120 Minuten' : ''
}

/** Alle Regeln anwenden: Feld rot, Meldung darunter. Liefert die erste Meldung (leer = alles gut). */
function validate () {
  let first = ''
  for (const [id, rule] of Object.entries(RULES)) {
    const node = $(id)
    if (!node) continue
    const message = rule(node.value)
    node.classList.toggle('invalid', !!message)
    const wrap = node.closest('.field')
    let note = wrap?.querySelector('.field-error')
    if (message && wrap && !note) {
      note = el('span', 'field-error')
      wrap.appendChild(note)
    }
    // Nur bei Änderung schreiben – sonst löste der MutationObserver (updateFoot) endlos neu aus.
    if (note && note.textContent !== message) note.textContent = message
    if (message && !first) first = message
  }
  return first
}

function toggleRows () {
  const queueMode = $('cfg-jira-mode').value === 'queue'
  $('row-queue').style.display = queueMode ? 'flex' : 'none'
  $('row-jql').style.display = queueMode ? 'none' : 'block'
  $('row-ics').style.display = $('cfg-cal-source').value === 'ics' ? 'block' : 'none'
  const weekMode = $('cfg-range-mode').value === 'week'
  $('row-range-week').style.display = weekMode ? 'flex' : 'none'
  $('row-range-days').style.display = weekMode ? 'none' : 'block'
  updateRangeHint()
}

function updateRangeHint () {
  const target = $('range-hint')
  if ($('cfg-range-mode').value === 'days') {
    target.textContent = 'Zeigt heute und die folgenden Tage.'
    return
  }
  const from = Number($('cfg-week-from').value)
  const to = Number($('cfg-week-to').value)
  target.textContent = from === to % 7 + 1
    ? `Zeigt immer eine ganze Woche ab ${WEEKDAYS[from - 1]}.`
    : `Bis ${WEEKDAYS[to - 1]} die laufende Woche, ab ${WEEKDAYS[to % 7]} bereits die kommende.`
}

/* ------------------------------------------------------- öffnen/sichern */

/** Entwürfe aus dem gespeicherten Stand neu aufsetzen (beim Öffnen und nach dem Speichern). */
function loadDrafts () {
  statusDraft = (state.config.ownStatuses || []).map((s) => ({ ...s }))
  // _from merkt sich den gespeicherten Stand: Wird eine Vorlage umbenannt
  // oder umgefärbt, ziehen die Tickets mit diesem Kommentar beim Speichern mit.
  templateDraft = (state.config.noteTemplates || []).map((t) => ({ ...t, _from: { text: t.text || '', color: t.color } }))
}

/** Einstellungen in container aufbauen (der Reiter im HUB). Stehen sie schon dort, nur die Seite wechseln. */
export async function mountSettings (container, page) {
  if (page && PAGES.some((p) => p.id === page)) currentPage = page
  if (mounted === container && container.firstChild) {
    showPage(currentPage)
    return
  }
  mounted = container
  ensureDefaults(state.config)
  loadDrafts()

  const box = el('div', 'hub-card settings-card')
  const foot = el('div', 'modal-foot settings-foot')
  foot.id = 'settings-foot'
  foot.hidden = true // erst sichtbar, wenn etwas geändert wurde (updateFoot)
  const saved = el('span', 'save-state')
  saved.id = 'save-state'
  const discard = el('button', 'btn btn-ghost', 'Verwerfen')
  discard.title = 'Ungespeicherte Änderungen zurücksetzen'
  discard.addEventListener('click', () => {
    unmountSettings()
    mountSettings(container)
  })
  const save = el('button', 'btn btn-primary', 'Speichern')
  save.addEventListener('click', saveSettings)
  foot.append(saved, discard, save)

  box.append(build(), foot)
  container.replaceChildren(box)

  // Änderungen kommen über Tippen, Schalter, eigene Auswahllisten und Ziehen
  // in den Listen. Erst nach den Handlern prüfen, die den Entwurf anpassen.
  for (const type of ['input', 'change', 'click', 'keyup', 'pointerup']) box.addEventListener(type, scheduleFoot)
  new MutationObserver(scheduleFoot).observe(box, { childList: true, subtree: true })

  renderStatusEditor(statusDraft)
  renderTemplateEditor(templateDraft)
  renderAppearance()
  for (const id of ['cfg-jira-mode', 'cfg-cal-source', 'cfg-range-mode']) $(id).addEventListener('change', toggleRows)
  for (const id of ['cfg-week-from', 'cfg-week-to']) $(id).addEventListener('change', updateRangeHint)
  toggleRows()
  showPage(currentPage)

  // Die Registry ist beim Autostart die Wahrheit, nicht die Config.
  try {
    const autostart = await api.getAutostart()
    // Reiter inzwischen verlassen? Dann gibt es die Felder nicht mehr.
    if (mounted !== container) return
    $('cfg-autostart').checked = autostart
  } catch (err) {
    api.log(`autostart lesen fehlgeschlagen: ${err.message}`)
  }
  if (mounted !== container) return
  snapshot = currentForm()
  updateFoot()
  fillInfo().catch((err) => api.log(`info fehlgeschlagen: ${err.message}`))
}

/** Alles, was „Speichern“ übernehmen würde – je Seite als Text zum Vergleichen. */
function pageForms () {
  const pages = {}
  for (const node of mounted.querySelectorAll('.settings-page input, .settings-page select')) {
    if (!node.id) continue
    const page = node.closest('.settings-page').dataset.page
    ;(pages[page] ||= []).push([node.id, node.type === 'checkbox' ? node.checked : node.value])
  }
  pages.status = [pages.status, statusDraft]
  pages.templates = [pages.templates, templateDraft]
  return Object.fromEntries(Object.entries(pages).map(([page, value]) => [page, JSON.stringify(value)]))
}

const currentForm = () => JSON.stringify(pageForms())

/** Seiten mit ungespeicherten Änderungen. */
function dirtyPages () {
  if (!mounted || snapshot === null) return []
  const before = JSON.parse(snapshot)
  return Object.entries(pageForms()).filter(([page, value]) => before[page] !== value).map(([page]) => page)
}

export const isSettingsDirty = () => dirtyPages().length > 0

/** Ctrl+S: speichern, wenn es etwas zu speichern gibt. */
export function saveShortcut () {
  if (isSettingsDirty()) saveSettings()
}

let footTimer = null
function scheduleFoot () {
  clearTimeout(footTimer)
  footTimer = setTimeout(updateFoot, 0)
}

/** Fussleiste nur zeigen, wenn es Ungespeichertes gibt – oder solange „Gespeichert ✓“ bzw. ein Fehler dort steht. */
function updateFoot () {
  const foot = $('settings-foot')
  if (!foot) return
  const dirty = dirtyPages()
  for (const node of document.querySelectorAll('.settings-nav button')) node.classList.toggle('dirty', dirty.includes(node.dataset.page))
  foot.hidden = !dirty.length && !$('save-state')?.classList.contains('show')
  validate()
}

/**
 * Vor dem Verlassen der Einstellungen: bei Ungespeichertem fragen.
 * Liefert true, wenn verlassen werden darf (gespeichert oder bewusst verworfen).
 */
export async function guardLeave () {
  if (!isSettingsDirty()) return true
  const choice = await askUnsaved()
  if (choice === 'save') return saveSettings()
  return choice === 'discard'
}

function askUnsaved () {
  return new Promise((resolve) => {
    const overlay = $('dialog')
    const box = el('div', 'modal confirm')
    box.setAttribute('role', 'alertdialog')
    box.setAttribute('aria-label', 'Ungespeicherte Änderungen')
    const done = (choice) => {
      document.removeEventListener('keydown', onKey, true)
      overlay.hidden = true
      overlay.replaceChildren()
      resolve(choice)
    }
    const onKey = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); done('cancel') }
    }
    const actions = el('div', 'confirm-actions')
    const cancel = el('button', 'btn btn-ghost', 'Abbrechen')
    const discard = el('button', 'btn btn-ghost', 'Verwerfen')
    const save = el('button', 'btn btn-primary', 'Speichern')
    cancel.addEventListener('click', () => done('cancel'))
    discard.addEventListener('click', () => done('discard'))
    save.addEventListener('click', () => done('save'))
    actions.append(cancel, discard, save)
    box.append(
      el('h2', null, 'Ungespeicherte Änderungen'),
      el('p', null, 'Du hast in den Einstellungen etwas geändert, aber noch nicht gespeichert.'),
      actions)
    overlay.replaceChildren(box)
    overlay.hidden = false
    document.addEventListener('keydown', onKey, true)
    save.focus()
  })
}

export function unmountSettings () {
  mounted?.replaceChildren()
  mounted = null
  snapshot = null
}

/** Speichert alles; liefert true bei Erfolg. Fehler stehen sichtbar im Fussbereich und im Log. */
async function saveSettings () {
  const invalid = validate()
  if (invalid) {
    showSaveState(`NICHT gespeichert: ${invalid}`, true)
    // Zur ersten Seite mit einem Fehler springen.
    const page = document.querySelector('.settings-page input.invalid')?.closest('.settings-page')?.dataset.page
    if (page && page !== currentPage) showPage(page)
    return false
  }
  try {
    await writeSettings()
  } catch (err) {
    api.log(`einstellungen speichern FEHLER: ${err.message}`)
    showSaveState(`NICHT gespeichert: ${err.message}`, true)
    return false
  }
  showSaveState('Gespeichert ✓', false)
  onSaved()
  return true
}

function showSaveState (text, problem) {
  const saved = $('save-state')
  if (!saved) return
  saved.textContent = text
  saved.classList.toggle('problem', problem)
  saved.classList.remove('show')
  void saved.offsetWidth // Animation neu starten
  saved.classList.add('show')
  clearTimeout(savedTimer)
  // Fehler bleiben stehen, bis erneut gespeichert wird.
  if (!problem) savedTimer = setTimeout(() => { saved.classList.remove('show'); updateFoot() }, 2500)
  updateFoot()
}

async function writeSettings () {
  const cfg = state.config
  const autostart = $('cfg-autostart').checked
  await api.setAutostart(autostart)
  const before = cfg.confluence || {}
  const confluence = {
    ...before,
    baseUrl: $('cfg-confluence-url').value.trim(),
    token: $('cfg-confluence-token').value.trim(),
    spaces: $('cfg-confluence-spaces').value.trim()
  }

  await saveConfig({
    autostart, // nach dem Spread, sonst gewinnt der alte Wert
    autoUpdate: $('cfg-auto-update').checked,
    // Leer lassen behält den bisherigen Namen – sonst käme beim nächsten Start wieder die Frage.
    userName: $('cfg-user-name').value.trim() || cfg.userName,
    openTicketsInBrowser: $('cfg-open-browser').checked,
    browser: $('cfg-browser').value,
    jira: {
      ...cfg.jira,
      baseUrl: $('cfg-jira-url').value.trim(),
      token: $('cfg-jira-token').value.trim(),
      mode: $('cfg-jira-mode').value,
      projectKey: $('cfg-jira-project').value.trim(),
      queueId: $('cfg-jira-queue').value.trim(),
      jql: $('cfg-jira-jql').value.trim()
    },
    confluence,
    ticketVault: $('cfg-ticket-vault').checked,
    calendar: {
      ...cfg.calendar,
      source: $('cfg-cal-source').value,
      icsUrl: $('cfg-ics').value.trim(),
      rangeMode: $('cfg-range-mode').value,
      weekFrom: clamp($('cfg-week-from').value, 1, 7, 1),
      weekTo: clamp($('cfg-week-to').value, 1, 7, 3),
      daysAhead: clamp($('cfg-days-ahead').value, 1, 14, 7)
    },
    refreshMinutes: clamp($('cfg-refresh').value, 1, 120, 10),
    // IDs bleiben, wie sie sind – daran hängen die Einträge der Tickets.
    ownStatuses: statusDraft.map((s) => ({
      ...s,
      label: (s.label || '').trim() || (s.menu || '').trim() || 'Status',
      menu: (s.menu || '').trim(),
      color: validColor(s.color),
      sortLast: false
    })),
    noteTemplates: templateDraft
      .map(({ _from, ...t }) => ({ ...t, text: (t.text || '').trim(), color: validColor(t.color) }))
      .filter((t) => t.text)
  })

  await carryTemplateChanges(templateDraft)

  // Schalter des Vaults sofort in der Ticket-KI und auf der Kachel zeigen.
  api.ticketAiKnowledge().then((k) => {
    state.knowledge = k
    showVaultInfo(k)
  }).catch(() => {})

  // Neue Quelle: die Dokumentation gleich im Hintergrund holen.
  const source = (c) => [c.baseUrl, c.token, c.spaces].join('\n')
  if (confluence.baseUrl && confluence.token && source(before) !== source(confluence)) {
    api.ticketAiSync().catch((err) => api.log(`wissen abgleichen FEHLER: ${err.message}`))
  }

  // Die Seite bleibt offen – weiter bearbeiten oder den Reiter wechseln.
  if (!mounted) return
  loadDrafts()
  renderStatusEditor(statusDraft)
  renderTemplateEditor(templateDraft)
  snapshot = currentForm()
}

export function initSettings (afterSave) {
  onSaved = afterSave
}
