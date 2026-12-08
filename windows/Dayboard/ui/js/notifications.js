// Glocke: neue Tickets und neue Kommentare anderer Personen.

import { api, on } from './api.js'
import { $, el, relativeTime } from './util.js'
import { t } from './i18n.js'
import { openPopover, closePopover, isPopoverOpen } from './popover.js'
import { showTicketInTool } from './tickets-tool.js'

let notifications = []

function renderBadge () {
  const unread = notifications.filter((n) => !n.read).length
  const badge = $('bell-badge')
  badge.hidden = !unread
  badge.textContent = unread > 99 ? '99+' : String(unread)
}

function renderList (list) {
  list.replaceChildren()
  if (!notifications.length) {
    list.appendChild(el('div', 'bell-empty', t('Keine Benachrichtigungen')))
    return
  }
  for (const n of notifications) {
    const item = el('button', `bell-item${n.read ? '' : ' unread'}`)
    item.type = 'button'
    const top = el('div', 'b-top')
    top.append(
      el('span', 'b-key', n.key),
      el('span', null, n.type === 'comment' ? t('Kommentar von {author}', { author: n.author || '?' }) : t('Neues Ticket')),
      el('span', 'b-time', relativeTime(new Date(n.at))))
    item.append(top, el('div', 'b-text', n.text || n.summary || ''))
    item.addEventListener('click', async () => {
      notifications = await api.markNotificationsRead(n.id)
      renderBadge()
      renderList(list)
      closePopover()
      showTicketInTool(n.key)
    })
    list.appendChild(item)
  }
}

function openBell (anchor) {
  const wrap = el('div')
  wrap.style.display = 'contents'
  const head = el('div', 'bell-head')
  head.appendChild(el('span', null, t('Benachrichtigungen')))
  const actions = el('span')
  actions.style.display = 'flex'
  actions.style.gap = '12px'
  const readAll = el('button', 'link-btn', t('Alle gelesen'))
  const clear = el('button', 'link-btn', t('Alle löschen'))
  actions.append(readAll, clear)
  head.appendChild(actions)
  const list = el('div', 'bell-list')
  wrap.append(head, list)

  readAll.addEventListener('click', async () => {
    notifications = await api.markNotificationsRead('')
    renderBadge()
    renderList(list)
  })
  clear.addEventListener('click', async () => {
    notifications = await api.clearNotifications()
    renderBadge()
    renderList(list)
  })

  renderList(list)
  openPopover(wrap, { anchor, align: 'right', className: 'bell-pop' })
}

export async function loadNotifications () {
  try {
    notifications = await api.getNotifications()
  } catch {
    notifications = []
  }
  renderBadge()
}

export function initNotifications () {
  $('bell').addEventListener('click', (e) => {
    if (!isPopoverOpen('bell-pop')) openBell(e.currentTarget)
  })
  // Klick auf die Meldung unten links am Bildschirm (Host): als gelesen merken, Ticket zeigen.
  on('notification.open', async ({ id, key }) => {
    try {
      notifications = await api.markNotificationsRead(id)
      renderBadge()
    } catch { /* die Glocke bleibt dann einfach stehen */ }
    closePopover()
    showTicketInTool(key)
  })
  loadNotifications()
}
