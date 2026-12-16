// Eintritte und die Excel-Tabelle, der rechnende Teil (ohne Oberfläche und ohne Host): an welchem Standort
// jemand anfängt, ob die Person schon in der Tabelle steht und was dort noch fehlt. Geraten wird nichts:
// Was sich nicht eindeutig ergibt, bleibt offen und wird als offen angezeigt. Eingetragen wird erst nach
// einem Klick, und zwar vom festen Skript in Core/OnboardingTableWriter.cs.

import { fmtStart, samePerson, personMatches } from './onboarding-data.js'
import { t } from './i18n.js'

/** Spalten, die der HUB kennt, in der Reihenfolge der Anzeige. required: ohne sie findet er niemanden. */
export const TABLE_FIELDS = [
  { id: 'start', label: t('Eintrittsdatum'), required: true },
  { id: 'first', label: t('Vorname'), required: true },
  { id: 'last', label: t('Nachname'), required: true },
  { id: 'account', label: t('Kürzel'), required: true },
  { id: 'site', label: t('Standort') },
  { id: 'device', label: t('Gerät') },
  { id: 'managerFirst', label: t('Vorgesetzte/r: Vorname') },
  { id: 'managerLast', label: t('Vorgesetzte/r: Nachname') },
  { id: 'manager', label: t('Vorgesetzte/r: ganzer Name') },
  { id: 'share', label: t('Home-Ordner erledigt (Ja)') }
]

const plain = (text) => String(text || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/ß/g, 'ss').replace(/ae/g, 'a').replace(/oe/g, 'o').replace(/ue/g, 'u').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const same = (a, b) => plain(a) !== '' && plain(a) === plain(b)

/** Eingetragene Standorte, deren Name in einem Text vorkommt („Cloud/.NET Bern“, „Frankfurt am Main“). */
const namedIn = (text, sites) => sites.filter((s) => plain(s.name) && ` ${plain(text)} `.includes(` ${plain(s.name)} `))

/**
 * Standort: { name, remote, why, options }. Es zählt der Reihe nach: von Hand gewählt, schon in der Tabelle,
 * im Ticket genannt, Standort der Vorgesetzten. name ist '' wenn es unklar ist; options sind dann die
 * möglichen. remote (dort ist nichts vor Ort zu tun) ist undefined, solange es sich nicht sagen lässt.
 */
export function siteOf (info, { sites, managers = {}, row = null, chosen = '' }) {
  const known = (name) => sites.find((s) => same(s.name, name))
  const is = (name, why) => ({ name: known(name)?.name || name, remote: known(name)?.remote, why, options: [] })
  if (chosen) return is(chosen, t('von dir gewählt'))
  if (row?.site) return is(row.site, t('steht in der Tabelle'))
  for (const text of [info.site, info.org]) {
    const hits = namedIn(text, sites)
    if (hits.length === 1) return is(hits[0].name, t('im Ticket: {text}', { text }))
  }
  const boss = managers[info.manager]
  const options = (boss?.sites || []).map(known).filter(Boolean)
  if (options.length === 1) return is(options[0].name, t('{manager} arbeitet laut AD dort', { manager: `${boss.first} ${boss.last}` }))
  const remote = options.length && options.every((s) => !!s.remote === !!options[0].remote) ? !!options[0].remote : undefined
  return { name: '', remote, why: options.length ? t('{manager} ist laut AD an mehreren Standorten', { manager: `${boss.first} ${boss.last}` }) : '', options: options.map((s) => s.name) }
}

/** Zeile der Person: gleiches Kürzel und dazu gleicher Monat oder Name – Kürzel werden nach Austritten wieder vergeben. */
function findRow (info, rows) {
  const month = info.start.slice(0, 7)
  const inMonth = (r) => !!month && String(r.start).startsWith(month)
  return rows.find((r) => same(r.account, info.account) && (inMonth(r) || personMatches(info, r))) ||
    rows.find((r) => !r.account && inMonth(r) && samePerson(info, r) === true) || null
}

/** Was der HUB eintragen würde. Das Gerät nur in einer Schreibweise, die es in der Tabelle schon gibt. */
function valuesFor (info, { account, managers = {}, site, rows }) {
  const boss = managers[info.manager]
  const mine = samePerson(info, account || {}) === true ? account : null
  return {
    start: info.start,
    first: info.first || mine?.first || '',
    last: info.last || mine?.last || '',
    account: info.account,
    site: site.name,
    device: rows.find((r) => same(r.device, info.device))?.device || '',
    managerFirst: boss?.first || '',
    managerLast: boss?.last || '',
    manager: boss ? `${boss.first} ${boss.last}` : ''
  }
}

/** Warum ein Wert offen bleibt – damit klar ist, wo man nachsehen muss. */
function reasonFor (field, info, site) {
  switch (field) {
    case 'site': return site.options.length ? site.options.join(' / ') : t('unklar')
    case 'device': return info.device ? t('im Ticket: {text}', { text: info.device }) : t('steht nicht im Ticket')
    case 'managerFirst': case 'managerLast': case 'manager': return info.manager ? t('im Ticket: {text}', { text: info.manager }) : t('steht nicht im Ticket')
    default: return t('steht nicht im Ticket')
  }
}

/**
 * Stand in der Tabelle: { row, person, missing: [{ id, label, value, reason }], complete, warnings }.
 * table: { columns, rows } vom Host, null = nicht gelesen. An Standorten ohne Arbeit vor Ort darf das Gerät leer sein.
 */
export function tableState (info, table, ctx) {
  const row = ctx.row
  const person = valuesFor(info, { ...ctx, rows: table.rows })
  const fields = TABLE_FIELDS.filter((f) => f.id !== 'share' && table.columns.includes(f.id) && !(f.id === 'device' && ctx.site.remote && !person.device))
  const missing = fields.filter((f) => !row?.[f.id]).map((f) => ({ id: f.id, label: f.label, value: f.id === 'start' ? fmtStart(person.start) : person[f.id], reason: person[f.id] ? '' : reasonFor(f.id, info, ctx.site) }))
  const warnings = []
  if (row) {
    if (row.start && info.start && row.start !== info.start) warnings.push(t('In der Tabelle (Zeile {row}) steht als Eintritt {table}, im Ticket {ticket}.', { row: row.row, table: fmtStart(row.start), ticket: fmtStart(info.start) }))
    for (const id of ['first', 'last']) {
      if (row[id] && person[id] && !same(row[id], person[id])) warnings.push(t('Name anders geschrieben: in der Tabelle (Zeile {row}) „{table}“, im Ticket „{ticket}“.', { row: row.row, table: row[id], ticket: person[id] }))
    }
  }
  return { row, person, missing, complete: !!row && !missing.length, warnings }
}

export { findRow }
