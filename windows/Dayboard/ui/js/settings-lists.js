// Einstellungen: Liste der Ticket-Stati bearbeiten.
// Bearbeitet wird ein Entwurf; gespeichert wird er erst mit „Speichern“ (settings.js).

import { state } from './state.js'
import { $, el, ICONS } from './util.js'
import { editRow, colorInput, textInput, smallButton, fixedLabel } from './settings-parts.js'
import { t, tn } from './i18n.js'

// Stati mit Rolle setzt der HUB auch selbst (siehe applyAutoStatus).
const ROLE_HINTS = {
  support: t('Wird automatisch gesetzt, wenn jemand anderes im Ticket schreibt'),
  customer: t('Wird automatisch gesetzt, wenn du nach „Waiting for support“ selbst antwortest'),
  done: t('Erledigt – wartet nur noch aufs Schliessen in Jira')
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
      row.appendChild(fixedLabel(t('Kein Status'), t('Standard – Tickets ohne eigenen Status')))
      box.appendChild(row)
      return
    }
    row.appendChild(textInput(s.label, t('Kurzname'), 'short', (v) => { s.label = v }))
    row.appendChild(textInput(s.menu, t('Beschreibung im Menü'), 'grow', (v) => { s.menu = v }))
    if (ROLE_HINTS[s.role]) {
      const badge = el('span', 'role-badge', 'auto')
      badge.title = ROLE_HINTS[s.role]
      row.appendChild(badge)
    }

    row.appendChild(smallButton(ICONS.x, t('Status entfernen'), () => {
      // Tickets mit diesem Status behalten ihren Eintrag; die Karte zeigt „?“.
      const used = Object.values(state.ticketStatus).filter((v) => v.status === s.id).length
      if (used && !confirm(tn(used,
        '{n} Ticket hat den Status „{status}“.\nEs behält seinen Kommentar und zeigt „?“, bis du einen anderen Status wählst.\n\nTrotzdem entfernen?',
        '{n} Tickets haben den Status „{status}“.\nSie behalten ihren Kommentar und zeigen „?“, bis du einen anderen Status wählst.\n\nTrotzdem entfernen?',
        { status: s.label || s.menu }))) return
      draft.splice(i, 1)
      rerender()
    }, { danger: true }))
    box.appendChild(row)
  })
  box.dataset.rendered = '1'
}
