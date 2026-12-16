// Ein Ticket im Detail – dieselbe Ansicht im Werkzeug „Tickets“ (rechts neben der
// Liste) und in der Ticket-KI (rechts neben dem Chat). Aufbau wie in Jira: links
// Checkliste bzw. Notizen, Beschreibung, Angaben im Antrag, Anhänge und Aktivität,
// rechts die Details (Status, Melder, Bearbeiter, Freigabe, Daten). Unten das
// Kommentarfeld. Gesendet wird nur, was hier jemand von Hand abschickt.

import { api } from './api.js'
import { state, saveConfig, markPipelines, hasChecklist } from './state.js'
import { el, icon, ICONS, fmtShortDate, fmtTime, relativeTime, growToDouble } from './util.js'
import { statusChip, prioClass, openTicket } from './tickets.js'
import { notesSection } from './ticket-notes.js'
import { checklistSection, applyDetected } from './ticket-checklist.js'
import { personSection, personStatus, ownerOf } from './team-view.js'
import { t, tn, locale } from './i18n.js'

export const APPROVAL_TEXT = { approved: t('Genehmigt'), declined: t('Abgelehnt'), pending: t('Ausstehend') }

export function fmtDateTime (iso) {
  const d = new Date(iso || '')
  return Number.isNaN(d.getTime()) ? '' : `${d.toLocaleDateString(locale(), { day: '2-digit', month: '2-digit', year: 'numeric' })} ${fmtTime(d)}`
}

