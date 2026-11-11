// Verlauf wie im Browser: Die hintere Maustaste geht einen Schritt zurück, die
// vordere wieder vor (auch Alt+← / Alt+→). Ein Schritt ist ein Ort im HUB:
// die Ansicht (HUB oder ein Werkzeug), im HUB der Reiter, in „Tickets“ das
// offene Ticket. hub.js und tickets-tool.js melden jeden Wechsel mit moved().

const MAX = 50
const back = []
const forward = []
let current = null
let restoring = false
let restorer = null
let ticketOf = () => ''
let ticketRestorer = null

const same = (a, b) => !!a && !!b && a.view === b.view && (a.tab || '') === (b.tab || '') && (a.ticket || '') === (b.ticket || '')

/** tickets-tool.js: welches Ticket offen ist, und wie man eines wieder öffnet ('' = schliessen). */
export function setTicketHooks (get, restore) {
  ticketOf = get
  ticketRestorer = restore
}

/**
 * Teile des Orts haben sich geändert (z. B. { view }, { tab } oder { ticket }).
 * replace: ersetzt den aktuellen Schritt, statt einen neuen anzulegen (Pfeiltasten in der Liste).
 */
export function moved (changes, { replace = false } = {}) {
  const next = { ...(current || { view: 'hub', tab: 'tools', ticket: '' }), ...changes }
  if (next.view !== 'tickets') next.ticket = ''
  else if (changes.view && changes.ticket === undefined) next.ticket = ticketOf() || ''
  if (replace && current) {
    current = next
    return
  }
  if (!current) {
    current = next
    return
  }
  if (same(next, current)) return
  if (!restoring) {
    back.push(current)
    if (back.length > MAX) back.shift()
    forward.length = 0
  }
  current = next
}

/** hub.js: stellt einen Ort wieder her (Ansicht, Reiter, Ticket). Liefert false, wenn das nicht ging. */
export const setRestorer = (fn) => { restorer = fn }

async function go (from, to) {
  const place = from.pop()
  if (!place || !restorer) return
  const leaving = current
  restoring = true
  let ok = false
  try {
    ok = await restorer(place)
    if (ok !== false && place.view === 'tickets') ticketRestorer?.(place.ticket || '')
  } finally {
    restoring = false
  }
  if (ok === false) {
    from.push(place) // z. B. ungespeicherte Einstellungen, abgebrochen
    return
  }
  to.push(leaving)
  current = place
}

export const goBack = () => go(back, forward)
export const goForward = () => go(forward, back)

export function initNav () {
  // Maustasten 4 (zurück) und 5 (vor). Auch mousedown abfangen, sonst navigiert WebView2 selbst.
  const stop = (e) => {
    if (e.button === 3 || e.button === 4) e.preventDefault()
  }
  document.addEventListener('mousedown', stop)
  document.addEventListener('mouseup', (e) => {
    if (e.button !== 3 && e.button !== 4) return
    e.preventDefault()
    if (e.button === 3) goBack()
    else goForward()
  })
  document.addEventListener('keydown', (e) => {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
    if (e.key === 'ArrowLeft') { e.preventDefault(); goBack() }
    if (e.key === 'ArrowRight') { e.preventDefault(); goForward() }
  })
}
