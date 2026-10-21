// Ticketsuche (Ctrl+F): Leiste über der Liste, filtert beim Tippen.

import { state, entryOf, statusDef } from './state.js'
import { $, icon, ICONS } from './util.js'
import { renderTickets, openTicket } from './tickets.js'

const normSearch = (text) => (text || '').toLocaleLowerCase('de-CH')
export const searchTerms = () => normSearch($('ticket-search-input')?.value).split(/\s+/).filter(Boolean)

/**
 * Jedes Suchwort muss irgendwo vorkommen: Nummer (auch nur die Zahl), Titel,
 * Melder, Bearbeiter, Kommentar, eigener Status oder Jira-Status.
 */
export function matchesSearch (issue) {
  const entry = entryOf(issue.key)
  const own = entry.status ? statusDef(entry.status) : null
  const text = normSearch([
    issue.key, issue.summary, issue.reporter, issue.assignee, issue.status, issue.type,
    entry.note, own?.label
  ].filter(Boolean).join('\n'))
  return searchTerms().every((term) => text.includes(term))
}

export function updateSearchHits (hits, total) {
  const box = $('ticket-search-hits')
  if (box) box.textContent = searchTerms().length ? `${hits} / ${total}` : ''
}

export const isSearchOpen = () => !$('ticket-search').hidden

export function openSearch () {
  const bar = $('ticket-search')
  const input = $('ticket-search-input')
  bar.hidden = false
  $('search-tickets-btn').classList.add('active')
  input.focus()
  input.select()
}

export function closeSearch () {
  const input = $('ticket-search-input')
  const had = !!input.value
  input.value = ''
  $('ticket-search').hidden = true
  $('search-tickets-btn').classList.remove('active')
  input.blur()
  if (had && state.issues.length) renderTickets(state.issues)
}

export function initTicketSearch () {
  const input = $('ticket-search-input')
  const close = $('ticket-search-close')
  close.appendChild(icon(ICONS.x))
  close.addEventListener('click', closeSearch)
  $('search-tickets-btn').addEventListener('click', (e) => {
    e.stopPropagation()
    if (isSearchOpen()) closeSearch()
    else openSearch()
  })
  $('search-tickets-btn').addEventListener('dblclick', (e) => e.stopPropagation())

  input.addEventListener('input', () => { if (state.issues.length) renderTickets(state.issues) })
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      closeSearch()
    } else if (e.key === 'Enter') {
      // Enter öffnet den obersten Treffer.
      e.preventDefault()
      const first = document.querySelector('#tickets .card')
      const issue = first && state.issues.find((i) => i.key === first.dataset.key)
      if (issue) openTicket(issue)
    }
  })
}
