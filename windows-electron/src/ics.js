'use strict'

/**
 * Minimaler ICS-Parser – bewusst ohne Dependencies.
 *
 * Kann: VEVENT, gefaltete Zeilen, DTSTART/DTEND (UTC, lokal, DATE),
 * einfache RRULEs (DAILY/WEEKLY/MONTHLY/YEARLY mit INTERVAL/COUNT/UNTIL/BYDAY),
 * EXDATE und RECURRENCE-ID-Ausnahmen.
 *
 * Kann nicht: echte Zeitzonen-Datenbank. TZID-Zeiten werden als lokale Zeit
 * gelesen. Für Feeds aus Outlook/Exchange (die in UTC liefern) ist das korrekt;
 * bei einem Feed mit fremder TZID kann die Uhrzeit abweichen.
 */

const DAYS = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 }
const MAX_OCCURRENCES = 400 // Schutz gegen endlose RRULEs

function unfold (text) {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n[ \t]/g, '')
}

function unescapeText (value) {
  return value
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .trim()
}

function parseLine (line) {
  const colon = line.indexOf(':')
  if (colon === -1) return null

  const rawName = line.slice(0, colon)
  const value = line.slice(colon + 1)
  const parts = rawName.split(';')
  const params = {}

  for (const p of parts.slice(1)) {
    const eq = p.indexOf('=')
    if (eq > -1) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, '')
  }
  return { name: parts[0].toUpperCase(), params, value }
}

/** ICS-Datum → JS-Date. Gibt zusätzlich zurück, ob es ein reiner Tag ist. */
function parseDate (value, params = {}) {
  const v = (value || '').trim()

  const dateOnly = /^(\d{4})(\d{2})(\d{2})$/.exec(v)
  if (dateOnly) {
    const [, y, m, d] = dateOnly
    return { date: new Date(+y, +m - 1, +d, 0, 0, 0), allDay: true }
  }

  const dt = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/.exec(v)
  if (!dt) return null

  const [, y, mo, d, h, mi, s, z] = dt
  const isAllDay = params.VALUE === 'DATE'

  const date = z
    ? new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +s))
    : new Date(+y, +mo - 1, +d, +h, +mi, +s)

  return { date, allDay: isAllDay }
}

function parseRRule (value) {
  const rule = {}
  for (const part of value.split(';')) {
    const [k, v] = part.split('=')
    if (k) rule[k.toUpperCase()] = v
  }
  return {
    freq: (rule.FREQ || '').toUpperCase(),
    interval: Math.max(1, parseInt(rule.INTERVAL, 10) || 1),
    count: rule.COUNT ? parseInt(rule.COUNT, 10) : null,
    until: rule.UNTIL ? parseDate(rule.UNTIL)?.date || null : null,
    byDay: rule.BYDAY
      ? rule.BYDAY.split(',').map((d) => d.replace(/^[-+]?\d+/, '')).filter((d) => d in DAYS)
      : []
  }
}

