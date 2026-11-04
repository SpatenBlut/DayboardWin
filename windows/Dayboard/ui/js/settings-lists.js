// Einstellungen: Liste der Ticket-Stati bearbeiten.
// Bearbeitet wird ein Entwurf; gespeichert wird er erst mit „Speichern“ (settings.js).

import { state } from './state.js'
import { $, el, ICONS } from './util.js'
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
