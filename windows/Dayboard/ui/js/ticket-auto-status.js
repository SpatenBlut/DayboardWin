// Automatischer Ticket-Status aus den Jira-Kommentaren.

import { api } from './api.js'
import { state, entryOf, statusByRole, saveTicketStatus } from './state.js'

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
