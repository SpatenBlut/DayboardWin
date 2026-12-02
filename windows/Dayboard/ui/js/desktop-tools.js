// Werkzeuge als Desktop-Fenster (desktop.js): KI-Chat, Ticket-KI und Tickets.
//
// Das <main> des Werkzeugs aus index.html wird in den Fensterkörper umgehängt –
// es bleibt dasselbe Element, darum bleiben Chats, Eingaben, laufende Antworten
// und alle Listener erhalten. Ein Kommentar im DOM merkt sich den Originalplatz.
// Öffnet jemand das Werkzeug als Vollansicht (HUB-Kachel, Ticket → Ticket-KI …),
// wandert es dorthin zurück und kommt wieder ins Fenster, sobald der HUB zu
// sehen ist. Jedes Werkzeug gibt es nur einmal (singleton).
//
// Die Werkzeuge melden mit dem Ereignis „desktop-tool-reveal“, dass ihr Fenster
// nach vorne soll (z. B. Ticket aus der kleinen Queue im Tickets-Fenster öffnen).
// Schmale Fenster: desktop-tools.css blendet per Container-Query Chatliste,
// Seitenleiste und Spalten aus; die Chatliste gibt es dann als Schublade.

import { api } from './api.js'
import { $, el, icon } from './util.js'
import { onView, currentView, showView } from './hub.js'
import { openPopover, menuItem, menuHead } from './popover.js'
import { activateChatEmbedded } from './ai-chat.js'
import { activateTicketAiEmbedded, showTicketAiFull } from './ticket-ai.js'
import { activateTicketsEmbedded, ticketSortColumns, ticketSort, setTicketSort } from './tickets-tool.js'

const REVEAL = 'desktop-tool-reveal'

const svg = (paths) => `<svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`

/* ---------------------------------------------------------------- icons */

const CHAT_ICON = svg('<path d="M3.5 3h9A1.5 1.5 0 0 1 14 4.5v5a1.5 1.5 0 0 1-1.5 1.5H8l-3 2.4V11H3.5A1.5 1.5 0 0 1 2 9.5v-5A1.5 1.5 0 0 1 3.5 3z"/>')
const TICKET_AI_ICON = svg('<path d="M7 2l1.3 3.6L12 7 8.3 8.3 7 12 5.7 8.3 2 7l3.7-1.4z"/><path d="M12.2 10.4l.6 1.5 1.5.6-1.5.6-.6 1.5-.6-1.5-1.5-.6 1.5-.6z"/>')
const TICKETS_TOOL_ICON = svg('<rect x="2" y="2.5" width="12" height="11" rx="1.8"/><path d="M2 6h12M2 9.6h12M5.8 6v7.5"/>')

const EXPAND_ICON = svg('<path d="M9.5 2.5h4v4M13.5 2.5L9.2 6.8M6.5 13.5h-4v-4M2.5 13.5l4.3-4.3"/>')
const CHATS_ICON = svg('<path d="M2.5 4h11M2.5 8h11M2.5 12h7"/>')
const SORT_ICON = svg('<path d="M4.5 2.5v11M2.3 11.3l2.2 2.2 2.2-2.2M9.5 4h4.2M9.5 7.6h3.2M9.5 11.2h2"/>')

/* ----------------------------------------------------------- werkzeuge */

/**
 * main: id des <main> in index.html, view: Ansicht in hub.js (VIEWS), input: Textfeld,
 * das in der Vollansicht den Fokus bekommt, drawer: Chatliste als Schublade, sort: Sortier-Knopf.
 */
const TOOLS = {
  chat: { main: 'ai-chat', view: 'chat', icon: CHAT_ICON, input: 'ac-input', drawer: true, activate: () => activateChatEmbedded() },
  // full: eigener Weg in die Vollansicht – ohne ihn beginnt die Ticket-KI dort einen neuen Chat ohne das angehängte Ticket.
  'ticket-ai': { main: 'ticket-ai', view: 'ticket-ai', icon: TICKET_AI_ICON, input: 'ta-input', drawer: true, activate: () => activateTicketAiEmbedded(), full: () => showTicketAiFull() },
  'tickets-tool': { main: 'tickets-tool', view: 'tickets', icon: TICKETS_TOOL_ICON, input: null, sort: true, activate: () => activateTicketsEmbedded() }
}

/** Je Werkzeug: Platzhalter am Originalplatz, Fenster mit dem Werkzeug (owner), alle offenen Fenster. */
const slots = {}
const slotOf = (kind) => (slots[kind] ??= { marker: null, owner: null, all: new Set() })
const mainOf = (kind) => $(TOOLS[kind].main)

let hooked = false

/** Werkzeug laden lassen (Chats, Modelle, Tickets) – Fehler dürfen das Fenster nicht verhindern. */
function activate (kind) {
  try {
    TOOLS[kind].activate()
  } catch (err) {
    api.log(`desktop-werkzeug ${kind} laden FEHLER: ${err.message}`)
  }
}

