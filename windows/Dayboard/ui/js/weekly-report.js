// Wochen- und Tagesbericht: Kacheln im HUB. Erledigte Tickets kommen aus Jira
// (jira.weekly, Bearbeiter = du), offene, wartende und das älteste Ticket aus der
// Liste, die der HUB ohnehin geladen hat. Was auf der Kachel steht, wählst du im
// Bearbeitungsmodus (REPORT_FIELDS, DAILY_FIELDS, hub-layout.js).

import { api } from './api.js'
import { state, entryOf, statusByRole } from './state.js'
import { el, icon, fmtTime, startOfDay } from './util.js'
import { fieldOn } from './hub-layout.js'

const CHART_ICON = '<svg width="44" height="44" viewBox="0 0 256 256" aria-hidden="true"><defs><linearGradient id="ht-wr" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5ee0b0"/><stop offset="1" stop-color="#2b9fd9"/></linearGradient></defs><rect x="8" y="8" width="240" height="240" rx="60" fill="url(#ht-wr)"/><rect x="62" y="132" width="32" height="62" rx="10" fill="#fff" opacity=".75"/><rect x="112" y="96" width="32" height="98" rx="10" fill="#fff"/><rect x="162" y="62" width="32" height="132" rx="10" fill="#fff" opacity=".9"/></svg>'

const SUN_ICON = '<svg width="44" height="44" viewBox="0 0 256 256" aria-hidden="true"><defs><linearGradient id="ht-dr" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffd76b"/><stop offset="1" stop-color="#ff9a4d"/></linearGradient></defs><rect x="8" y="8" width="240" height="240" rx="60" fill="url(#ht-dr)"/><circle cx="128" cy="128" r="40" fill="#fff"/><g stroke="#fff" stroke-width="16" stroke-linecap="round"><path d="M128 52v18M128 186v18M52 128h18M186 128h18M74 74l13 13M169 169l13 13M182 74l-13 13M87 169l-13 13"/></g></svg>'

const DAY = 86_400_000

// Mehr passt nicht lesbar auf die Kachel; Gross zeigt alles.
const MAX_STATS = { small: 2, wide: 5, large: 99 }

export const REPORT_FIELDS = [
  ['done', 'Erledigt (deine Tickets)'],
  ['open', 'Offen'],
  ['waiting', 'Warten auf Kunde'],
  ['age', 'Ø Tage offen'],
  ['fresh', 'Neu diese Woche', false],
  ['oldest', 'Ältestes Ticket']
]

export const DAILY_FIELDS = [
  ['done', 'Heute erledigt (deine Tickets)'],
  ['fresh', 'Neu heute'],
  ['turn', 'Du bist dran'],
  ['meetings', 'Termine heute'],
  ['tasks', 'Offene Aufgaben'],
  ['next', 'Nächster Termin']
]

/** Kalenderwoche nach ISO (Woche mit dem ersten Donnerstag ist KW 1). */
function isoWeek (date) {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()))
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7))
  return Math.ceil(((d - Date.UTC(d.getUTCFullYear(), 0, 1)) / DAY + 1) / 7)
}

const ageDays = (issue) => {
  const since = Date.parse(issue.created || issue.updated || '')
  return Number.isFinite(since) ? Math.max(0, Math.floor((Date.now() - since) / DAY)) : null
}

function mondayStart () {
  const d = startOfDay(new Date())
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  return d.getTime()
}

/** Wartet auf den Kunden: dein eigener Status mit dieser Rolle („Waiting on customer“), sonst der Jira-Status. */
function waitsForCustomer (issue) {
  const customer = statusByRole('customer')
  if (customer) return entryOf(issue.key)?.status === customer.id
  return /customer|kunde/i.test(issue.status || '')
}

function stat (value, label, sub) {
  const node = el('div', 'hub-stat')
  node.append(el('strong', null, value), el('span', null, label))
  if (sub) node.appendChild(el('em', null, sub))
  return node
}

/** Gemeinsame Hülle: Kopf, Zahlen (nur die gewählten) und optional ein Link rechts im Kopf. */
function shell (id, index, size, iconMarkup, title, subtitle, fields, stats) {
  const node = el('div', `hub-tile size-${size} report`)
  node.style.setProperty('--i', String(index))
  const head = el('div', 'hub-tile-head')
  head.appendChild(icon(iconMarkup))
  const text = el('div', 'hub-tile-text')
  text.append(el('h3', null, title), el('p', null, subtitle))
  head.appendChild(text)
  node.appendChild(head)

  const on = (key) => fieldOn(id, key, fields.find((f) => f[0] === key)?.[2] ?? true)
  const row = el('div', 'hub-stats')
  for (const [key, make] of stats) {
    if (on(key) && row.childElementCount < MAX_STATS[size]) row.appendChild(make())
  }
  if (row.childElementCount) node.appendChild(row)
  return { node, head, on }
}

