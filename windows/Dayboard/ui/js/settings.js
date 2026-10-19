// Einstellungen: Ticket-Stati, Notizen, Jira, Kalender, System, Info.
// Links eine Seitenleiste, rechts die gewählte Seite. Alle Änderungen wirken
// erst mit „Speichern“; das Fenster bleibt danach offen, „Schliessen“ verwirft Ungespeichertes.

import { api } from './api.js'
import { state, saveTicketStatus, ensureDefaults } from './state.js'
import { $, el, icon, ICONS, clamp, validColor, startRowDrag } from './util.js'
import { showAllPatchNotes } from './patchnotes.js'
import { THEMES, STYLES, themeOf, styleOf, applyAppearance } from './appearance.js'
import { BACKDROPS, backdropOf } from './backdrop.js'

const WEEKDAYS = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag']

const svg = (paths) => `<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`

const PAGES = [
  { id: 'status', label: 'Ticket-Status', desc: 'Eigene Stati für Tickets – Farbe, Kürzel und Text im Menü.', icon: svg('<path d="M2.5 3.6v3.3a1.2 1.2 0 0 0 .35.85l5.4 5.4a1.2 1.2 0 0 0 1.7 0l3.3-3.3a1.2 1.2 0 0 0 0-1.7l-5.4-5.4a1.2 1.2 0 0 0-.85-.35H3.7a1.2 1.2 0 0 0-1.2 1.2z"/><circle cx="5.4" cy="5.4" r="1" fill="currentColor" stroke="none"/>') },
  { id: 'templates', label: 'Notizen', desc: 'Kurze Notizen, die du mit einem Klick auf ein Ticket setzt.', icon: svg('<path d="M3 2.8h10a1.2 1.2 0 0 1 1.2 1.2v6a1.2 1.2 0 0 1-1.2 1.2H8.2L5 13.6v-2.4H3A1.2 1.2 0 0 1 1.8 10V4A1.2 1.2 0 0 1 3 2.8z"/><path d="M4.8 5.8h6.4M4.8 8.2h4"/>') },
  { id: 'appearance', label: 'Darstellung', desc: 'Farben und Stil der Oberfläche – wirkt sofort.', icon: svg('<circle cx="8" cy="8" r="6.2"/><path d="M8 1.8a6.2 6.2 0 0 0 0 12.4z" fill="currentColor" stroke="none"/>') },
  { id: 'jira', label: 'Jira', desc: 'Verbindung und Quelle der Tickets.', icon: svg('<path d="M8 1.8l6.2 3.3L8 8.4 1.8 5.1z"/><path d="M1.8 8.1L8 11.4l6.2-3.3M1.8 11L8 14.3l6.2-3.3"/>') },
  { id: 'calendar', label: 'Kalender', desc: 'Woher die Meetings kommen und welche Tage angezeigt werden.', icon: svg('<rect x="2" y="3" width="12" height="11" rx="2.2"/><path d="M2 6.6h12M5.4 1.8v2.4M10.6 1.8v2.4"/><circle cx="5.5" cy="9.6" r=".6" fill="currentColor"/><circle cx="8" cy="9.6" r=".6" fill="currentColor"/>') },
  { id: 'system', label: 'System', desc: 'Start mit Windows und wie Tickets geöffnet werden.', icon: svg('<rect x="1.8" y="2.4" width="12.4" height="8.6" rx="1.8"/><path d="M5.6 13.8h4.8M8 11v2.8"/>') },
  { id: 'info', label: 'Info', desc: 'Version, Updates und wo deine Daten liegen.', icon: svg('<circle cx="8" cy="8" r="6.2"/><path d="M8 7.3v3.6"/><circle cx="8" cy="5" r=".55" fill="currentColor"/>') }
]

let statusDraft = []
let templateDraft = []
let currentPage = 'status'
let onSaved = () => {}
let savedTimer = null

/* ---------------------------------------------------------- bausteine */

const hint = (text) => el('p', 'hint', text)

