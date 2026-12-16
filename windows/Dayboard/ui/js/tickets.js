// Teile rund um Tickets, die mehrere Werkzeuge brauchen: öffnen, Prio-Farbe, Status-Kapsel.

import { api } from './api.js'
import { entryOf, statusDef } from './state.js'
import { el, icon, ICONS, fmtShortDate, fmtTime, validColor } from './util.js'
import { openStatusMenu } from './ticket-status-menu.js'
import { ownerOf, personStatus } from './team-view.js'
import { t } from './i18n.js'

/* --------------------------------------------------------------- öffnen */

// Ein Doppelklick darf ein Ticket nicht zweimal öffnen.
let lastOpen = { key: null, at: 0 }

export function openTicket (issue) {
  const now = Date.now()
  if (lastOpen.key === issue.key && now - lastOpen.at < 800) return
  lastOpen = { key: issue.key, at: now }
  api.openTicket(issue.url, issue.key)
}

export function prioClass (priority) {
  if (/^(highest|blocker|critical|high)$/i.test(priority)) return 'p-high'
  if (/^(medium|normal)$/i.test(priority)) return 'p-mid'
  if (/^(low|lowest|minor|trivial)$/i.test(priority)) return 'p-low'
  return ''
}

/**
 * Eigener Status als Kapsel; Klick öffnet das Status-Menü. onChange: nach dem Schliessen des Menüs.
 * Gehört das Ticket einem anderen Teammitglied, steht dort dessen Status, ohne Menü.
 */
export function statusChip (issue, onChange) {
  const owner = ownerOf(issue)
  if (owner) return personStatus(owner, issue.key)
  const own = entryOf(issue.key).status
  const def = own ? statusDef(own) : null
  const chip = el('button', 'own-status')
  chip.type = 'button'

  if (def) {
    chip.style.setProperty('--st-color', validColor(def.color))
    if (def.id === 'todo') chip.appendChild(icon(ICONS.bang))
    else if (def.role === 'support') chip.appendChild(icon(ICONS.bubble))
    else if (def.role === 'customer' || def.id === 'waiting') chip.appendChild(icon(ICONS.hourglass))
    else if (def.role === 'done') chip.appendChild(icon(ICONS.check))
    chip.appendChild(el('span', null, def.label))
    chip.title = def.menu || def.label
    const auto = entryOf(issue.key).auto
    if (auto) {
      const when = auto.at ? new Date(auto.at) : null
      const at = when && !Number.isNaN(when.getTime()) ? ` (${fmtShortDate(when)} ${fmtTime(when)})` : ''
      chip.title += auto.ai
        ? '\n' + t('Von der KI gesetzt{at}', { at }) + (auto.reason ? `: ${auto.reason}` : '')
        : '\n' + t('Automatisch gesetzt: {who}{at}', { who: auto.by ? t('{name} hat geschrieben', { name: auto.by }) : t('du hast geantwortet'), at })
      chip.classList.add('auto')
    }
  } else if (own) {
    chip.classList.add('unknown')
    chip.textContent = '?'
    chip.title = t('Status wurde in den Einstellungen entfernt – neu wählen')
  } else {
    chip.classList.add('add')
    chip.appendChild(icon(entryOf(issue.key).note ? ICONS.bubble : ICONS.plus))
    chip.title = t('Eigenen Status oder Kommentar setzen')
  }

  chip.addEventListener('click', (e) => {
    e.stopPropagation() // sonst öffnet sich zusätzlich das Ticket
    openStatusMenu(chip, issue.key, onChange)
  })
  chip.addEventListener('contextmenu', (e) => e.stopPropagation())
  return chip
}
