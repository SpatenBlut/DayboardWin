// Meetings: alle Tage des eingestellten Zeitraums mit Überschrift – auch
// leere, damit die Woche auf einen Blick lesbar bleibt.

import { state, dataChanged } from './state.js'
import { $, el, fmtTime, dayLabel, startOfDay, stagger } from './util.js'
import { renderState } from './panels.js'

export function renderMeetings (events, range, { animate = false } = {}) {
  state.events = events
  dataChanged()
  if (range) state.range = range
  const box = $('meetings')
  $('count-meetings').textContent = events.length || ''

  if (state.config.calendar.source === 'ics' && !state.config.calendar.icsUrl) {
    renderState(box, 'empty', 'Kalender noch nicht verbunden – ICS-URL in den Einstellungen hinterlegen.')
    return
  }

  const days = []
  if (state.range) {
    const cursor = startOfDay(new Date(state.range.from))
    const end = new Date(state.range.to)
    while (cursor <= end && days.length < 14) {
      days.push(new Date(cursor))
      cursor.setDate(cursor.getDate() + 1)
    }
  }

  if (!days.length) {
    renderState(box, 'empty', 'Keine Termine.')
    return
  }

  const now = new Date()
  const today = startOfDay(now).getTime()
  const nodes = []
  let index = 0

  for (const day of days) {
    const key = day.getTime()
    nodes.push(el('div', `day-label${key < today ? ' past' : ''}${key === today ? ' today' : ''}`, dayLabel(day)))

    const todays = events.filter((ev) => startOfDay(new Date(ev.start)).getTime() === key)
    if (!todays.length) {
      nodes.push(el('div', 'day-empty', 'keine Termine'))
      continue
    }

    for (const ev of todays) {
      const start = new Date(ev.start)
      const end = new Date(ev.end)
      const running = now >= start && now < end
      const row = el('div', `meeting${running ? ' now' : ''}${end < now ? ' past' : ''}`)
      if (animate) stagger(row, index++)

      row.appendChild(el('div', 'meeting-time', ev.allDay ? 'ganztägig' : fmtTime(start)))
      const main = el('div', 'meeting-main')
      main.appendChild(el('div', 'meeting-title', ev.summary))
      const sub = [ev.allDay ? null : `${fmtTime(start)}–${fmtTime(end)}`, ev.location || null].filter(Boolean).join('  ·  ')
      if (sub) main.appendChild(el('div', 'meeting-sub', sub))
      row.appendChild(main)
      if (running) row.appendChild(el('span', 'now-badge', 'jetzt'))
      nodes.push(row)
    }
  }

  box.replaceChildren(...nodes)
}
