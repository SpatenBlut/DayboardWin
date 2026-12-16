// Notizen eines Tickets im Werkzeug „Tickets“: mehrere Einträge mit Datum und
// Herkunft (ich oder ✦ KI), bearbeiten, löschen, neue schreiben oder von der
// KI vorschreiben lassen. Notizen gehen nie nach Jira; mit Team-Sync sieht sie das Team.

import { api } from './api.js'
import { notesOf, addNote, updateNote, removeNote } from './state.js'
import { el, fmtShortDate, fmtTime, relativeTime, growToDouble } from './util.js'
import { team } from './team-sync.js'
import { t } from './i18n.js'

// Überleben ein Neuzeichnen des Tickets (Abruf im Hintergrund): Angefangenes bleibt stehen.
const drafts = new Map() // Schlüssel → Text der neuen Notiz
const editing = new Map() // Schlüssel → { id, text }
const writing = new Set() // Schlüssel, zu denen die KI gerade schreibt

function noteRow (key, note, paint, changed) {
  const row = el('div', `tt-note-item${note.by === 'ai' ? ' ai' : ''}`)
  const head = el('div', 'tt-note-head')
  head.appendChild(note.by === 'ai' ? el('span', 'tt-ai-mark', t('✦ KI')) : el('span', 'tt-note-by', t('Ich')))
  const when = note.at ? new Date(note.at) : null
  if (when && !Number.isNaN(when.getTime())) {
    const time = el('span', 'tt-muted', relativeTime(when))
    time.title = `${fmtShortDate(when)} ${fmtTime(when)}`
    head.appendChild(time)
  }

  const edit = editing.get(key)
  if (edit?.id === note.id) {
    const area = el('textarea', 'tt-note-input')
    area.value = edit.text
    area.rows = 3
    area.setAttribute('aria-label', t('Notiz bearbeiten'))
    area.addEventListener('input', () => { edit.text = area.value })
    const finish = () => {
      editing.delete(key)
      // Leer gespeichert heisst: weg damit.
      if (edit.text.trim()) updateNote(key, note.id, edit.text)
      else removeNote(key, note.id)
      paint()
      changed()
    }
    const abort = () => {
      editing.delete(key)
      paint()
    }
    area.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); finish() }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); abort() }
    })
    const save = el('button', 'btn btn-primary', t('Speichern'))
    save.type = 'button'
    save.addEventListener('click', finish)
    const cancel = el('button', 'btn btn-ghost', t('Abbrechen'))
    cancel.type = 'button'
    cancel.addEventListener('click', abort)
    const actions = el('div', 'tt-note-actions')
    actions.append(cancel, save)
    row.append(head, area, actions)
    growToDouble(area)
    setTimeout(() => { if (area.isConnected) area.focus() }, 0)
    return row
  }

  const tools = el('span', 'tt-note-tools')
  const change = el('button', 'link-btn', t('Bearbeiten'))
  change.type = 'button'
  change.addEventListener('click', () => {
    editing.set(key, { id: note.id, text: note.text })
    paint()
  })
  const remove = el('button', 'link-btn', t('Löschen'))
  remove.type = 'button'
  remove.addEventListener('click', () => {
    if (!remove.classList.contains('confirm')) {
      remove.classList.add('confirm')
      remove.textContent = t('Wirklich löschen?')
      return
    }
    removeNote(key, note.id)
    paint()
    changed()
  })
  remove.addEventListener('blur', () => {
    remove.classList.remove('confirm')
    remove.textContent = t('Löschen')
  })
  tools.append(change, remove)
  head.appendChild(tools)
  row.append(head, el('div', 'tt-note-text', note.text))
  return row
}

/** Abschnitt „Notizen“. changed: nach jeder Änderung (z. B. die Liste neu zeichnen). */
export function notesSection (key, changed = () => {}) {
  const section = el('section', 'tt-section tt-notes')

  const paint = () => {
    const notes = notesOf(key)
    const head = el('div', 'tt-notes-head')
    const title = el('h3', null, notes.length ? t('Notizen ({n})', { n: notes.length }) : t('Notizen'))
    const info = el('span', 'tt-notes-info')
    const write = el('button', 'btn btn-ghost tt-ai-btn')
    write.type = 'button'
    write.title = t('Die KI (Modell aus Einstellungen → KI) liest das Ticket und schreibt eine Notiz dazu – deine Notizen bleiben unberührt')
    write.disabled = writing.has(key)
    write.append(el('span', 'tt-ai-mark', '✦'), document.createTextNode(' ' + (writing.has(key) ? t('Schreibt …') : t('KI-Notiz'))))
    write.addEventListener('click', async () => {
      writing.add(key)
      paint()
      let problem = ''
      try {
        const res = await api.ticketAiNote(key)
        if (!res.ok) throw new Error(res.error)
        if (res.text) addNote(key, res.text, 'ai')
        else problem = t('Die KI hat nichts geschrieben.')
        changed()
      } catch (err) {
        problem = err.message
        api.log(`ki-notiz ${key} FEHLER: ${err.message}`)
      }
      writing.delete(key)
      if (section.isConnected) {
        paint()
        if (problem) {
          const shown = section.querySelector('.tt-notes-info')
          shown.textContent = problem
          shown.classList.add('problem')
        }
      }
    })
    head.append(title, info, write)

    const list = el('div', 'tt-note-list')
    // Neueste zuerst.
    for (const note of [...notes].reverse()) list.appendChild(noteRow(key, note, paint, changed))

    const add = el('form', 'tt-note-add')
    add.autocomplete = 'off'
    const area = el('textarea', 'tt-note-input')
    area.rows = 1
    area.placeholder = t(team.connected ? 'Neue Notiz …  (Enter speichert, dein Team sieht sie)' : 'Neue Notiz …  (Enter speichert, bleibt nur bei dir)')
    area.setAttribute('aria-label', t('Neue Notiz'))
    area.value = drafts.get(key) || ''
    const save = el('button', 'btn btn-ghost', t('Hinzufügen'))
    save.type = 'submit'
    const sync = () => {
      save.disabled = !area.value.trim()
      if (area.value) drafts.set(key, area.value)
      else drafts.delete(key)
    }
    sync()
    area.addEventListener('input', sync)
    const submit = () => {
      const text = area.value.trim()
      if (!text) return
      drafts.delete(key)
      addNote(key, text, 'me')
      paint()
      changed()
      section.querySelector('.tt-note-add textarea')?.focus()
    }
    area.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit() }
    })
    add.addEventListener('submit', (e) => { e.preventDefault(); submit() })
    add.append(area, save)

    section.replaceChildren(head, add, list)
    growToDouble(area)
  }
  paint()
  return section
}