function card (...children) {
  const node = el('div', 'set-card')
  node.append(...children)
  return node
}

function field (label, control) {
  const wrap = el('label', 'field')
  wrap.append(el('span', 'field-label', label), control)
  return wrap
}

function input (id, value, { type = 'text', placeholder = '' } = {}) {
  const node = el('input')
  node.id = id
  node.type = type
  node.value = value ?? ''
  node.placeholder = placeholder
  return node
}

function select (id, options, value) {
  const node = el('select')
  node.id = id
  for (const [v, label] of options) {
    const option = el('option', null, label)
    option.value = String(v)
    node.appendChild(option)
  }
  node.value = String(value)
  return node
}

/** Zeile mit Text links und Schalter rechts. */
function switchRow (id, label, description, checked) {
  const wrap = el('label', 'switch-row')
  const text = el('span', 'switch-text')
  text.appendChild(el('span', 'switch-label', label))
  if (description) text.appendChild(el('span', 'switch-desc', description))
  const box = el('input', 'switch')
  box.type = 'checkbox'
  box.id = id
  box.checked = !!checked
  wrap.append(text, box)
  return wrap
}

function smallButton (svgMarkup, title, onClick, { danger = false } = {}) {
  const btn = el('button', `edit-btn${danger ? ' danger' : ''}`)
  btn.type = 'button'
  btn.title = title
  btn.appendChild(icon(svgMarkup))
  btn.addEventListener('click', onClick)
  return btn
}

function colorInput (value, onChange) {
  const node = el('input', 'edit-color')
  node.type = 'color'
  node.value = validColor(value)
  node.title = 'Farbe'
  node.addEventListener('input', () => onChange(node.value))
  return node
}

function textInput (value, placeholder, className, onChange) {
  const node = el('input', className)
  node.type = 'text'
  node.value = value || ''
  node.placeholder = placeholder
  node.addEventListener('input', () => onChange(node.value))
  return node
}

/** Bearbeitbare Zeile, am Griff (oder freier Fläche) in die neue Reihenfolge ziehbar. */
function editRow (list, index, box, rerender) {
  const row = el('div', 'edit-row')
  row.dataset.index = String(index)
  // Nach dem ersten Aufbau nicht erneut einblenden (Ziehen, Hinzufügen, Entfernen).
  if (box.dataset.rendered) row.style.animation = 'none'
  const grip = el('span', 'edit-grip')
  grip.title = 'Ziehen zum Sortieren'
  grip.appendChild(icon(ICONS.grip))
  row.appendChild(grip)
  row.addEventListener('pointerdown', (e) => startRowDrag(e, row, box, (order) => {
    const moved = order.map((r) => list[Number(r.dataset.index)])
    list.splice(0, list.length, ...moved)
    rerender()
  }))
  return row
}

/* ------------------------------------------------------- stati/vorlagen */

/** Name und Beschreibung des festen Standards – nur die Farbe lässt sich ändern. */
function fixedLabel (label, description) {
  const wrap = el('span', 'edit-fixed')
  wrap.append(el('strong', 'edit-fixed-label', label), el('span', 'edit-fixed-desc', description))
  return wrap
}

// Stati mit Rolle setzt Dayboard auch selbst (siehe applyAutoStatus).
const ROLE_HINTS = {
  support: 'Wird automatisch gesetzt, wenn jemand anderes im Ticket schreibt',
  customer: 'Wird automatisch gesetzt, wenn du nach „Waiting for support“ selbst antwortest',
  done: 'Erledigt – Gruppe ist anfangs zugeklappt, Karten sind abgedunkelt'
}

