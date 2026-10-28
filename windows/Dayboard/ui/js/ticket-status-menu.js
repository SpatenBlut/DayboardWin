// Status-Menü einer Karte: eigener Status, Kommentar und Notizen.

import { state, entryOf, setEntry, ownStatuses, noteTemplates, noteTemplateFor } from './state.js'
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
