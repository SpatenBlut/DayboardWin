// Einstellungen: Listen der Ticket-Stati und Notizen bearbeiten.
// Bearbeitet wird ein Entwurf; gespeichert wird er erst mit „Speichern“ (settings.js).

import { api } from './api.js'
import { state, saveTicketStatus } from './state.js'
import { $, el, ICONS, validColor } from './util.js'
import { editRow, colorInput, textInput, smallButton, fixedLabel } from './settings-parts.js'

// Stati mit Rolle setzt der HUB auch selbst (siehe applyAutoStatus).
const ROLE_HINTS = {
  support: 'Wird automatisch gesetzt, wenn jemand anderes im Ticket schreibt',
  customer: 'Wird automatisch gesetzt, wenn du nach „Waiting for support“ selbst antwortest',
  done: 'Erledigt – Gruppe ist anfangs zugeklappt, Karten sind abgedunkelt'
}

export function renderStatusEditor (draft) {
  const box = $('status-editor')
  const rerender = () => renderStatusEditor(draft)
  box.replaceChildren()

  draft.forEach((s, i) => {
    const row = editRow(draft, i, box, rerender)
    row.appendChild(colorInput(s.color, (v) => { s.color = v }))
    if (s.default) {
      row.classList.add('fixed')
      row.appendChild(fixedLabel('Kein Status', 'Standard – Tickets ohne eigenen Status'))
      box.appendChild(row)
      return
    }
    row.appendChild(textInput(s.label, 'Kürzel', 'short', (v) => { s.label = v }))
    row.appendChild(textInput(s.menu, 'Beschreibung im Menü', 'grow', (v) => { s.menu = v }))
    if (ROLE_HINTS[s.role]) {
      const badge = el('span', 'role-badge', 'auto')
      badge.title = ROLE_HINTS[s.role]
      row.appendChild(badge)
    }

    row.appendChild(smallButton(ICONS.x, 'Status entfernen', () => {
      // Tickets mit diesem Status behalten ihren Eintrag; die Karte zeigt „?“.
      const used = Object.values(state.ticketStatus).filter((v) => v.status === s.id).length
      if (used && !confirm(`${used} Ticket(s) haben den Status „${s.label || s.menu}“.\n` +
        'Sie behalten ihren Kommentar und zeigen „?“, bis du einen anderen Status wählst.\n\nTrotzdem entfernen?')) return
      draft.splice(i, 1)
      rerender()
    }, { danger: true }))
    box.appendChild(row)
  })
  box.dataset.rendered = '1'
}

export function renderTemplateEditor (draft) {
  const box = $('template-editor')
  const rerender = () => renderTemplateEditor(draft)
  box.replaceChildren()

  draft.forEach((t, i) => {
    const row = editRow(draft, i, box, rerender)
    row.appendChild(colorInput(t.color, (v) => { t.color = v }))
    if (t.custom) {
      row.classList.add('fixed')
      row.appendChild(fixedLabel('Custom', 'Standard – frei getippter Text im Kommentarfeld'))
      box.appendChild(row)
      return
    }
    row.appendChild(textInput(t.text, 'Notiztext', 'grow', (v) => { t.text = v }))
    row.appendChild(smallButton(ICONS.x, 'Notiz entfernen', () => {
      draft.splice(i, 1)
      rerender()
    }, { danger: true }))
    box.appendChild(row)
  })
  box.dataset.rendered = '1'
}

/**
 * Tickets speichern den Text einer Vorlage, nicht ihre ID. Wird eine Vorlage
 * umbenannt („Mac“ → „Mac 16"“) oder umgefärbt, übernehmen alle Tickets, deren
 * Kommentar noch dem alten Text entspricht, den neuen Text und die neue Farbe.
 * Entfernte Vorlagen lassen die Kommentare stehen.
 */
export async function carryTemplateChanges (draft) {
  const norm = (text) => (text || '').trim().toLocaleLowerCase('de-CH')
  const changes = new Map()
  for (const t of draft) {
    const text = (t.text || '').trim()
    if (t.custom || !t._from || !norm(t._from.text) || !text) continue
    const color = validColor(t.color)
    if (t._from.text.trim() === text && validColor(t._from.color) === color) continue
    changes.set(norm(t._from.text), { text, color })
  }
  if (!changes.size) return

  let touched = 0
  for (const entry of Object.values(state.ticketStatus)) {
    for (const note of entry.notes || []) {
      const change = changes.get(norm(note.text))
      if (!change) continue
      Object.assign(note, change)
      touched++
    }
  }
  if (touched) {
    api.log(`vorlagen geändert: ${touched} Notiz(en) nachgezogen`)
    await saveTicketStatus()
  }
}
