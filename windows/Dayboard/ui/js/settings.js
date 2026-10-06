// Einstellungen: Ticket-Stati, Antwortvorlagen, Jira, Kalender, System, Info.
// Alle Änderungen wirken erst mit „Speichern“; „Abbrechen“ verwirft sie.

import { api } from './api.js'
import { state } from './state.js'
import { $, el, icon, ICONS, clamp, validColor } from './util.js'

const WEEKDAYS = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag']

let statusDraft = []
let templateDraft = []
let onSaved = () => {}

/* ---------------------------------------------------------- bausteine */

const section = (title) => el('div', 'section-title', title)
const hint = (text) => el('p', 'hint', text)

function field (label, control) {
  const wrap = el('label', 'field')
  wrap.append(document.createTextNode(label), control)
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

function checkRow (id, label, checked) {
  const wrap = el('label', 'check-row')
  const box = el('input')
  box.type = 'checkbox'
  box.id = id
  box.checked = !!checked
  wrap.append(box, el('span', null, label))
  return wrap
}

function smallButton (svg, title, onClick, { disabled = false, danger = false } = {}) {
  const btn = el('button', `edit-btn${danger ? ' danger' : ''}`)
  btn.type = 'button'
  btn.title = title
  btn.disabled = disabled
  btn.appendChild(icon(svg))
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

function move (list, index, delta, rerender) {
  const target = index + delta
  if (target < 0 || target >= list.length) return
  ;[list[index], list[target]] = [list[target], list[index]]
  rerender()
}

/* ------------------------------------------------------- stati/vorlagen */

function renderStatusEditor () {
  const box = $('status-editor')
  box.replaceChildren()
  if (!statusDraft.length) box.appendChild(hint('Keine eigenen Stati.'))

  statusDraft.forEach((s, i) => {
    const row = el('div', 'edit-row')
    row.appendChild(colorInput(s.color, (v) => { s.color = v }))
    row.appendChild(textInput(s.label, 'Kürzel', 'short', (v) => { s.label = v }))
    row.appendChild(textInput(s.menu, 'Beschreibung im Menü', 'grow', (v) => { s.menu = v }))

    const last = el('label', 'edit-check')
    last.title = 'Nach den Tickets ohne Status einsortieren'
    const box2 = el('input')
    box2.type = 'checkbox'
    box2.checked = !!s.sortLast
    box2.addEventListener('change', () => { s.sortLast = box2.checked })
    last.append(box2, el('span', null, 'hinten'))
    row.appendChild(last)

    row.appendChild(smallButton(ICONS.up, 'Nach oben', () => move(statusDraft, i, -1, renderStatusEditor), { disabled: i === 0 }))
    row.appendChild(smallButton(ICONS.down, 'Nach unten', () => move(statusDraft, i, 1, renderStatusEditor), { disabled: i === statusDraft.length - 1 }))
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
}

function renderTemplateEditor () {
  const box = $('template-editor')
  box.replaceChildren()
  if (!templateDraft.length) box.appendChild(hint('Keine Vorlagen.'))

  templateDraft.forEach((t, i) => {
    const row = el('div', 'edit-row')
    row.appendChild(colorInput(t.color, (v) => { t.color = v }))
    row.appendChild(textInput(t.text, 'Antworttext', 'grow', (v) => { t.text = v }))
    row.appendChild(smallButton(ICONS.up, 'Nach oben', () => move(templateDraft, i, -1, renderTemplateEditor), { disabled: i === 0 }))
    row.appendChild(smallButton(ICONS.down, 'Nach unten', () => move(templateDraft, i, 1, renderTemplateEditor), { disabled: i === templateDraft.length - 1 }))
    row.appendChild(smallButton(ICONS.x, 'Vorlage entfernen', () => {
      templateDraft.splice(i, 1)
      renderTemplateEditor()
    }, { danger: true }))
    box.appendChild(row)
  })
}

function addButton (label, onClick) {
  const btn = el('button', 'add-btn', `+ ${label}`)
  btn.type = 'button'
  btn.addEventListener('click', onClick)
  return btn
}

/* ------------------------------------------------------------- aufbau */

function build () {
  const cfg = state.config
  const cal = cfg.calendar
  const body = el('div', 'modal-body')

  // Stati
  body.appendChild(section('Ticket-Status'))
  const statusList = el('div', 'edit-list')
  statusList.id = 'status-editor'
  body.append(statusList, addButton('Status hinzufügen', () => {
    statusDraft.push({ id: `s-${Date.now().toString(36)}`, label: '', menu: '', color: '#5b8cff', sortLast: false })
    renderStatusEditor()
    $('status-editor').querySelector('.edit-row:last-child .short')?.focus()
  }))
  body.appendChild(hint('Reihenfolge = Reihenfolge im Menü und beim Sortieren. „hinten“ sortiert Tickets mit diesem Status nach denen ohne Status ein.'))

  // Vorlagen
  body.appendChild(section('Antwortvorlagen'))
  const templateList = el('div', 'edit-list')
  templateList.id = 'template-editor'
  body.append(templateList, addButton('Vorlage hinzufügen', () => {
    templateDraft.push({ text: '', color: '#8b909b' })
    renderTemplateEditor()
    $('template-editor').querySelector('.edit-row:last-child .grow')?.focus()
  }))
  body.appendChild(hint('Erscheinen im Status-Menü unter dem Kommentarfeld. Ein Klick setzt den Text als Kommentar und färbt ihn.'))

  // Jira
  body.appendChild(section('Jira'))
  body.appendChild(field('Basis-URL', input('cfg-jira-url', cfg.jira.baseUrl, { placeholder: 'https://jira.example.com' })))
  body.appendChild(field('Personal Access Token', input('cfg-jira-token', cfg.jira.token, { type: 'password', placeholder: 'Jira → Profil → Personal Access Tokens' })))
  body.appendChild(field('Quelle', select('cfg-jira-mode', [['queue', 'Service-Desk-Queue'], ['jql', 'Eigene JQL-Abfrage']], cfg.jira.mode === 'jql' ? 'jql' : 'queue')))
  const queueRow = el('div', 'row')
  queueRow.id = 'row-queue'
  queueRow.append(
    field('Projekt', input('cfg-jira-project', cfg.jira.projectKey, { placeholder: 'SUP' })),
    field('Queue-ID', input('cfg-jira-queue', cfg.jira.queueId, { placeholder: '222' })))
  body.appendChild(queueRow)
  const jql = field('JQL', input('cfg-jira-jql', cfg.jira.jql))
  jql.id = 'row-jql'
  body.appendChild(jql)

  // Kalender
  body.appendChild(section('Kalender'))
  body.appendChild(field('Quelle', select('cfg-cal-source', [['outlook', 'Lokales Outlook (empfohlen, kein Token nötig)'], ['ics', 'Veröffentlichter ICS-Feed']], cal.source === 'ics' ? 'ics' : 'outlook')))
  const ics = field('ICS-URL (Outlook → Kalender freigeben → ICS-Link)', input('cfg-ics', cal.icsUrl, { placeholder: 'https://outlook.office365.com/owa/calendar/…/calendar.ics' }))
  ics.id = 'row-ics'
  body.appendChild(ics)
  body.appendChild(field('Zeitraum', select('cfg-range-mode', [['week', 'Feste Wochentage'], ['days', 'Ab heute']], cal.rangeMode === 'days' ? 'days' : 'week')))
  const weekRow = el('div', 'row')
  weekRow.id = 'row-range-week'
  const days = WEEKDAYS.map((name, i) => [i + 1, name])
  weekRow.append(
    field('Von', select('cfg-week-from', days, clamp(cal.weekFrom, 1, 7, 1))),
    field('Bis', select('cfg-week-to', days, clamp(cal.weekTo, 1, 7, 3))))
  body.appendChild(weekRow)
  const daysRow = field('Anzahl Tage (heute mitgezählt)', input('cfg-days-ahead', clamp(cal.daysAhead, 1, 14, 7), { type: 'number' }))
  daysRow.id = 'row-range-days'
  body.appendChild(daysRow)
  const rangeHint = hint('')
  rangeHint.id = 'range-hint'
  body.appendChild(rangeHint)
  body.appendChild(field('Auto-Refresh (Minuten)', input('cfg-refresh', cfg.refreshMinutes || 10, { type: 'number' })))

  // System
  body.appendChild(section('System'))
  body.appendChild(checkRow('cfg-autostart', 'Mit Windows starten', cfg.autostart !== false))
  body.appendChild(checkRow('cfg-open-browser', 'Tickets im Browser öffnen', cfg.openTicketsInBrowser !== false))
  body.appendChild(field('Browser', select('cfg-browser', [['brave', 'Brave'], ['', 'Standardbrowser']], cfg.browser === 'brave' ? 'brave' : '')))
  body.appendChild(hint('Ohne Haken öffnen Tickets im eigenen App-Fenster mit dauerhafter Anmeldung. Beide Wege stehen auch im Rechtsklick-Menü jeder Karte.'))

  // Info
  body.appendChild(section('Info'))
  const version = el('div', 'version-row')
  version.id = 'version-row'
  body.appendChild(version)
  const data = hint('')
  data.id = 'data-dir'
  body.appendChild(data)

  return body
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

async function fillInfo () {
  const row = $('version-row')
  try {
    const info = await api.appInfo()
    row.replaceChildren(el('span', null, `Dayboard ${info.version}`))
    if (info.canUpdate) {
      const status = el('span', 'muted', info.pendingUpdate ? `Version ${info.pendingUpdate} bereit` : '')
      const check = el('button', 'link-btn', 'Nach Updates suchen')
      check.type = 'button'
      check.addEventListener('click', async () => {
        status.textContent = 'Suche …'
        const pending = await api.checkUpdate()
        status.textContent = pending ? `Version ${pending} bereit – Hinweis unten rechts` : 'Aktuell'
      })
      row.append(check, status)
    } else {
      row.appendChild(el('span', 'muted', 'Entwicklungs-Build – Updates nur in der installierten App'))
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

export async function openSettings () {
  const overlay = $('settings')
  statusDraft = (state.config.ownStatuses || []).map((s) => ({ ...s }))
  templateDraft = (state.config.noteTemplates || []).map((t) => ({ ...t }))

  const modal = el('div', 'modal')
  modal.setAttribute('role', 'dialog')
  modal.setAttribute('aria-modal', 'true')

  const head = el('div', 'modal-head')
  head.appendChild(el('h2', null, 'Einstellungen'))
  const close = el('button', 'icon-btn')
  close.type = 'button'
  close.setAttribute('aria-label', 'Schliessen')
  close.appendChild(icon(ICONS.x))
  close.addEventListener('click', closeSettings)
  head.appendChild(close)

  const foot = el('div', 'modal-foot')
  const saved = el('span', 'save-state')
  saved.id = 'save-state'
  const cancel = el('button', 'btn btn-ghost', 'Abbrechen')
  cancel.addEventListener('click', closeSettings)
  const save = el('button', 'btn btn-primary', 'Speichern')
  save.addEventListener('click', saveSettings)
  foot.append(saved, cancel, save)

  modal.append(head, build(), foot)
  overlay.replaceChildren(modal)
  overlay.hidden = false

  renderStatusEditor()
  renderTemplateEditor()
  for (const id of ['cfg-jira-mode', 'cfg-cal-source', 'cfg-range-mode']) $(id).addEventListener('change', toggleRows)
  for (const id of ['cfg-week-from', 'cfg-week-to']) $(id).addEventListener('change', updateRangeHint)
  toggleRows()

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

  state.config = await api.setConfig({
    ...cfg,
    autostart, // nach dem Spread, sonst gewinnt der alte Wert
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
      sortLast: !!s.sortLast
    })),
    noteTemplates: templateDraft
      .map((t) => ({ ...t, text: (t.text || '').trim(), color: validColor(t.color) }))
      .filter((t) => t.text)
  })

  $('save-state').textContent = 'Gespeichert ✓'
  setTimeout(closeSettings, 350)
  onSaved()
}

export function initSettings (afterSave) {
  onSaved = afterSave
  $('open-settings').addEventListener('click', openSettings)
  $('settings').addEventListener('mousedown', (e) => {
    if (e.target === $('settings')) closeSettings()
  })
}