const dayKey = (d) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`

/** Erzeugt alle Starttermine einer Serie, die in [from, to] fallen. */
function expandRecurrence (start, rule, from, to) {
  const out = []
  const limit = rule.until && rule.until < to ? rule.until : to
  const cursor = new Date(start)
  let emitted = 0

  for (let i = 0; i < MAX_OCCURRENCES; i++) {
    if (cursor > limit) break
    if (rule.count && emitted >= rule.count) break

    if (rule.freq === 'WEEKLY' && rule.byDay.length) {
      // Innerhalb der Woche des Cursors alle gewünschten Wochentage ausgeben.
      const weekStart = new Date(cursor)
      weekStart.setDate(weekStart.getDate() - weekStart.getDay())

      for (const d of rule.byDay) {
        const occ = new Date(weekStart)
        occ.setDate(weekStart.getDate() + DAYS[d])
        occ.setHours(start.getHours(), start.getMinutes(), start.getSeconds(), 0)

        if (occ < start || occ > limit) continue
        if (rule.count && emitted >= rule.count) break
        emitted++
        if (occ >= from) out.push(new Date(occ))
      }
      cursor.setDate(cursor.getDate() + 7 * rule.interval)
      continue
    }

    emitted++
    if (cursor >= from) out.push(new Date(cursor))

    switch (rule.freq) {
      case 'DAILY': cursor.setDate(cursor.getDate() + rule.interval); break
      case 'WEEKLY': cursor.setDate(cursor.getDate() + 7 * rule.interval); break
      case 'MONTHLY': cursor.setMonth(cursor.getMonth() + rule.interval); break
      case 'YEARLY': cursor.setFullYear(cursor.getFullYear() + rule.interval); break
      default: return out // unbekannte FREQ: nur der Ersttermin
    }
  }
  return out
}

function parseIcs (text, from, to) {
  const lines = unfold(text).split('\n')
  const raw = []
  let current = null

  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') { current = { exdates: [] }; continue }
    if (line === 'END:VEVENT') { if (current) raw.push(current); current = null; continue }
    if (!current) continue

    const parsed = parseLine(line)
    if (!parsed) continue
    const { name, params, value } = parsed

    switch (name) {
      case 'UID': current.uid = value.trim(); break
      case 'SUMMARY': current.summary = unescapeText(value); break
      case 'LOCATION': current.location = unescapeText(value); break
      case 'ORGANIZER': current.organizer = unescapeText(value).replace(/^mailto:/i, ''); break
      case 'STATUS': current.status = value.trim().toUpperCase(); break
      case 'DTSTART': current.start = parseDate(value, params); break
      case 'DTEND': current.end = parseDate(value, params); break
      case 'RRULE': current.rrule = parseRRule(value); break
      case 'RECURRENCE-ID': current.recurrenceId = parseDate(value, params); break
      case 'EXDATE':
        for (const v of value.split(',')) {
          const d = parseDate(v, params)
          if (d) current.exdates.push(d.date)
        }
        break
    }
  }

  // Einzelne geänderte Serientermine überschreiben die generierte Instanz.
  const overrides = new Map()
  for (const ev of raw) {
    if (ev.recurrenceId && ev.uid) {
      overrides.set(`${ev.uid}|${dayKey(ev.recurrenceId.date)}`, ev)
    }
  }

  const events = []

  for (const ev of raw) {
    if (!ev.start || ev.status === 'CANCELLED') continue
    if (ev.recurrenceId) continue // wird unten über die Serie eingesetzt

    const duration = ev.end ? ev.end.date - ev.start.date : (ev.start.allDay ? 864e5 : 36e5)
    const starts = ev.rrule
      ? expandRecurrence(ev.start.date, ev.rrule, from, to)
      : (ev.start.date >= from && ev.start.date <= to ? [ev.start.date] : [])

    for (const start of starts) {
      if (ev.exdates.some((ex) => dayKey(ex) === dayKey(start) && ex.getHours() === start.getHours())) continue

      const override = ev.uid ? overrides.get(`${ev.uid}|${dayKey(start)}`) : null
      if (override) {
        if (override.status === 'CANCELLED') continue
        const oStart = override.start.date
        if (oStart < from || oStart > to) continue
        events.push({
          uid: ev.uid,
          summary: override.summary || ev.summary || '(ohne Titel)',
          location: override.location || ev.location || '',
          organizer: override.organizer || ev.organizer || '',
          allDay: override.start.allDay,
          start: oStart.toISOString(),
          end: (override.end ? override.end.date : new Date(+oStart + duration)).toISOString()
        })
        continue
      }

      events.push({
        uid: ev.uid,
        summary: ev.summary || '(ohne Titel)',
        location: ev.location || '',
        organizer: ev.organizer || '',
        allDay: !!ev.start.allDay,
        start: start.toISOString(),
        end: new Date(+start + duration).toISOString()
      })
    }
  }

  events.sort((a, b) => new Date(a.start) - new Date(b.start))
  return events
}

module.exports = { parseIcs }
