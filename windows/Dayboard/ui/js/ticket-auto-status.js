// Automatischer Ticket-Status aus den Jira-Kommentaren.

import { api } from './api.js'
import { state, entryOf, statusByRole, saveTicketStatus, saveTodos, dataChanged } from './state.js'

/**
 * Jira liefert pro Ticket den neuesten Kommentar mit (`lastComment`). Schreibt
 * jemand anderes, wechselt der eigene Status auf „Waiting for support“ (ich bin
 * dran). Antworte ich selbst, während er dort steht, geht er auf „Waiting on
 * customer“. Jeder Kommentar wirkt nur einmal (`autoSeen`) – danach gilt, was
 * ich von Hand wähle. Kommentar und Notiz bleiben immer unverändert.
 */
export function applyAutoStatus (issues) {
  const auto = state.config?.autoStatus
  if (!auto || auto.enabled === false) return
  const since = Date.parse(auto.since || '') || 0
  const support = statusByRole('support')
  const customer = statusByRole('customer')
  const changed = []

  for (const issue of issues) {
    const c = issue.lastComment
    if (!c?.id) continue
    const created = Date.parse(c.created || '')
    if (!Number.isFinite(created) || created <= since) continue
    const entry = entryOf(issue.key)
    if (entry.autoSeen === c.id) continue

    let next = null
    if (!c.mine && support && entry.status !== support.id) next = support
    else if (c.mine && customer && support && entry.status === support.id) next = customer

    if (next) {
      state.ticketStatus[issue.key] = {
        ...entry,
        status: next.id,
        autoSeen: c.id,
        auto: { from: entry.status || null, by: c.mine ? '' : c.author || '', at: c.created }
      }
      changed.push(`${issue.key}: ${entry.status || '-'} → ${next.id}`)
    } else if (state.ticketStatus[issue.key]) {
      state.ticketStatus[issue.key].autoSeen = c.id
    }
  }

  if (changed.length) {
    api.log(`auto-status: ${changed.join(', ')}`)
    saveTicketStatus()
  }
}

let clearing = false

/**
 * Status und Notizen eines Tickets gehören weg, sobald es in Jira erledigt ist. Gefragt wird
 * Jira nach allem mit lokalem Eintrag, das nicht mehr in der Queue steht. Antwortet Jira nicht,
 * bleibt alles stehen. Eine Kopie des Vortags liegt im Ordner backup.
 */
export async function clearResolved (issues) {
  if (clearing) return
  const open = new Set(issues.map((i) => i.key))
  const keys = Object.keys(state.ticketStatus).filter((key) => !open.has(key))
  const taskKeys = state.todos.filter((t) => t.ai && t.ticket && !open.has(t.ticket)).map((t) => t.ticket)
  const asked = [...new Set([...keys, ...taskKeys])]
  if (!asked.length) return
  clearing = true
  try {
    const res = await api.ticketsResolved(asked)
    if (!res.ok) throw new Error(res.error)
    if (!res.keys.length) return
    const done = new Set(res.keys)
    for (const key of done) delete state.ticketStatus[key]
    const before = state.todos.length
    state.todos = state.todos.filter((t) => !(t.ai && done.has(t.ticket)))
    api.log(`aufräumen: Status und Notizen entfernt bei ${res.keys.join(', ')}`)
    saveTicketStatus()
    if (state.todos.length !== before) saveTodos()
    dataChanged()
  } catch (err) {
    api.log(`aufräumen FEHLER: ${err.message}`)
  } finally {
    clearing = false
  }
}
