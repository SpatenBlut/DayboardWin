// Status-Menü einer Karte: eigener Status, Kommentar und Notizen.

import { state, entryOf, setEntry, ownStatuses, statusDef, noteTemplates, noteTemplateFor, normNote } from './state.js'
import { api } from './api.js'
import { el, icon, ICONS, validColor } from './util.js'
import { openPopover, closePopover, isPopoverOpen } from './popover.js'
import { renderTickets } from './tickets.js'

// Noch nicht geschriebener Kommentar – wird beim Schliessen sofort gesichert.
let noteSaveTimer = null
let pendingNoteSave = null

export function flushPendingNote () {
  clearTimeout(noteSaveTimer)
  if (!pendingNoteSave) return
  const save = pendingNoteSave
  pendingNoteSave = null
  save()
}

export const isStatusMenuOpen = () => isPopoverOpen('status-pop')

/**
 * Was die KI zu einem Ticket mitbekommt: dein Kommentar, welcher Status bei dir
 * meist zu einer Notiz gehört (ab 2 Tickets, mind. 60 %), und deine Wahl bei
 * den anderen offenen Tickets – das Ticket selbst nie, sonst würde sie nur abschreiben.
 */
export function aiStatusHints (key) {
  const byNote = new Map()
  for (const [k, e] of Object.entries(state.ticketStatus)) {
    if (k === key || !e?.status || !e.note) continue
    const n = normNote(e.note)
    if (!byNote.has(n)) byNote.set(n, { note: e.note.trim(), counts: new Map() })
    const counts = byNote.get(n).counts
    counts.set(e.status, (counts.get(e.status) || 0) + 1)
  }
  const habits = []
  for (const { note, counts } of byNote.values()) {
    const total = [...counts.values()].reduce((a, b) => a + b, 0)
    const [status, count] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]
    if (count >= 2 && count / total >= 0.6) habits.push({ note, status })
  }
  const examples = (state.issues || [])
    .filter((i) => i.key !== key && entryOf(i.key).status)
    .map((i) => ({ summary: i.summary, status: entryOf(i.key).status, note: entryOf(i.key).note || '' }))
  return { note: entryOf(key).note || '', habits, examples }
}