function linkRow (className, title, parts, onClick) {
  const link = el('button', `report-oldest ${className}`)
  link.type = 'button'
  link.title = title
  link.append(...parts)
  link.addEventListener('click', onClick)
  return link
}

export function reportTile (index, size = 'wide') {
  const issues = state.issues
  const weekly = state.weekly?.ok ? state.weekly : null
  const ages = issues.map(ageDays).filter((a) => a !== null)
  const monday = mondayStart()
  const { node, head, on } = shell('report', index, size, CHART_ICON, 'Wochenbericht', `KW ${isoWeek(new Date())} · seit Montag`, REPORT_FIELDS, [
    ['done', () => stat(weekly ? String(weekly.resolvedThisWeek) : '–', 'erledigt', weekly ? `letzte Woche ${weekly.resolvedLastWeek}` : null)],
    ['open', () => stat(String(issues.length), 'offen')],
    ['waiting', () => stat(String(issues.filter(waitsForCustomer).length), 'warten auf Kunde')],
    ['age', () => stat(ages.length ? String(Math.round(ages.reduce((a, b) => a + b, 0) / ages.length)) : '–', 'Ø Tage offen')],
    ['fresh', () => stat(String(issues.filter((i) => Date.parse(i.created || '') >= monday).length), 'neu diese Woche')]
  ])

  // Ältestes offenes Ticket – ein Klick öffnet es wie überall im HUB.
  const oldest = issues
    .map((issue) => ({ issue, age: ageDays(issue) }))
    .filter((x) => x.age !== null)
    .sort((a, b) => b.age - a.age)[0]
  if (oldest && size !== 'small' && on('oldest')) {
    head.appendChild(linkRow('', 'Ticket öffnen', [
      el('span', 'muted', 'Ältestes'),
      el('b', null, oldest.issue.key),
      el('span', null, [oldest.issue.reporter, `${oldest.age} Tage`].filter(Boolean).join(' · '))
    ], () => api.openTicket(oldest.issue.url, oldest.issue.key)))
  }
  return node
}

export function dailyTile (index, size = 'wide') {
  const issues = state.issues
  const weekly = state.weekly?.ok ? state.weekly : null
  const dayStart = startOfDay(new Date()).getTime()
  const dayEnd = dayStart + DAY
  const now = Date.now()
  const today = state.events.filter((ev) => Date.parse(ev.start) < dayEnd && Date.parse(ev.end) > dayStart)
  const support = statusByRole('support')
  const label = new Date().toLocaleDateString('de-CH', { weekday: 'long', day: 'numeric', month: 'long' })
  const { node, head, on } = shell('daily', index, size, SUN_ICON, 'Tagesbericht', label, DAILY_FIELDS, [
    ['done', () => stat(weekly?.resolvedToday != null ? String(weekly.resolvedToday) : '–', 'erledigt', weekly?.resolvedYesterday != null ? `gestern ${weekly.resolvedYesterday}` : null)],
    ['fresh', () => stat(String(issues.filter((i) => Date.parse(i.created || '') >= dayStart).length), 'neu heute')],
    ['turn', () => stat(support ? String(issues.filter((i) => entryOf(i.key)?.status === support.id).length) : '–', 'du bist dran')],
    ['meetings', () => stat(String(today.length), 'Termine', today.length ? `${today.filter((ev) => Date.parse(ev.end) > now).length} noch offen` : null)],
    ['tasks', () => stat(String(state.todos.filter((t) => !t.done).length), 'Aufgaben')]
  ])

  const next = today
    .filter((ev) => !ev.allDay && Date.parse(ev.start) > now)
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))[0]
  if (next && size !== 'small' && on('next')) {
    const box = el('div', 'report-oldest report-next')
    box.title = next.summary || ''
    box.append(el('span', 'muted', 'Nächster'), el('b', null, fmtTime(new Date(next.start))), el('span', null, next.summary || '(ohne Titel)'))
    head.appendChild(box)
  }
  return node
}