/** Werkzeug in das Fenster dieser Instanz holen. */
function embed (inst) {
  const slot = slotOf(inst.kind)
  const main = mainOf(inst.kind)
  if (!main) {
    showNotice(inst, 'missing')
    return
  }
  // Platzhalter nur einmal setzen – beim ersten Mal steht das Werkzeug noch an seinem Platz.
  if (!slot.marker) {
    slot.marker = document.createComment(` Platz von #${TOOLS[inst.kind].main} (desktop-tools.js) `)
    main.before(slot.marker)
  }
  slot.owner = inst
  if (main.parentNode !== inst.host) inst.host.prepend(main)
  main.classList.add('in-desktop')
  addExtras(inst.kind, main)
  inst.notice.hidden = true
}

/** Werkzeug an seinen Platz in index.html zurücklegen. */
function release (kind) {
  const slot = slotOf(kind)
  const main = mainOf(kind)
  if (!main || !slot.marker) return
  removeExtras(main)
  main.classList.remove('in-desktop', 'dt-list-open')
  if (slot.marker.nextSibling !== main) slot.marker.after(main)
}

/** Richtigen Zustand herstellen: im Fenster, als Vollansicht offen oder in einem anderen Fenster. */
function sync (inst) {
  if (!inst.alive) return
  const slot = slotOf(inst.kind)
  if (!slot.owner?.alive) slot.owner = inst
  if (slot.owner !== inst) {
    showNotice(inst, 'elsewhere')
    return
  }
  if (currentView() === TOOLS[inst.kind].view) {
    release(inst.kind)
    showNotice(inst, 'full')
    return
  }
  embed(inst)
}

/** Ein weiteres Fenster desselben Werkzeugs übernimmt es. */
function claim (inst) {
  const slot = slotOf(inst.kind)
  const prev = slot.owner
  slot.owner = inst
  if (prev && prev !== inst && prev.alive) showNotice(prev, 'elsewhere')
  sync(inst)
  inst.ctx.focus?.()
}

/* -------------------------------------------------------------- hinweis */

const NOTICES = {
  full: ['Als Vollansicht geöffnet', 'Das Werkzeug ist gerade gross offen. Zurück auf dem Desktop erscheint es wieder hier.', 'Hierher zurückholen'],
  elsewhere: ['Schon in einem anderen Fenster offen', 'Jedes Werkzeug gibt es nur einmal – es bleibt derselbe Chat und dieselbe Liste.', 'In dieses Fenster holen'],
  missing: ['Nicht verfügbar', 'Das Werkzeug konnte nicht geladen werden. Details stehen in debug.log.', null]
}

function showNotice (inst, why) {
  const [title, text, action] = NOTICES[why]
  const nodes = [icon(TOOLS[inst.kind].icon), el('strong', null, title), el('span', null, text)]
  if (action) {
    const btn = el('button', 'btn btn-ghost', action)
    btn.type = 'button'
    btn.addEventListener('click', () => {
      if (why === 'full') showView('hub') // onView holt es dann ins Fenster
      else claim(inst)
    })
    nodes.push(btn)
  }
  inst.notice.replaceChildren(...nodes)
  inst.notice.hidden = false
}

/* -------------------------------------------- knöpfe in den werkzeugen */

function toolButton (className, svgIcon, label, onClick) {
  const btn = el('button', `dt-extra dt-tool-btn ${className}`)
  btn.type = 'button'
  btn.title = label
  btn.setAttribute('aria-label', label)
  btn.appendChild(icon(svgIcon))
  btn.addEventListener('click', onClick)
  return btn
}

/** Zusätzliche Knöpfe, solange das Werkzeug im Fenster steckt: Vollansicht, Chatliste, Sortieren. */
function addExtras (kind, main) {
  if (main.querySelector('.dt-extra')) return
  const tool = TOOLS[kind]
  const full = toolButton('dt-full', EXPAND_ICON, 'Als Vollansicht öffnen', () => (tool.full ? tool.full() : showView(tool.view)))
  if (tool.drawer) {
    const chats = toolButton('dt-chats-btn', CHATS_ICON, 'Gespeicherte Chats', () => {
      const open = main.classList.toggle('dt-list-open')
      chats.setAttribute('aria-expanded', String(open))
    })
    chats.setAttribute('aria-expanded', 'false')
    main.querySelector('.ac-bar')?.prepend(chats)
    main.querySelector('.ac-bar-end')?.append(full)
  } else if (tool.sort) {
    const sort = el('button', 'dt-extra dt-sort')
    sort.type = 'button'
    sort.setAttribute('aria-haspopup', 'menu')
    sort.append(icon(SORT_ICON), el('span', 'dt-sort-label'))
    sort.addEventListener('click', () => openSortMenu(sort, main))
    main.querySelector('.tt-bar')?.append(sort, full)
    paintSort(main)
  }
}

function removeExtras (main) {
  for (const node of main.querySelectorAll('.dt-extra')) node.remove()
}

/* ------------------------------------------------------------ sortieren */