/** onClose: zusätzlich nach dem Schliessen (z. B. das Werkzeug „Tickets“ neu zeichnen). */
export function openStatusMenu (anchor, key, onClose) {
  const menu = el('div', 'status-menu')
  const entry = entryOf(key)
  const syncers = []
  let savedTimer = null

  // Das Menü bleibt offen: Auswahl setzen, Markierungen nachziehen, kurz „Gespeichert“ zeigen.
  // Die Karten zeichnen sich erst beim Schliessen neu (onClose).
  const saved = el('span', 'sm-saved')
  saved.append(icon(ICONS.check), document.createTextNode('Gespeichert'))
  const flashSaved = () => {
    saved.classList.remove('show')
    void saved.offsetWidth // Animation neu starten
    saved.classList.add('show')
    clearTimeout(savedTimer)
    savedTimer = setTimeout(() => saved.classList.remove('show'), 1600)
  }
  const sync = () => syncers.forEach((fn) => fn())
  const choose = (status) => () => {
    // Von Hand gewählt: der Hinweis „automatisch gesetzt“ fällt weg.
    setEntry(key, { status, auto: null })
    sync()
    flashSaved()
  }

  const head = el('div', 'sm-head')
  head.append(el('span', 'sm-title', key), saved)
  const closeBtn = el('button', 'icon-btn sm-close')
  closeBtn.type = 'button'
  closeBtn.title = 'Schliessen (Esc)'
  closeBtn.setAttribute('aria-label', 'Schliessen')
  closeBtn.appendChild(icon(ICONS.x))
  closeBtn.addEventListener('click', () => closePopover())
  head.appendChild(closeBtn)
  menu.appendChild(head)

  // Stati als Kacheln: Farbe, Kürzel, Beschreibung; der aktive ist markiert.
  menu.appendChild(el('div', 'sm-label first', 'Status'))
  const grid = el('div', 'sm-statuses')
  for (const s of ownStatuses()) {
    // Der Standard „Kein Status“ steht an der Stelle, die er in den Einstellungen hat.
    const isNone = !!s.default
    const tile = el('button', 'sm-status')
    tile.type = 'button'
    tile.style.setProperty('--st-color', validColor(s.color))
    const text = el('span', 'sm-status-text')
    text.appendChild(el('span', 'sm-status-label', s.label || s.menu))
    if (!isNone && s.menu && s.menu !== s.label) text.appendChild(el('span', 'sm-status-menu', s.menu))
    const dot = el('span', 'swatch')
    dot.style.setProperty('--st-color', validColor(s.color))
    const tick = icon(ICONS.check)
    tick.classList.add('tick')
    tile.append(dot, text, tick)
    tile.title = isNone ? 'Eigenen Status entfernen' : s.menu || s.label
    tile.addEventListener('click', choose(isNone ? null : s.id))
    syncers.push(() => {
      const cur = entryOf(key).status
      tile.classList.toggle('on', isNone ? !cur : cur === s.id)
    })
    grid.appendChild(tile)
  }
  menu.appendChild(grid)

  // KI wählt den Status aus Ticket und Verlauf. Eine Notiz aus der Liste setzt sie
  // nur, wenn das Kommentarfeld leer ist – eigener Text bleibt immer stehen.
  const aiRow = el('div', 'sm-ai')
  const aiBtn = el('button', 'btn btn-ghost sm-ai-btn')
  aiBtn.type = 'button'
  aiBtn.title = 'Die lokale KI liest das Ticket und setzt den passenden Status'
  aiBtn.append(el('span', 'tt-ai-mark', '✦'), document.createTextNode(' KI entscheiden lassen'))
  const aiInfo = el('span', 'sm-ai-info')
  aiRow.append(aiBtn, aiInfo)
  aiBtn.addEventListener('click', async () => {
    aiBtn.disabled = true
    aiInfo.classList.remove('problem')
    const ai = await api.aiState().catch(() => null)
    aiInfo.textContent = ai?.loaded ? 'KI liest das Ticket …' : 'KI wird geladen und liest das Ticket …'
    try {
      flushPendingNote()
      const res = await api.aiStatus(key, aiStatusHints(key))
      if (!res.ok) throw new Error(res.error)
      const isNone = !!statusDef(res.status)?.default
      const changes = { status: isNone ? null : res.status, auto: isNone ? null : { ai: true, reason: res.reason || '', at: new Date().toISOString() } }
      // Den neuesten Kommentar hat die KI schon gelesen – die Automatik soll ihn nicht nochmals umstellen.
      const seen = (state.issues || []).find((i) => i.key === key)?.lastComment?.id
      if (seen) changes.autoSeen = seen
      if (res.note && !note.value.trim()) {
        const color = noteTemplateFor(res.note)?.color
        Object.assign(changes, { note: res.note, noteColor: color ? validColor(color) : null })
        note.value = res.note
      }
      setEntry(key, changes)
      sync()
      flashSaved()
      aiInfo.textContent = res.reason || 'Status gesetzt.'
    } catch (err) {
      aiInfo.textContent = err.message
      aiInfo.classList.add('problem')
      api.log(`ki status ${key} FEHLER: ${err.message}`)
    } finally {
      aiBtn.disabled = false
    }
  })
  menu.appendChild(aiRow)

  menu.appendChild(el('div', 'sm-label', 'Kommentar'))
  const note = el('textarea', 'status-note')
  note.rows = 2
  note.placeholder = 'Kommentar …'
  note.value = entry.note || ''
  note.setAttribute('aria-label', `Kommentar zu ${key}`)

  // Beim Tippen gebündelt sichern, beim Schliessen sofort. Die Farbe folgt dem
  // Text: passt er zu keiner Notiz mehr, gilt die Farbe von „Custom“.
  note.addEventListener('input', () => {
    clearTimeout(noteSaveTimer)
    pendingNoteSave = () => {
      const text = note.value.trim()
      const color = text ? noteTemplateFor(text)?.color : null
      setEntry(key, text ? { note: text, noteColor: color ? validColor(color) : null } : { note: '', noteColor: null })
      flashSaved()
    }
    noteSaveTimer = setTimeout(flushPendingNote, 300)
    sync()
  })
  note.addEventListener('blur', flushPendingNote)
  // Enter speichert und schliesst, Shift+Enter macht einen Zeilenumbruch.
  note.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      closePopover()
    }
  })
  menu.appendChild(note)

  // Notizen: Klick ersetzt den Kommentar, übernimmt die Farbe. „Custom“ ist der
  // Standard (frei getippter Text). Als Liste mit vollem Text; bei vielen scrollt nur die Liste.
  const entries = noteTemplates().filter((t) => t && (t.custom || t.text))
  if (entries.length) {
    menu.appendChild(el('div', 'sm-label', 'Notizen'))
    const list = el('div', 'templates')
    for (const t of entries) {
      const item = el('button', 'template')
      item.type = 'button'
      item.title = t.custom ? 'Eigenen Text im Kommentarfeld schreiben' : t.text
      item.style.setProperty('--st-color', validColor(t.color))
      const dot = el('span', 'swatch')
      dot.style.setProperty('--st-color', validColor(t.color))
      const tick = icon(ICONS.check)
      tick.classList.add('tick')
      item.append(dot, el('span', 'template-text', t.custom ? t.text || 'Custom' : t.text), tick)
      syncers.push(() => {
        const current = note.value.trim()
        const isCustomNote = !!current && !entries.some((x) => !x.custom && x.text.trim() === current)
        item.classList.toggle('on', t.custom ? isCustomNote : current === t.text.trim())
      })
      item.addEventListener('click', () => {
        if (t.custom) {
          // Eigener Text: Farbe des Standards übernehmen und ins Feld schreiben.
          if (note.value.trim()) setEntry(key, { noteColor: validColor(t.color) })
          note.focus()
          note.select()
          return
        }
        clearTimeout(noteSaveTimer)
        pendingNoteSave = null
        setEntry(key, { note: t.text, noteColor: validColor(t.color) })
        note.value = t.text
        sync()
        flashSaved()
      })
      list.appendChild(item)
    }
    menu.appendChild(list)
  }

  const foot = el('div', 'sm-foot')
  const done = el('button', 'btn btn-primary sm-done', 'Fertig')
  done.type = 'button'
  done.addEventListener('click', () => closePopover())
  foot.append(el('span', 'sm-keys', 'Enter schliesst · Shift+Enter neue Zeile'), done)
  menu.appendChild(foot)
  sync()

  openPopover(menu, {
    anchor,
    className: 'status-pop',
    dragHandle: '.sm-head',
    onClose: () => {
      clearTimeout(savedTimer)
      flushPendingNote() // erst sichern, dann wegräumen
      renderTickets(state.issues) // Status/Kommentar sofort auf der Karte zeigen
      onClose?.()
    }
  })
  setTimeout(() => note.focus(), 30)
}