function fmtSize (bytes) {
  if (bytes >= 1_048_576) return `${(bytes / 1_048_576).toFixed(1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

function metaRow (label, value) {
  const wrap = el('div', 'tt-meta-row')
  wrap.append(el('span', 'tt-meta-label', label), value instanceof Node ? value : el('span', null, value || '–'))
  return wrap
}

// Vom Host (JiraText.Clean) markiert: Erwähnungen als \u0001Name\u0002,
// eingebettete Bilder als \u0003Dateiname\u0004.
const MARKS = /\u0001([^\u0002]*)\u0002|\u0003([^\u0004]*)\u0004/g

/** Text mit Erwähnungen und Bildern als Knoten – nur textContent, kein HTML. */
function richText (text, className = 'tt-text', attachments = []) {
  const node = el('div', className)
  const source = text || ''
  let last = 0
  for (const m of source.matchAll(MARKS)) {
    if (m.index > last) node.appendChild(document.createTextNode(source.slice(last, m.index)))
    if (m[1] !== undefined) {
      node.appendChild(el('span', 'tt-mention', `@${m[1]}`))
    } else {
      // Bild aus den Anhängen dieses Tickets; ohne passenden Anhang nur der Name.
      const file = attachments?.find((a) => a.name === m[2] && isImage(a))
      node.appendChild(file ? imageThumb(file, 'tt-inline-img') : el('span', 'tt-muted', t('[Bild: {name}]', { name: m[2] })))
    }
    last = m.index + m[0].length
  }
  if (last < source.length) node.appendChild(document.createTextNode(source.slice(last)))
  return node
}

/* -------------------------------------------------------------- bilder */

const isImage = (a) => /^image\/(png|jpe?g|gif|webp|bmp)$/i.test(a.mime || '') ||
  (!a.mime && /\.(png|jpe?g|gif|webp|bmp)$/i.test(a.name || ''))

const imageCache = new Map() // URL → Promise<data:-URL>

/** Bild über den Host laden (mit Token, als data:-URL) – jedes nur einmal. */
function loadImage (url) {
  if (!imageCache.has(url)) {
    const p = api.ticketImage(url).then((res) => {
      if (!res.ok) throw new Error(res.error)
      return res.dataUrl
    })
    p.catch(() => imageCache.delete(url)) // beim nächsten Mal erneut versuchen
    imageCache.set(url, p)
  }
  return imageCache.get(url)
}

/** Vorschaubild; ein Klick zeigt es gross. */
function imageThumb (a, className = 'tt-thumb') {
  const btn = el('button', className)
  btn.type = 'button'
  btn.title = t('{name} – gross anzeigen', { name: a.name })
  const img = el('img')
  img.alt = a.name
  img.decoding = 'async'
  btn.appendChild(img)
  if (className === 'tt-thumb') btn.appendChild(el('span', 'tt-thumb-name', a.name))
  // Im Text das ganze Bild, im Raster das kleinere Vorschaubild von Jira.
  loadImage(className === 'tt-thumb' && a.thumbnail ? a.thumbnail : a.url)
    .then((src) => { img.src = src })
    .catch(() => { btn.classList.add('broken'); img.replaceWith(el('span', 'tt-muted', t('Bild nicht ladbar'))) })
  btn.addEventListener('click', () => openLightbox(a))
  return btn
}

function openLightbox (a) {
  const overlay = el('div', 'tt-lightbox')
  overlay.setAttribute('role', 'dialog')
  overlay.setAttribute('aria-label', a.name)
  const img = el('img')
  img.alt = a.name
  const bar = el('div', 'tt-lightbox-bar')
  const open = el('button', 'btn btn-ghost', t('Im Browser öffnen'))
  open.type = 'button'
  open.addEventListener('click', (e) => { e.stopPropagation(); api.openInBrowser(a.url) })
  bar.append(el('span', null, a.name), open)
  overlay.append(img, bar)
  const close = () => {
    document.removeEventListener('keydown', onKey, true)
    overlay.remove()
  }
  const onKey = (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); close() }
  }
  overlay.addEventListener('click', close)
  document.addEventListener('keydown', onKey, true)
  document.body.appendChild(overlay)
  loadImage(a.url).then((src) => { img.src = src }).catch(() => img.replaceWith(el('p', 'tt-muted', t('Bild nicht ladbar'))))
}
const DECISION_TEXT = { approved: t('genehmigt'), declined: t('abgelehnt'), pending: t('ausstehend') }

/**
 * Kommentare, der neueste oben, der älteste unten. Status- und
 * Bearbeiterwechsel (t.history) werden bewusst nicht gezeigt; sie bleiben in den
 * Daten für die Ticket-KI.
 */
function timeline (ticket) {
  const comments = [...ticket.comments].sort((a, b) => Date.parse(b.created) - Date.parse(a.created))
  const box = el('div', 'tt-timeline')
  if (!comments.length) box.appendChild(el('p', 'tt-muted', t('Noch keine Kommentare.')))
  for (const c of comments) {
    const node = el('div', `tt-comment${c.mine ? ' mine' : ''}${c.public === false ? ' internal' : ''}`)
    const head = el('div', 'tt-comment-head')
    head.append(el('b', null, c.author || t('Unbekannt')), el('span', 'tt-muted', fmtDateTime(c.created)))
    if (c.public === false) head.appendChild(el('span', 'tt-badge internal', t('Intern')))
    else if (c.public === true) head.appendChild(el('span', 'tt-badge public', t('Öffentlich')))
    node.append(head, richText(c.body, 'tt-text', ticket.attachments))
    box.appendChild(node)
  }
  return box
}

/**
 * @-Erwähnungen im Kommentarfeld: „@“ zeigt sofort die Leute im Ticket (Melder zuerst),
 * mit jedem Buchstaben passende, ab zwei Buchstaben auch aus der Jira-Suche. Pfeiltasten
 * wählen, Enter/Tab/Klick übernimmt „@Anzeigename“. Beim Senden wird
 * daraus [~benutzername] – so taggt Jira die Person wirklich (Benachrichtigung).
 */
const MAX_MENTIONS = 8

function mentionPicker (text, ticket) {
  const chosen = new Map() // Anzeigename → Benutzername
  const list = el('div', 'tt-mention-list')
  list.hidden = true
  list.setAttribute('role', 'listbox')
  let users = []
  let active = 0
  let range = null // Stelle von „@suche“ im Text
  let timer = null
  let seq = 0

  const close = () => {
    clearTimeout(timer)
    seq++
    list.hidden = true
    users = []
    range = null
  }

  function pick (user) {
    if (!range || !user) return
    const insert = `@${user.display} `
    text.value = text.value.slice(0, range.start) + insert + text.value.slice(range.end)
    const caret = range.start + insert.length
    text.setSelectionRange(caret, caret)
    chosen.set(user.display, user.name)
    close()
    text.focus()
  }

  function show () {
    list.replaceChildren()
    users.forEach((user, i) => {
      const item = el('button', `tt-mention-item${i === active ? ' active' : ''}`)
      item.type = 'button'
      item.setAttribute('role', 'option')
      item.append(el('b', null, user.display), el('span', 'tt-muted', [user.role, user.email || user.name].filter(Boolean).join(' · ')))
      // mousedown statt click: das Textfeld behält den Fokus.
      item.addEventListener('mousedown', (e) => { e.preventDefault(); pick(user) })
      list.appendChild(item)
    })
    list.hidden = !users.length
  }

  text.addEventListener('input', () => {
    const before = text.value.slice(0, text.selectionStart)
    const m = /(^|\s)@([^\s@[\]]{0,30})$/.exec(before)
    if (!m) return close()
    clearTimeout(timer)
    range = { start: before.length - m[2].length - 1, end: before.length }
    const mine = ++seq
    const query = m[2].toLocaleLowerCase('de-CH')
    const inTicket = (ticket.participants || []).filter((u) => [u.display, u.name, u.email].some((v) => (v || '').toLocaleLowerCase('de-CH').includes(query)))
    users = inTicket.slice(0, MAX_MENTIONS)
    active = 0
    show()
    if (m[2].length < 2) return
    timer = setTimeout(async () => {
      try {
        const res = await api.ticketUsers(ticket.key, m[2])
        if (mine !== seq || !res.ok) return
        const others = res.users.filter((u) => !inTicket.some((known) => known.name === u.name))
        users = [...inTicket, ...others].slice(0, MAX_MENTIONS)
        active = Math.min(active, Math.max(users.length - 1, 0))
        show()
      } catch (err) {
        api.log(`erwähnung suchen FEHLER: ${err.message}`)
      }
    }, 220)
  })

  // Vor den übrigen Tasten-Handlern des Feldes registriert: solange die Liste
  // offen ist, gehören Pfeile, Enter, Tab und Esc ihr.
  text.addEventListener('keydown', (e) => {
    if (list.hidden) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + users.length) % users.length
      show()
    } else if ((e.key === 'Enter' && !e.ctrlKey && !e.metaKey) || e.key === 'Tab') {
      e.preventDefault()
      e.stopImmediatePropagation()
      pick(users[active])
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      close()
    }
  })
  text.addEventListener('blur', () => setTimeout(close, 150))

  return {
    list,
    /** @Anzeigename → [~benutzername] (längste Namen zuerst, falls einer im anderen steckt). */
    toJira: (body) => [...chosen].sort((a, b) => b[0].length - a[0].length)
      .reduce((out, [display, name]) => out.split(`@${display}`).join(`[~${name}]`), body),
    reset: () => { chosen.clear(); close() }
  }
}

/** Was die KI für einen Antwort-Entwurf braucht – ohne Anhänge und Bilder. */
function replyInput (t) {
  return {
    key: t.key,
    summary: t.summary,
    type: t.type,
    reporter: t.reporter,
    description: t.description,
    comments: t.comments.map((c) => ({ author: c.author, mine: c.mine, public: c.public, created: c.created, body: c.body }))
  }
}

/**
 * Kommentarfeld: links „Mit KI verbessern“ bzw. bei leerem Feld „Antwort generieren“
 * (Modell aus Einstellungen → KI, ersetzt nur den Text), rechts
 * zwei Sende-Knöpfe – intern (nur Team) und an den Kunden (er bekommt eine Mail).
 * Strg+Enter sendet sicherheitshalber intern. @ erwähnt jemanden (mentionPicker).
 */
// Überlebt ein Neuzeichnen des Tickets (Abruf im Hintergrund): Angefangenes bleibt stehen.
const commentDrafts = new Map() // Schlüssel → Text im Kommentarfeld

function composer (ticket, ctx) {
  const wrap = el('form', 'tt-composer')
  wrap.autocomplete = 'off'
  const text = el('textarea')
  text.placeholder = t('Kommentar schreiben …  (@ erwähnt jemanden, Strg+Enter sendet intern)')
  text.rows = 3
  text.setAttribute('aria-label', t('Kommentar'))
  const mentions = mentionPicker(text, ticket)

  // Leeres Feld: „Antwort generieren“ (mit deinen früheren Antworten als Vorbild), sonst „Mit KI verbessern“.
  const improve = el('button', 'btn btn-ghost tt-ai-btn')
  improve.type = 'button'
  const improveLabel = document.createTextNode('')
  improve.append(el('span', 'tt-ai-mark', '✦'), improveLabel)
  text.value = commentDrafts.get(ticket.key) || ''
  const fitHeight = growToDouble(text)
  const updateImprove = () => {
    if (text.value) commentDrafts.set(ticket.key, text.value)
    else commentDrafts.delete(ticket.key)
    fitHeight()
    const empty = !text.value.trim()
    improveLabel.textContent = ' ' + (empty ? t('Antwort generieren') : t('Mit KI verbessern'))
    improve.title = empty
      ? t('Entwirft eine Antwort im Stil deiner früheren Antworten auf ähnliche Tickets – mit dem Modell aus Einstellungen → KI. Im Ticket wird nichts gesendet')
      : t('Rechtschreibung und Formulierung verbessern – mit dem Modell aus Einstellungen → KI. Im Ticket wird nichts gesendet')
  }
  updateImprove()
  text.addEventListener('input', updateImprove)

  const status = el('span', 'tt-send-state')
  const internal = el('button', 'btn btn-ghost tt-send-internal', t('Intern senden'))
  internal.type = 'button'
  internal.title = t('Nur für das Team sichtbar (Strg+Enter)')
  const customer = el('button', 'btn btn-primary tt-send-public', t('An Kunde senden'))
  customer.type = 'button'
  customer.title = t('Der Kunde sieht den Kommentar und bekommt eine Mail')

  const foot = el('div', 'tt-composer-foot')
  foot.append(improve, status, internal, customer)
  wrap.append(mentions.list, text, foot)

  /** kind: 'ok' (grün), 'problem' (rot) oder 'info' (grau). */
  const showStatus = (message, kind = 'ok') => {
    status.textContent = message
    status.classList.toggle('problem', kind === 'problem')
    status.classList.toggle('info', kind === 'info')
  }

  // Die KI ersetzt nur den Text im Feld – gesendet wird erst mit einem der Sende-Knöpfe.
  improve.addEventListener('click', async () => {
    const draft = text.value.trim()
    const generate = !draft
    // Während die KI arbeitet, nichts senden – sonst ginge der alte Text raus.
    improve.disabled = text.readOnly = internal.disabled = customer.disabled = true
    const ai = await api.aiState().catch(() => null)
    const doing = generate
      ? (ai?.loaded ? t('KI schreibt einen Entwurf …') : t('KI wird geladen und schreibt einen Entwurf …'))
      : (ai?.loaded ? t('KI verbessert den Text …') : t('KI wird geladen und verbessert den Text …'))
    showStatus(doing, 'info')
    try {
      // view.detail: im Hintergrund nachgeladene Kommentare zählen mit.
      const res = generate ? await api.aiReply(replyInput(ctx.current()?.key === ticket.key ? ctx.current() : ticket)) : await api.aiImprove(draft)
      if (!res.ok) throw new Error(res.error)
      // Inzwischen anderes Ticket geöffnet? Dann gibt es dieses Feld nicht mehr.
      if (!text.isConnected) return
      const before = text.value
      text.value = res.text
      updateImprove()
      showStatus((generate
        ? (res.examples
            ? tn(res.examples, 'Entwurf (Vorbild: {n} frühere Antwort) – prüfen, gesendet wird nichts.', 'Entwurf (Vorbild: {n} frühere Antworten) – prüfen, gesendet wird nichts.')
            : t('Entwurf – prüfen, gesendet wird nichts.'))
        : t('Verbessert – noch nicht gesendet.')) + ' ', 'ok')
      const undo = el('button', 'link-btn', generate ? t('Verwerfen') : t('Rückgängig'))
      undo.type = 'button'
      undo.addEventListener('click', () => {
        text.value = before
        updateImprove()
        showStatus(generate ? t('Entwurf verworfen.') : t('Ursprünglicher Text wiederhergestellt.'), 'info')
        text.focus()
      })
      status.appendChild(undo)
      text.focus()
    } catch (err) {
      showStatus(err.message, 'problem')
      api.log(`ki ${generate ? 'antwort' : 'verbessern'} ${ticket.key} FEHLER: ${err.message}`)
    } finally {
      improve.disabled = text.readOnly = internal.disabled = customer.disabled = false
    }
  })

  async function send (isPublic) {
    const body = mentions.toJira(text.value.trim())
    if (improve.disabled || internal.disabled) return // KI arbeitet oder es wird schon gesendet
    if (!body) {
      text.focus()
      return
    }
    internal.disabled = customer.disabled = true
    showStatus(t('Wird gesendet …'), 'info')
    try {
      const res = await api.ticketComment(ticket.key, body, isPublic)
      if (!res.ok) throw new Error(res.error)
      text.value = ''
      updateImprove()
      mentions.reset()
      showStatus(isPublic ? t('An Kunde gesendet ✓') : t('Intern gespeichert ✓'))
      await ctx.reload()
    } catch (err) {
      showStatus(t('NICHT gesendet: {error}', { error: err.message }), 'problem')
      api.log(`kommentar ${ticket.key} FEHLER: ${err.message}`)
    }
    internal.disabled = customer.disabled = false
  }

  internal.addEventListener('click', () => send(false))
  customer.addEventListener('click', () => send(true))
  wrap.addEventListener('submit', (e) => { e.preventDefault(); send(false) })
  text.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(false) }
  })
  return wrap
}
/** person: Status dieser Person statt des eigenen, nur zum Ansehen. */
function detailPills (issue, onChange, person) {
  const pills = el('div', 'tt-pills')
  if (issue.status) pills.appendChild(el('span', 'tt-pill status', issue.status))
  if (issue.priority) pills.appendChild(el('span', `prio ${prioClass(issue.priority)}`, issue.priority))
  if (person) pills.appendChild(personStatus(person, issue.key))
  else if (issue.url) pills.appendChild(statusChip(issue, onChange))
  return pills
}


/** Was im Antragsformular ausgefüllt wurde (Notebook-Modell, Tastatur, Lieferung …). */
function requestFieldsSection (fields, attachments) {
  const box = el('section', 'tt-section')
  box.appendChild(el('h3', null, t('Angaben im Antrag')))
  const grid = el('div', 'tt-meta tt-fields')
  for (const f of fields) {
    const value = richText(f.value, 'tt-field-value', attachments)
    value.title = f.value.replace(/[-]/g, '')
    grid.appendChild(metaRow(f.label, value))
  }
  box.appendChild(grid)
  return box
}

function historySection (ticket) {
  const history = el('section', 'tt-section tt-history')
  history.append(el('h3', null, tn(ticket.comments.length, 'Verlauf ({n} Kommentar)', 'Verlauf ({n} Kommentare)')), timeline(ticket))
  return history
}

/* ------------------------------------------------------------ aufbau */

/** Rechte Spalte wie in Jira: alles Wichtige auf einen Blick. */
function sideSection (ticket) {
  const side = el('aside', 'td-side')
  const box = el('div', 'td-card')
  box.appendChild(el('h3', null, t('Details')))

  const reporter = el('span', 'td-person')
  reporter.appendChild(el('b', null, ticket.reporter || '–'))
  if (ticket.reporterEmail) {
    const mail = el('button', 'link-btn', ticket.reporterEmail)
    mail.type = 'button'
    mail.title = t('Adresse kopieren')
    mail.addEventListener('click', () => { api.copy(ticket.reporterEmail); mail.textContent = t('kopiert ✓') })
    reporter.appendChild(mail)
  }
  const prio = ticket.priority ? el('span', `prio ${prioClass(ticket.priority)}`, ticket.priority) : '–'

  box.append(
    metaRow(t('Melder'), reporter),
    metaRow(t('Bearbeiter'), ticket.assignee || t('Nicht zugewiesen')),
    metaRow(t('Status'), ticket.status),
    metaRow(t('Anfragetyp'), ticket.type),
    metaRow(t('Priorität'), prio))

  if (ticket.approvals?.length) {
    const approvals = el('div', 'td-approvals')
    for (const a of ticket.approvals) {
      const step = el('div', `td-approval ${a.decision}`)
      const head = el('div', 'td-approval-head')
      head.appendChild(el('span', `tt-appr ${a.decision}`, APPROVAL_TEXT[a.decision] || a.decision))
      if (a.completed) head.appendChild(el('span', 'tt-muted', fmtDateTime(a.completed)))
      const people = el('div', 'tt-approvers')
      for (const p of a.approvers) {
        const person = el('span', `tt-approver ${p.decision}`, p.name)
        person.title = DECISION_TEXT[p.decision] || p.decision
        people.appendChild(person)
      }
      step.append(head, people)
      approvals.appendChild(step)
    }
    box.appendChild(metaRow(t('Freigabe'), approvals))
  }

  box.append(
    metaRow(t('Erstellt'), fmtDateTime(ticket.created)),
    metaRow(t('Aktualisiert'), ticket.updated ? `${relativeTime(new Date(ticket.updated))} · ${fmtDateTime(ticket.updated)}` : ''))
  if (ticket.due) box.appendChild(metaRow(t('Fällig'), fmtShortDate(new Date(ticket.due))))
  if (ticket.resolution) box.appendChild(metaRow(t('Lösung'), `${ticket.resolution} · ${fmtDateTime(ticket.resolved)}`))
  if (ticket.labels?.length) box.appendChild(metaRow(t('Labels'), ticket.labels.join(', ')))
  side.appendChild(box)
  return side
}

function attachmentsSection (ticket) {
  const files = el('section', 'tt-section')
  files.appendChild(el('h3', null, t('Anhänge ({n})', { n: ticket.attachments.length })))
  const images = ticket.attachments.filter(isImage)
  if (images.length) {
    const grid = el('div', 'tt-thumbs')
    for (const a of images) grid.appendChild(imageThumb(a))
    files.appendChild(grid)
  }
  const list = el('div', 'tt-files')
  for (const a of ticket.attachments.filter((x) => !isImage(x))) {
    const file = el('button', 'tt-file')
    file.type = 'button'
    file.title = t('Im Browser öffnen')
    file.append(el('span', null, a.name), el('span', 'tt-muted', fmtSize(a.size)))
    file.addEventListener('click', () => api.openInBrowser(a.url))
    list.appendChild(file)
  }
  if (list.childElementCount) files.appendChild(list)
  return files
}

/**
 * Ein Bereich, der ein Ticket zeigt. options:
 *  onClose()        – × gedrückt
 *  onAskAi(key)     – Knopf „Ticket-KI“ (fehlt die Option, gibt es den Knopf nicht)
 *  onLoaded(ticket) – frisch geladen (z. B. Liste mitführen)
 *  onChange()       – eigener Status, Notiz oder Checkliste geändert
 *  onShow(open)     – Bereich ein- oder ausgeblendet
 *  person()         – wessen Status, Notizen und Fortschritt (team-view.js, nur zum Ansehen); leer = meine
 */
export function createTicketPane (pane, options = {}) {
  const s = { key: null, issue: null, detail: null, error: '', refreshing: false }
  const changed = () => options.onChange?.()

  async function open (key, issue = null) {
    s.key = key
    s.issue = issue
    s.detail = null
    s.error = ''
    render()
    try {
      const res = await api.ticketDetail(key)
      if (s.key !== key) return // inzwischen ein anderes gewählt
      if (res.ok) {
        s.detail = res.ticket
        options.onLoaded?.(res.ticket)
      } else s.error = res.error
    } catch (err) {
      if (s.key !== key) return
      s.error = err.message
    }
    render()
  }

  function close () {
    s.key = null
    s.issue = null
    s.detail = null
    s.error = ''
    render()
  }

  /**
   * Ticket hat sich in Jira geändert: Status, Details und Verlauf ersetzen.
   * Nicht alles neu aufbauen – Kommentar- und Notizentwürfe bleiben stehen.
   */
  async function refresh () {
    const key = s.key
    if (!key || s.refreshing) return
    s.refreshing = true
    try {
      const res = await api.ticketDetail(key)
      if (res.ok && s.key === key && s.detail?.key === key) {
        s.detail = res.ticket
        options.onLoaded?.(res.ticket)
        pane.querySelector('.tt-pills')?.replaceWith(detailPills(res.ticket, render, options.person?.()))
        pane.querySelector('.td-side')?.replaceWith(sideSection(res.ticket))
        pane.querySelector('.tt-history')?.replaceWith(historySection(res.ticket))
      }
    } catch (err) {
      api.log(`ticket ${key} nachladen FEHLER: ${err.message}`)
    }
    s.refreshing = false
  }

  function render () {
    const isOpen = !!s.key
    pane.hidden = !isOpen
    options.onShow?.(isOpen)
    if (!isOpen) {
      pane.replaceChildren()
      return
    }

    const person = options.person?.()
    const issue = s.detail || s.issue || { key: s.key, summary: '' }
    // Gehört das Ticket jemandem im Team, gilt dessen Stand; eigene Notizen dazu sind möglich.
    const owner = person || ownerOf(issue)
    const head = el('header', 'tt-detail-head')
    const top = el('div', 'tt-detail-top')
    const keyBtn = el('button', 'tt-key-link', issue.key)
    keyBtn.type = 'button'
    keyBtn.title = t('In Jira öffnen')
    keyBtn.addEventListener('click', () => issue.url && openTicket(issue))
    top.appendChild(keyBtn)
    if (issue.type) top.appendChild(el('span', 'td-type', issue.type))
    top.appendChild(el('span', 'td-spacer'))
    if (options.onAskAi) {
      const askAi = el('button', 'btn btn-ghost tt-ai-btn')
      askAi.type = 'button'
      askAi.title = t('AI Chat daneben öffnen, mit diesem Ticket')
      askAi.append(el('span', 'tt-ai-mark', '✦'), document.createTextNode(' AI Chat'))
      askAi.addEventListener('click', () => options.onAskAi(issue.key))
      top.appendChild(askAi)
    }
    const closeBtn = el('button', 'icon-btn')
    closeBtn.type = 'button'
    closeBtn.title = t('Schliessen (Esc)')
    closeBtn.setAttribute('aria-label', t('Schliessen'))
    closeBtn.appendChild(icon(ICONS.x))
    closeBtn.addEventListener('click', () => (options.onClose ? options.onClose() : close()))
    top.appendChild(closeBtn)
    head.append(top, el('h2', null, issue.summary), detailPills(issue, () => { render(); changed() }, person))

    const body = el('div', 'tt-detail-body')
    if (s.error) {
      body.appendChild(el('div', 'error', s.error))
    } else if (!s.detail) {
      body.appendChild(el('p', 'tt-muted', t('Lädt Ticket …')))
    } else {
      const ticket = s.detail
      const grid = el('div', 'td-grid')
      const main = el('div', 'td-main')

      // Eigenes zuerst: Checkliste bei einer Pipeline, sonst Notizen.
      if (!owner) markPipelines([ticket])
      if (owner) {
        main.appendChild(personSection(owner, ticket.key))
        if (!person && !hasChecklist(ticket.key)) main.appendChild(notesSection(ticket.key, changed))
      } else if (hasChecklist(ticket.key)) {
        if (applyDetected(ticket)) changed()
        main.appendChild(checklistSection(ticket, changed))
      } else {
        main.appendChild(notesSection(ticket.key, changed))
      }

      const desc = el('section', 'tt-section')
      desc.append(el('h3', null, t('Beschreibung')), richText(ticket.description || t('Keine Beschreibung.'), 'tt-text', ticket.attachments))
      main.appendChild(desc)
      if (ticket.fields?.length) main.appendChild(requestFieldsSection(ticket.fields, ticket.attachments))
      if (ticket.attachments?.length) main.appendChild(attachmentsSection(ticket))
      main.appendChild(historySection(ticket))

      grid.append(main, sideSection(ticket))
      body.appendChild(grid)
    }

    // War das Kommentarfeld aktiv, bleiben Fokus und Cursor nach dem Neuzeichnen.
    const typing = pane.querySelector('.tt-composer textarea')
    const caret = typing && document.activeElement === typing ? [typing.selectionStart, typing.selectionEnd] : null
    pane.replaceChildren(head, body)
    if (s.detail && !person) {
      const box = composer(s.detail, { current: () => s.detail, reload: () => open(s.key, s.issue) })
      pane.appendChild(box)
      if (caret) {
        const area = box.querySelector('textarea')
        area.focus()
        area.setSelectionRange(...caret)
      }
    }
  }

  return {
    open,
    close,
    refresh,
    render,
    get key () { return s.key },
    get detail () { return s.detail }
  }
}

/* ------------------------------------------------------------- teiler */

/** Breite des Ticket-Bereichs rechts als Anteil (0.3–0.7), Standard die Hälfte. Gilt in Tickets und Ticket-KI. */
export const splitRatio = () => {
  const r = Number(state.config?.ticketSplit)
  return r >= 0.3 && r <= 0.7 ? r : 0.5
}

/**
 * Teiler zwischen links (Liste bzw. Chat) und dem Ticket rechts: ziehen ändert
 * die Breite, Doppelklick setzt auf halbe-halbe zurück. Der Anteil steht in
 * --ticket-split am container und bleibt in der Config gespeichert.
 */
export function makeSplitter (handle, container) {
  const apply = (r) => container.style.setProperty('--ticket-split', `${(r * 100).toFixed(1)}%`)
  apply(splitRatio())
  handle.setAttribute('role', 'separator')
  handle.setAttribute('aria-orientation', 'vertical')
  handle.title = t('Ziehen ändert die Breite · Doppelklick: halbe-halbe')
  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return
    e.preventDefault()
    handle.setPointerCapture(e.pointerId)
    container.classList.add('splitting')
    let ratio = splitRatio()
    const move = (ev) => {
      const box = container.getBoundingClientRect()
      ratio = Math.min(0.7, Math.max(0.3, (box.right - ev.clientX) / box.width))
      apply(ratio)
    }
    const up = () => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', up)
      handle.removeEventListener('pointercancel', up)
      container.classList.remove('splitting')
      saveConfig({ ticketSplit: Math.round(ratio * 1000) / 1000 })
      document.dispatchEvent(new CustomEvent('ticket-split'))
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', up)
    handle.addEventListener('pointercancel', up)
  })
  handle.addEventListener('dblclick', () => {
    apply(0.5)
    saveConfig({ ticketSplit: 0.5 })
    document.dispatchEvent(new CustomEvent('ticket-split'))
  })
  // Der andere Bereich (Tickets ↔ Ticket-KI) zieht nach.
  document.addEventListener('ticket-split', () => apply(splitRatio()))
}