function renderStatusEditor () {
  const box = $('status-editor')
  box.replaceChildren()

  statusDraft.forEach((s, i) => {
    const row = editRow(statusDraft, i, box, renderStatusEditor)
    row.appendChild(colorInput(s.color, (v) => { s.color = v }))
    if (s.default) {
      row.classList.add('fixed')
      row.appendChild(fixedLabel('Kein Status', 'Standard – Tickets ohne eigenen Status'))
      box.appendChild(row)
      return
    }
    row.appendChild(textInput(s.label, 'Kürzel', 'short', (v) => { s.label = v }))
    row.appendChild(textInput(s.menu, 'Beschreibung im Menü', 'grow', (v) => { s.menu = v }))
    if (ROLE_HINTS[s.role]) {
      const badge = el('span', 'role-badge', 'auto')
      badge.title = ROLE_HINTS[s.role]
      row.appendChild(badge)
    }

    row.appendChild(smallButton(ICONS.x, 'Status entfernen', () => {
      // Tickets mit diesem Status behalten ihren Eintrag; die Karte zeigt „?“.
      const used = Object.values(state.ticketStatus).filter((v) => v.status === s.id).length
      if (used && !confirm(`${used} Ticket(s) haben den Status „${s.label || s.menu}“.\n` +
        'Sie behalten ihren Kommentar und zeigen „?“, bis du einen anderen Status wählst.\n\nTrotzdem entfernen?')) return
      statusDraft.splice(i, 1)
      renderStatusEditor()
    }, { danger: true }))
    box.appendChild(row)
  })
  box.dataset.rendered = '1'
}

function renderTemplateEditor () {
  const box = $('template-editor')
  box.replaceChildren()

  templateDraft.forEach((t, i) => {
    const row = editRow(templateDraft, i, box, renderTemplateEditor)
    row.appendChild(colorInput(t.color, (v) => { t.color = v }))
    if (t.custom) {
      row.classList.add('fixed')
      row.appendChild(fixedLabel('Custom', 'Standard – frei getippter Text im Kommentarfeld'))
      box.appendChild(row)
      return
    }
    row.appendChild(textInput(t.text, 'Notiztext', 'grow', (v) => { t.text = v }))
    row.appendChild(smallButton(ICONS.x, 'Notiz entfernen', () => {
      templateDraft.splice(i, 1)
      renderTemplateEditor()
    }, { danger: true }))
    box.appendChild(row)
  })
  box.dataset.rendered = '1'
}

/* ---------------------------------------------------------- darstellung */

/** Theme oder Stil übernehmen: sofort zeigen und speichern (ohne „Speichern“). */
async function setAppearance (changes) {
  state.config = { ...state.config, ...changes }
  applyAppearance(state.config)
  renderAppearance()
  try {
    state.config = ensureDefaults({ ...(await api.setConfig(state.config)), ...changes })
  } catch (err) {
    api.log(`Darstellung nicht gespeichert: ${err.message}`)
  }
}

function renderAppearance () {
  const themes = $('theme-grid')
  const styles = $('style-grid')
  if (!themes || !styles) return
  const theme = themeOf(state.config)
  const style = styleOf(state.config)

  themes.replaceChildren(...THEMES.map((t) => {
    const [bg, surface, accent, accent2] = t.colors
    const tile = el('button', `look-tile${t.id === theme ? ' on' : ''}`)
    tile.type = 'button'
    tile.title = t.label
    const preview = el('span', 'theme-preview')
    preview.style.background = `radial-gradient(120% 90% at 100% 0%, ${accent2}55, transparent 60%), radial-gradient(110% 90% at 0% 100%, ${accent}40, transparent 60%), ${bg}`
    const panel = el('span', 'tp-panel')
    panel.style.background = surface
    const bar = el('span', 'tp-bar')
    bar.style.background = accent
    const dot = el('span', 'tp-dot')
    dot.style.background = accent2
    panel.append(bar, dot)
    preview.appendChild(panel)
    tile.append(preview, el('span', 'look-name', t.label))
    tile.addEventListener('click', () => setAppearance({ theme: t.id }))
    return tile
  }))

  styles.replaceChildren(...STYLES.map((s) => {
    const tile = el('button', `look-tile style-tile${s.id === style ? ' on' : ''}`)
    tile.type = 'button'
    const preview = el('span', `style-preview sp-${s.id}`)
    for (let i = 0; i < (s.id === 'compact' ? 4 : 2); i++) preview.appendChild(el('span', 'sp-card'))
    const text = el('span', 'look-text')
    text.append(el('span', 'look-name', s.label), el('span', 'look-desc', s.desc))
    tile.append(preview, text)
    tile.addEventListener('click', () => setAppearance({ style: s.id }))
    return tile
  }))

  // Hintergrund gibt es nur bei Apple Glass – nur dort ist die Seite durchsichtig.
  const backdrops = $('backdrop-grid')
  const box = backdrops.parentElement
  box.hidden = box.previousElementSibling.hidden = style !== 'glass'
  const backdrop = backdropOf(state.config)
  backdrops.replaceChildren(...BACKDROPS.map((b) => {
    const tile = el('button', `look-tile style-tile${b.id === backdrop ? ' on' : ''}`)
    tile.type = 'button'
    const text = el('span', 'look-text')
    text.append(el('span', 'look-name', b.label), el('span', 'look-desc', b.desc))
    tile.append(el('span', `style-preview bd-preview bd-${b.id}`), text)
    tile.addEventListener('click', () => setAppearance({ backdrop: b.id }))
    return tile
  }))
}

