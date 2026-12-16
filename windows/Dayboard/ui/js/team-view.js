// Team-Sync in der Oberfläche: Namen der anderen und ihre Tickets zum Ansehen (Werkzeug „Tickets“, Auswahl oben).
// Nur Status, Notizen und Fortschritt kommen vom Team; Titel und Inhalt lädt der eigene Jira-Zugang.
//
// Wem ein Ticket in Jira zugewiesen ist, der bestimmt seinen Status und Fortschritt (ownerOf): In allen Listen
// steht bei Tickets anderer Mitglieder deren Stand, ohne dass man ihn hier ändern kann.

import { team } from './team-sync.js'
import { shared } from './team-merge.js'
import { company } from './company.js'
import { el, validColor, relativeTime, fmtShortDate, fmtTime } from './util.js'
import { t } from './i18n.js'

const record = (user, name) => team.people.get(user)?.get(name)
const list = (x) => (Array.isArray(x) ? x.filter((i) => i && typeof i === 'object') : [])

export const personName = (user) => String(record(user, 'profile')?.name || '').trim() || t('Profil {id}', { id: user.slice(0, 4) })

/** Was die Firma ausser dem Namen wissen wollte, z. B. „Kürzel: mum“. */
export const personFields = (user) => (company.profile?.ask || [])
  .map((f) => [f.label, record(user, 'profile')?.fields?.[f.id]]).filter(([, v]) => typeof v === 'string' && v)
  .map(([label, v]) => `${label}: ${v}`).join(' · ')

const assignees = new Map() // Ticketnummer → Bearbeiter, aus allem, was Jira zuletzt geliefert hat

/** Mitglied, dem dieses Ticket in Jira zugewiesen ist; '' wenn es mir, niemandem oder jemandem ausserhalb gehört. */
export function ownerOf (issue) {
  const assignee = issue?.assigneeKey || ''
  if (issue?.key && 'assigneeKey' in issue) assignees.set(issue.key, assignee)
  if (!assignee || !team.connected || assignee === team.jira) return ''
  return team.users.find((u) => u.id !== team.me && record(u.id, 'profile')?.jira === assignee)?.id || ''
}

export const ownerOfKey = (key) => ownerOf({ assigneeKey: assignees.get(key) })

/** Nur Tickets, deren Stand ich selbst führe. */
export const notOthers = (issues) => issues.filter((issue) => !ownerOf(issue))

/** Die anderen Mitglieder, nach Namen. */
export const teammates = () => team.users.filter((u) => u.id !== team.me)
  .map((u) => ({ id: u.id, name: personName(u.id) })).sort((a, b) => a.name.localeCompare(b.name))

/** Hat die Person selbst etwas festgehalten? Eine leere Checkliste legt der HUB von allein an. */
const noted = (e) => !!e && (!!e.status || !!e.notes?.length || Object.values(e.checklist || {}).some((s) => s?.done && s.by !== 'auto'))

/** Ticketnummern einer Person: ihre Queue und alles, wozu sie etwas festgehalten hat. */
export function personKeys (user) {
  const keys = new Set([record(user, 'queue')?.keys || []].flat().map(String))
  for (const [name, value] of team.people.get(user) || []) if (name.startsWith('t:') && noted(shared(value))) keys.add(name.slice(2))
  return [...keys].filter((key) => /^[A-Z][A-Z0-9_]*-\d+$/.test(key))
}

const entry = (user, key) => shared(record(user, `t:${key}`)) || {}

/** Kapsel mit dem Status der Person, ohne Menü. */
export function personStatus (user, key) {
  const id = entry(user, key).status
  const title = t('Status von {name} – ändern kann ihn nur {name}', { name: personName(user) })
  if (!id) return Object.assign(el('span', 'tt-muted', '–'), { title })
  const def = list(record(user, 'defs')?.statuses).find((s) => s.id === id)
  const chip = el('span', 'own-status is-readonly', String(def?.label || '?'))
  chip.style.setProperty('--st-color', validColor(def?.color))
  chip.title = title
  return chip
}