/** Beschriftung des Sortier-Knopfs: Spalte und Richtung. */
function paintSort (main) {
  const btn = main?.querySelector('.dt-sort')
  if (!btn) return
  const sort = ticketSort()
  const col = ticketSortColumns().find((c) => c.id === sort.col)
  const label = col?.label || 'Sortieren'
  btn.querySelector('.dt-sort-label').textContent = `${label} ${sort.dir < 0 ? '↓' : '↑'}`
  btn.title = `Sortiert nach ${label}, ${sort.dir < 0 ? 'absteigend' : 'aufsteigend'} – klicken zum Ändern`
}

/** Sortier-Menü: auch nach Spalten, die das schmale Fenster gerade ausblendet. */
function openSortMenu (anchor, main) {
  const current = ticketSort()
  const apply = (col, dir) => {
    setTicketSort(col, dir)
    paintSort(main)
  }
  const menu = el('div', 'dt-sort-menu')
  menu.appendChild(menuHead('Sortieren nach'))
  for (const col of ticketSortColumns()) {
    const on = col.id === current.col
    // Nochmals dieselbe Spalte: Richtung umkehren – wie ein Klick auf den Spaltenkopf.
    menu.appendChild(menuItem(col.label, () => apply(col.id, on ? -current.dir : col.dir), {
      mark: on ? '✓' : '',
      hint: on ? (current.dir < 0 ? 'absteigend' : 'aufsteigend') : ''
    }))
  }
  menu.appendChild(el('div', 'menu-sep'))
  menu.appendChild(menuItem('Aufsteigend', () => apply(current.col, 1), { mark: current.dir > 0 ? '✓' : '' }))
  menu.appendChild(menuItem('Absteigend', () => apply(current.col, -1), { mark: current.dir < 0 ? '✓' : '' }))
  openPopover(menu, { anchor, align: 'right', className: 'dt-sort-pop' })
}

/* -------------------------------------------------------------- fenster */

/** Klick im Fenster: Schublade mit der Chatliste schliessen, Sortier-Knopf nachführen. */
function onHostClick (e, kind) {
  const main = mainOf(kind)
  if (!main?.classList.contains('in-desktop')) return
  // Spaltenkopf geklickt: die Beschriftung des Sortier-Knopfs folgt.
  if (TOOLS[kind].sort) paintSort(main)
  if (!main.classList.contains('dt-list-open')) return
  // composedPath: die Liste zeichnet sich beim Klick neu, das Ziel hängt dann schon nicht mehr im DOM.
  const path = e.composedPath()
  const has = (cls) => path.some((node) => node.classList?.contains(cls))
  if (has('dt-chats-btn') || has('ac-chat-remove')) return
  if (!has('ac-list') || has('ac-chat') || has('ac-new')) {
    main.classList.remove('dt-list-open')
    main.querySelector('.dt-chats-btn')?.setAttribute('aria-expanded', 'false')
  }
}

/** Einmal: beim Wechsel der Ansicht die Werkzeuge an den richtigen Ort hängen. */
function hookViews () {
  if (hooked) return
  hooked = true
  onView((view) => {
    for (const [kind, tool] of Object.entries(TOOLS)) {
      const inst = slots[kind]?.owner
      if (!inst?.alive) continue
      sync(inst)
      // Beim Umhängen geht der Fokus verloren – in der Vollansicht gehört er ins Textfeld.
      if (view === tool.view && tool.input) $(tool.input)?.focus()
    }
  })
}

function createTool (kind) {
  return (body, ctx) => {
    hookViews()
    const slot = slotOf(kind)
    body.classList.add('dt-body')
    const host = el('div', 'dt-host')
    host.dataset.tool = kind
    const notice = el('div', 'dt-notice')
    notice.hidden = true
    host.appendChild(notice)
    body.appendChild(host)

    const inst = { kind, host, notice, ctx: ctx || {}, alive: true }
    slot.all.add(inst)
    if (!slot.owner?.alive) slot.owner = inst
    host.addEventListener(REVEAL, () => inst.ctx.focus?.())
    host.addEventListener('click', (e) => onHostClick(e, kind))
    sync(inst)
    activate(kind)

    return {
      show () {
        sync(inst)
        if (slot.owner === inst) {
          activate(kind)
          if (TOOLS[kind].sort) paintSort(mainOf(kind))
        }
      },
      destroy () {
        inst.alive = false
        slot.all.delete(inst)
        if (slot.owner !== inst) return
        release(kind)
        // Noch ein Fenster desselben Werkzeugs offen: das übernimmt.
        slot.owner = [...slot.all].find((i) => i.alive) || null
        if (slot.owner) sync(slot.owner)
      }
    }
  }
}

/* ------------------------------------------------------------ register */

export const TOOL_WIDGETS = {
  chat: {
    title: 'KI-Chat',
    hint: 'lokal oder Cloud',
    icon: CHAT_ICON,
    singleton: true,
    create: createTool('chat')
  },
  'ticket-ai': {
    title: 'Ticket-KI',
    hint: 'Tickets und Doku',
    icon: TICKET_AI_ICON,
    singleton: true,
    create: createTool('ticket-ai')
  },
  'tickets-tool': {
    title: 'Tickets (gross)',
    hint: 'ganze Liste, sortierbar',
    icon: TICKETS_TOOL_ICON,
    singleton: true,
    create: createTool('tickets-tool')
  }
}