function addButton (label, onClick) {
  const btn = el('button', 'add-btn')
  btn.type = 'button'
  btn.append(icon(ICONS.plus), document.createTextNode(label))
  btn.addEventListener('click', onClick)
  return btn
}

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
  const layout = el('div', 'settings-layout')
  const nav = el('nav', 'settings-nav')
  const pages = el('div', 'settings-pages')
  pages.id = 'settings-pages'
  layout.append(nav, pages)

  const page = {}
  for (const p of PAGES) {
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
      renderStatusEditor()
      $('status-editor').querySelector('.edit-row:last-child .short')?.focus()
    })),
    hint('Reihenfolge (ziehen) = Reihenfolge im Menü und beim Sortieren. „Kein Status“ ist fest, steht aber an der Stelle, die du ihm gibst: Tickets ohne Status werden dort einsortiert. Nur die Farbe ist änderbar.'))

  // Notizen
  const templateList = el('div', 'edit-list')
  templateList.id = 'template-editor'
  page.templates.append(
    card(templateList, addButton('Notiz hinzufügen', () => {
      templateDraft.push({ text: '', color: '#8b909b' })
      renderTemplateEditor()
      $('template-editor').querySelector('.edit-row:last-child .grow')?.focus()
    })),
    hint('Erscheinen im Status-Menü unter dem Kommentarfeld. Ein Klick setzt den Text als Kommentar und färbt ihn. „Custom“ ist fest (frei getippter Text) und lässt sich ziehen. Die Reihenfolge gilt auch beim Sortieren nach Notiz.'))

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

  // Jira
  const queueRow = el('div', 'row')
  queueRow.id = 'row-queue'
  queueRow.append(
    field('Projekt', input('cfg-jira-project', cfg.jira.projectKey, { placeholder: 'SUP' })),
    field('Queue-ID', input('cfg-jira-queue', cfg.jira.queueId, { placeholder: '222' })))
  const jql = field('JQL', input('cfg-jira-jql', cfg.jira.jql))
  jql.id = 'row-jql'
  page.jira.append(
    card(
      field('Basis-URL', input('cfg-jira-url', cfg.jira.baseUrl, { placeholder: 'https://jira.example.com' })),
      field('Personal Access Token', input('cfg-jira-token', cfg.jira.token, { type: 'password', placeholder: 'Jira → Profil → Personal Access Tokens' }))),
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
      ics),
    card(
      field('Zeitraum', select('cfg-range-mode', [['week', 'Feste Wochentage'], ['days', 'Ab heute']], cal.rangeMode === 'days' ? 'days' : 'week')),
      weekRow,
      daysRow,
      rangeHint),
    card(field('Auto-Refresh (Minuten)', input('cfg-refresh', cfg.refreshMinutes || 10, { type: 'number' }))))

  // System
  page.system.append(
    card(
      switchRow('cfg-autostart', 'Mit Windows starten', 'Dayboard öffnet sich nach der Anmeldung.', cfg.autostart !== false),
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

/** Das App-Symbol als SVG (gleiches Motiv wie assets/dayboard.ico). */
export const BRAND_ICON = '<svg class="brand-icon" width="44" height="44" viewBox="0 0 256 256" aria-hidden="true"><defs><linearGradient id="bi-bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7aa7ff"/><stop offset="1" stop-color="#6a4cf5"/></linearGradient></defs><rect x="8" y="8" width="240" height="240" rx="60" fill="url(#bi-bg)"/><rect x="48" y="66" width="160" height="142" rx="26" fill="#fff"/><path d="M48 104h160" stroke="#dfe6ff" stroke-width="2"/><rect x="84" y="44" width="18" height="40" rx="9" fill="#fff"/><rect x="154" y="44" width="18" height="40" rx="9" fill="#fff"/><rect x="68" y="122" width="34" height="66" rx="9" fill="#5b8cff"/><rect x="111" y="122" width="34" height="44" rx="9" fill="#9a86ff"/><rect x="154" y="122" width="34" height="28" rx="9" fill="#c7d3f5"/></svg>'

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

async function fillInfo () {
  const row = $('version-row')
  try {
    const info = await api.appInfo()
    const actions = el('div', 'about-actions')
    const notes = el('button', 'btn btn-ghost', 'Patchnotes')
    notes.type = 'button'
    notes.addEventListener('click', showAllPatchNotes)
    row.replaceChildren(el('strong', null, 'Dayboard'), el('span', 'muted', `Version ${info.version}`), actions)
    if (info.canUpdate) {
      const status = el('span', 'muted', info.pendingUpdate ? `Version ${info.pendingUpdate} bereit` : '')
      const check = el('button', 'link-btn', 'Nach Updates suchen')
      check.type = 'button'
      check.addEventListener('click', async () => {
        status.textContent = 'Suche …'
        const pending = await api.checkUpdate()
        status.textContent = pending ? `Version ${pending} bereit – Hinweis unten rechts` : 'Aktuell'
      })
      actions.append(check, status, notes)
    } else {
      actions.append(el('span', 'muted', 'Entwicklungs-Build – Updates nur in der installierten App'), notes)
    }
  } catch {
    row.textContent = 'Dayboard'
  }

  const dir = await api.getDataDir()
  const data = $('data-dir')
  data.replaceChildren(
    document.createTextNode('Notizen, Stati, Todos und Einstellungen liegen in '),
    el('code', null, dir),
    document.createTextNode(' – Updates ändern dort nichts. Täglich eine Sicherung unter backup\\. '))
  const open = el('button', 'link-btn', 'Datenordner öffnen')
  open.type = 'button'
  open.addEventListener('click', () => api.openDataFolder())
  data.appendChild(open)
}

/* ------------------------------------------------------- öffnen/sichern */

/** Entwürfe aus dem gespeicherten Stand neu aufsetzen (beim Öffnen und nach dem Speichern). */
function loadDrafts () {
  statusDraft = (state.config.ownStatuses || []).map((s) => ({ ...s }))
  // _from merkt sich den gespeicherten Stand: Wird eine Vorlage umbenannt
  // oder umgefärbt, ziehen die Tickets mit diesem Kommentar beim Speichern mit.
  templateDraft = (state.config.noteTemplates || []).map((t) => ({ ...t, _from: { text: t.text || '', color: t.color } }))
}

export async function openSettings () {
  const overlay = $('settings')
  ensureDefaults(state.config)
  loadDrafts()

  const modal = el('div', 'modal')
  modal.setAttribute('role', 'dialog')
  modal.setAttribute('aria-modal', 'true')

  const head = el('div', 'modal-head')
  head.appendChild(el('h2', null, 'Einstellungen'))
  const close = el('button', 'icon-btn')
  close.title = 'Schliessen (Esc)'
  close.type = 'button'
  close.setAttribute('aria-label', 'Schliessen')
  close.appendChild(icon(ICONS.x))
  close.addEventListener('click', closeSettings)
  head.appendChild(close)

  const foot = el('div', 'modal-foot')
  const saved = el('span', 'save-state')
  saved.id = 'save-state'
  const cancel = el('button', 'btn btn-ghost', 'Schliessen')
  cancel.addEventListener('click', closeSettings)
  const save = el('button', 'btn btn-primary', 'Speichern')
  save.addEventListener('click', saveSettings)
  foot.append(saved, cancel, save)

  modal.append(head, build(), foot)
  overlay.replaceChildren(modal)
  overlay.hidden = false

  renderStatusEditor()
  renderTemplateEditor()
  renderAppearance()
  for (const id of ['cfg-jira-mode', 'cfg-cal-source', 'cfg-range-mode']) $(id).addEventListener('change', toggleRows)
  for (const id of ['cfg-week-from', 'cfg-week-to']) $(id).addEventListener('change', updateRangeHint)
  toggleRows()
  showPage(currentPage)

  // Die Registry ist beim Autostart die Wahrheit, nicht die Config.
  $('cfg-autostart').checked = await api.getAutostart()
  fillInfo()
}

export function closeSettings () {
  $('settings').hidden = true
  $('settings').replaceChildren()
}

export const isSettingsOpen = () => !$('settings').hidden

async function saveSettings () {
  const cfg = state.config
  const autostart = $('cfg-autostart').checked
  await api.setAutostart(autostart)

  state.config = ensureDefaults(await api.setConfig({
    ...cfg,
    autostart, // nach dem Spread, sonst gewinnt der alte Wert
    autoUpdate: $('cfg-auto-update').checked,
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
  }))

  await carryTemplateChanges()

  // Das Fenster bleibt offen – weiter bearbeiten, mit „Schliessen“ oder Esc beenden.
  loadDrafts()
  renderStatusEditor()
  renderTemplateEditor()
  const saved = $('save-state')
  saved.textContent = 'Gespeichert ✓'
  saved.classList.remove('show')
  void saved.offsetWidth // Animation neu starten
  saved.classList.add('show')
  clearTimeout(savedTimer)
  savedTimer = setTimeout(() => saved.classList.remove('show'), 2500)
  onSaved()
}

/**
 * Tickets speichern den Text einer Vorlage, nicht ihre ID. Wird eine Vorlage
 * umbenannt („Mac“ → „Mac 16"“) oder umgefärbt, übernehmen alle Tickets, deren
 * Kommentar noch dem alten Text entspricht, den neuen Text und die neue Farbe.
 * Entfernte Vorlagen lassen die Kommentare stehen.
 */
async function carryTemplateChanges () {
  const norm = (text) => (text || '').trim().toLocaleLowerCase('de-CH')
  const changes = new Map()
  for (const t of templateDraft) {
    const text = (t.text || '').trim()
    if (t.custom || !t._from || !norm(t._from.text) || !text) continue
    const color = validColor(t.color)
    if (t._from.text.trim() === text && validColor(t._from.color) === color) continue
    changes.set(norm(t._from.text), { note: text, noteColor: color })
  }
  if (!changes.size) return

  let touched = 0
  for (const entry of Object.values(state.ticketStatus)) {
    const change = changes.get(norm(entry.note))
    if (!change) continue
    Object.assign(entry, change)
    touched++
  }
  if (touched) {
    api.log(`vorlagen geändert: ${touched} Ticket-Kommentar(e) nachgezogen`)
    await saveTicketStatus()
  }
}

export function initSettings (afterSave) {
  onSaved = afterSave
  $('open-settings').addEventListener('click', openSettings)
  $('settings').addEventListener('mousedown', (e) => {
    if (e.target === $('settings')) closeSettings()
  })
}