/** Platz in der Statusliste der Person, zum Sortieren. */
export function personStatusRank (user, key) {
  const id = entry(user, key).status
  const rank = list(record(user, 'defs')?.statuses).findIndex((s) => s.id === id)
  return rank < 0 ? Infinity : rank
}

/** Pipeline mit den Schritten, die für dieses Ticket gelten (wie forSite in state.js). */
function progress (user, key) {
  const e = entry(user, key)
  if (!e.checklist) return null
  const pipeline = list(record(user, 'defs')?.pipelines).find((p) => p.id === (e.pipeline || 'notebook'))
  if (!pipeline) return null
  const remote = pipeline.remoteSites ? e.onboardingRemote : false
  const steps = list(pipeline.steps)
    .filter((s) => !s.where || remote === undefined || (s.where === 'remote') === remote)
    .map((s) => ({ ...e.checklist[s.id], label: String(s.label || '') }))
  return { name: String(pipeline.name || t('Checkliste')), steps, done: steps.filter((s) => s.done).length }
}

/** Kurzfassung für die Liste: Fortschritt oder neueste Notiz. */
export function personNote (user, key) {
  const p = progress(user, key)
  if (!p) return entry(user, key).notes?.at(-1)?.text || ''
  const next = p.steps.find((s) => !s.done)
  return `☑ ${p.done}/${p.steps.length} · ${next ? t('als Nächstes: {step}', { step: next.label }) : t('alles erledigt')}`
}

/** Alles Notierte als Text, für den Filter. */
export const personText = (user, key) => [personNote(user, key), personStatus(user, key).textContent, ...(entry(user, key).notes || []).map((n) => n.text)].join(' ')

function when (iso) {
  const d = new Date(iso || '')
  if (Number.isNaN(d.getTime())) return ''
  const node = el('span', 'tt-muted', relativeTime(d))
  node.title = `${fmtShortDate(d)} ${fmtTime(d)}`
  return node
}

/** Abschnitt im Ticket: Notizen oder Checkliste der Person, nur zum Ansehen. */
export function personSection (user, key) {
  const name = personName(user)
  const section = el('section', 'tt-section tt-notes')
  const head = el('div', 'tt-notes-head')
  const p = progress(user, key)
  if (p) {
    section.classList.add('tt-checklist')
    head.append(el('h3', null, `${p.name} (${p.done}/${p.steps.length})`), el('span', 'tt-notes-info', t('Fortschritt von {name} – nur zum Ansehen', { name })))
    const rows = el('div', 'tt-check-list')
    for (const step of p.steps) {
      const row = el('div', `tt-check is-readonly${step.done ? ' done' : ''}`)
      const box = el('input')
      box.type = 'checkbox'
      box.checked = !!step.done
      box.disabled = true
      box.setAttribute('aria-label', step.label)
      row.append(box, el('span', 'tt-check-label', step.label), step.done ? when(step.at) : '')
      rows.appendChild(row)
    }
    section.append(head, rows)
    return section
  }
  const notes = [...(entry(user, key).notes || [])].reverse()
  head.append(el('h3', null, notes.length ? t('Notizen ({n})', { n: notes.length }) : t('Notizen')), el('span', 'tt-notes-info', t('Von {name} – nur zum Ansehen', { name })))
  const rows = el('div', 'tt-note-list')
  for (const note of notes) {
    const ai = note.by === 'ai'
    const row = el('div', `tt-note-item${ai ? ' ai' : ''}`)
    const top = el('div', 'tt-note-head')
    top.append(el('span', ai ? 'tt-ai-mark' : 'tt-note-by', ai ? t('✦ KI') : name), when(note.at))
    row.append(top, el('div', 'tt-note-text', note.text))
    rows.appendChild(row)
  }
  if (!notes.length) rows.appendChild(el('p', 'tt-muted', t('{name} hat hier nichts notiert.', { name })))
  section.append(head, rows)
  return section
}
