// Wochenbericht: Kachel im HUB direkt unter dem Dayboard. Erledigte Tickets
// kommen aus Jira (jira.weekly, Bearbeiter = du, seit Montag), offene, wartende
// und das älteste Ticket aus der Liste, die das Dayboard ohnehin geladen hat.

import { api } from './api.js'
import { state, entryOf, statusByRole } from './state.js'
import { el, icon } from './util.js'

const CHART_ICON = '<svg width="44" height="44" viewBox="0 0 256 256" aria-hidden="true"><defs><linearGradient id="ht-wr" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5ee0b0"/><stop offset="1" stop-color="#2b9fd9"/></linearGradient></defs><rect x="8" y="8" width="240" height="240" rx="60" fill="url(#ht-wr)"/><rect x="62" y="132" width="32" height="62" rx="10" fill="#fff" opacity=".75"/><rect x="112" y="96" width="32" height="98" rx="10" fill="#fff"/><rect x="162" y="62" width="32" height="132" rx="10" fill="#fff" opacity=".9"/></svg>'

const DAY = 86_400_000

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

export function reportTile (index) {
  const node = el('div', 'hub-tile size-wide report')
  node.style.setProperty('--i', String(index))

  const head = el('div', 'hub-tile-head')
  head.appendChild(icon(CHART_ICON))
  const text = el('div', 'hub-tile-text')
  text.append(el('h3', null, 'Wochenbericht'), el('p', null, `KW ${isoWeek(new Date())} · seit Montag`))
  head.appendChild(text)
  node.appendChild(head)

  const issues = state.issues
  const weekly = state.weekly?.ok ? state.weekly : null
  const ages = issues.map(ageDays).filter((a) => a !== null)
  const row = el('div', 'hub-stats')
  row.append(
    stat(weekly ? String(weekly.resolvedThisWeek) : '–', 'erledigt', weekly ? `letzte Woche ${weekly.resolvedLastWeek}` : null),
    stat(String(issues.length), 'offen'),
    stat(String(issues.filter(waitsForCustomer).length), 'warten auf Kunde'),
    stat(ages.length ? String(Math.round(ages.reduce((a, b) => a + b, 0) / ages.length)) : '–', 'Ø Tage offen'))
  node.appendChild(row)

  // Ältestes offenes Ticket – ein Klick öffnet es wie im Dayboard.
  const oldest = issues
    .map((issue) => ({ issue, age: ageDays(issue) }))
    .filter((x) => x.age !== null)
    .sort((a, b) => b.age - a.age)[0]
  if (oldest) {
    const link = el('button', 'report-oldest')
    link.type = 'button'
    link.title = 'Ticket öffnen'
    link.append(
      el('span', 'muted', 'Ältestes'),
      el('b', null, oldest.issue.key),
      el('span', null, [oldest.issue.reporter, `${oldest.age} Tage`].filter(Boolean).join(' · ')))
    link.addEventListener('click', () => api.openTicket(oldest.issue.url, oldest.issue.key))
    head.appendChild(link)
  }
  return node
}
