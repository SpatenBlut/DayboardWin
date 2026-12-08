// Checkliste einer Pipeline (Einstellungen → Pipeline): statt Notizen die festen
// Schritte, die ich für diese Art Ticket abarbeite. Bei der Notebook-Pipeline
// (kind notebook, von vor den eigenen Pipelines) erkennt der HUB die ersten
// Schritte selbst aus dem Ticket (Freigabe, Kommentare); was ich von Hand setze,
// gilt immer vor dem Erkannten. Gespeichert nur lokal (ticket-status.json, checklist).

import { api } from './api.js'
import { state, entryOf, setEntry, saveTicketStatus, dataChanged, checklistSummary, isNotebookRequest, markPipelines, pipelineOf, notebookPipeline, isPipelineManual, checkStep, stepsDone } from './state.js'
import { el, fmtShortDate } from './util.js'
import { t } from './i18n.js'

export { checklistSummary, isNotebookRequest }

const checklistOf = (key) => entryOf(key).checklist || {}

/* ----------------------------------------------------------- erkennen */

const THOMAS = /von\s*allmen/i

/**
 * Was sich aus dem Ticket ablesen lässt: id → { why, at }. Nur Schritte bis
 * „angekommen“; Aufsetzen, Abholen und Rückgabe bleiben von Hand.
 */
function detect (t) {
  const found = {}
  const comments = t.comments || []
  const fromComment = (c) => ({ why: `Kommentar von ${c.author || 'unbekannt'}: ${(c.body || '').trim().slice(0, 120)}`, at: c.created })

  const last = t.approvals?.at(-1)
  if (last?.decision === 'approved') {
    const by = last.approvers.filter((a) => a.decision === 'approved').map((a) => a.name).join(', ')
    found.approved = { why: `Freigabe in Jira${by ? ` von ${by}` : ''}`, at: last.completed || null }
  }

  const ordered = comments.find((c) =>
    (THOMAS.test(c.author || '') && /bestellt|\bERP\s*\d+/i.test(c.body || '')) ||
    (/bestell/i.test(c.body || '') && /thomas/i.test(c.body || '')))
  if (ordered) found.ordered = fromComment(ordered)

  const arrived = comments.find((c) => THOMAS.test(c.author || '') && /angekommen|geliefert|ist\s+da\b/i.test(c.body || ''))
  if (arrived) found.arrived = fromComment(arrived)

  const lifecycle = comments.find((c) => c.mine && /lifecycle/i.test(c.body || '') && /erreicht|abgelaufen|vorbei|anspruch/i.test(c.body || ''))
  if (lifecycle) found.lifecycle = fromComment(lifecycle)
  // Was schon genehmigt oder bestellt ist, hat die Lifecycle-Prüfung hinter sich.
  else if (found.ordered) found.lifecycle = { why: 'folgt aus: bei Thomas bestellt', at: found.ordered.at }
  else if (found.approved) found.lifecycle = { why: 'folgt aus: genehmigt', at: found.approved.at }

  return found
}

/**
 * Erkanntes ins Ticket übernehmen. Von Hand Gesetztes (by: 'me') bleibt, wie es
 * ist – auch ein bewusst wieder entferntes Häkchen. true, wenn sich etwas änderte.
 */
export function applyDetected (t) {
  if (pipelineOf(t.key)?.kind !== 'notebook') return false
  const list = { ...checklistOf(t.key) }
  const fresh = []
  for (const [id, { why, at }] of Object.entries(detect(t))) {
    const now = list[id]
    if (now?.by === 'me' || (now?.done && now.why === why)) continue
    if (!now?.done) fresh.push(id)
    list[id] = { done: true, by: 'auto', why, at: at || now?.at || new Date().toISOString() }
  }
  const changed = fresh.length > 0 || JSON.stringify(list) !== JSON.stringify(checklistOf(t.key))
  if (changed) setEntry(t.key, { checklist: list })
  // Neu erkannte Schritte lösen ihre Automationen aus wie von Hand abgehakte.
  if (fresh.length) stepsDone(t.key, fresh)
  return changed
}

/* ------------------------------------------------- ki liest das ticket */

// Steigt, wenn die Anweisung an die KI besser wird – dann prüft sie ihre früheren Entscheide neu.
const NOTEBOOK_AI_VERSION = 2
let aiRunning = false
let aiPausedUntil = 0

/**
 * Tickets, die nicht schon am Titel als Notebook-Antrag erkennbar sind, liest der
 * AI Chat ganz (Antrag, Beschreibung, Kommentare) und sagt ja oder nein – einmal
 * je Ticket, höchstens 10 pro Abruf, nacheinander im Hintergrund. Was ich von Hand
 * per Rechtsklick setze, fragt sie nicht mehr. Klappt die KI nicht, 30 Minuten Pause.
 */
export async function checkNotebooksWithAi (issues) {
  // Nur mit der Notebook-Pipeline – neue Installationen haben sie nicht.
  if (!notebookPipeline() || aiRunning || Date.now() < aiPausedUntil) return
  const todo = (issues || []).filter((i) => {
    const e = entryOf(i.key)
    if (isPipelineManual(e) || isNotebookRequest(i)) return false // von Hand entschieden oder am Titel klar
    if (!e.notebookAi) return !e.checklist
    // Mit einer älteren Anweisung entschieden: noch einmal prüfen (z. B. Docking-Station fälschlich als Notebook).
    return e.notebookAiV !== NOTEBOOK_AI_VERSION
  })
  if (!todo.length) return
  aiRunning = true
  try {
    for (const issue of todo.slice(0, 10)) {
      try {
        const res = await api.ticketAiIsNotebook(issue.key)
        if (!res?.ok) throw new Error(res?.error || 'keine Antwort')
        // Inzwischen von Hand entschieden? Dann gilt das.
        if (isPipelineManual(entryOf(issue.key))) continue
        const entry = entryOf(issue.key)
        if (res.notebook) {
          setEntry(issue.key, { notebookAi: 'yes', notebookAiV: NOTEBOOK_AI_VERSION })
          markPipelines([issue])
        } else {
          // Nein: Eine Checkliste, die nur von der KI kam, fällt wieder weg.
          const { checklist: _gone, pipeline: _p, ...rest } = entry
          state.ticketStatus[issue.key] = { ...(entry.notebookAi === 'yes' ? rest : entry), notebookAi: 'no', notebookAiV: NOTEBOOK_AI_VERSION }
          saveTicketStatus()
        }
        dataChanged()
      } catch (err) {
        api.log(`ki notebook-antrag ${issue.key} FEHLER: ${err.message}`)
        aiPausedUntil = Date.now() + 30 * 60_000
        break
      }
    }
  } finally {
    aiRunning = false
  }
}

/* -------------------------------------------------------------- mail */

/** Bestell-Mail an Thomas als Entwurf im Mailprogramm – gesendet wird dort von Hand. */
async function orderMail (issue, button) {
  button.disabled = true
  let to = (issue.participants || []).find((u) => THOMAS.test(u.display || ''))?.email || ''
  if (!to) {
    try {
      const res = await api.ticketUsers(issue.key, 'von Allmen')
      to = res.ok ? (res.users.find((u) => THOMAS.test(u.display || ''))?.email || '') : ''
    } catch (err) {
      api.log(`thomas suchen FEHLER: ${err.message}`)
    }
  }
  const field = (re) => (issue.fields || []).find((f) => re.test(f.label))?.value?.trim() || ''
  const lines = [
    'Hoi Thomas',
    '',
    `Kannst du bitte für ${issue.reporter || 'den Benutzer'} ein neues Notebook bestellen?`,
    ''
  ]
  const facts = [
    ['Ticket', `${issue.key}${issue.url ? ` (${issue.url})` : ''}`],
    ['Benutzer', issue.reporter],
    ['Notebook', field(/notebook\s*type|modell|model/i)],
    ['Tastatur', field(/keyboard|tastatur/i)],
    ['Altes Gerät', [field(/device\s*no/i), field(/serial/i)].filter(Boolean).join(' / ')]
  ].filter(([, v]) => v)
  for (const [k, v] of facts) lines.push(`${k}: ${v}`)
  lines.push('', 'Danke und Gruss')
  try {
    await api.composeMail(to, `Notebook-Bestellung ${issue.key} – ${issue.reporter || ''}`.trim(), lines.join('\n'))
    button.textContent = to ? t('Entwurf geöffnet ✓') : t('Entwurf geöffnet – Thomas nicht gefunden, Empfänger fehlt')
  } catch (err) {
    button.textContent = t('Mailprogramm liess sich nicht öffnen')
    api.log(`bestell-mail ${issue.key} FEHLER: ${err.message}`)
  }
  button.disabled = false
}

/* ------------------------------------------------------------ anzeigen */

/** Abschnitt „Checkliste“ im Ticket. changed: nach jeder Änderung (z. B. die Liste neu zeichnen). */
export function checklistSection (issue, changed = () => {}) {
  const section = el('section', 'tt-section tt-checklist')
  const key = issue.key

  const paint = () => {
    const pipeline = pipelineOf(key)
    const steps = pipeline?.steps || []
    const notebook = pipeline?.kind === 'notebook'
    const list = checklistOf(key)
    const done = steps.filter((s) => list[s.id]?.done).length
    const head = el('div', 'tt-notes-head')
    head.append(el('h3', null, `${pipeline?.name || t('Checkliste')} (${done}/${steps.length})`),
      el('span', 'tt-notes-info', notebook ? t('Bis „angekommen“ erkennt der HUB einiges selbst – von Hand Gesetztes gilt immer') : t('Pipeline – Schritte unter Einstellungen → Pipeline')))
    const bar = el('div', 'tt-check-progress')
    const fill = el('span')
    fill.style.width = `${steps.length ? Math.round(done / steps.length * 100) : 0}%`
    bar.appendChild(fill)

    const rows = el('div', 'tt-check-list')
    const next = steps.find((s) => !list[s.id]?.done)?.id
    for (const step of steps) {
      const item = list[step.id]
      const row = el('label', `tt-check${item?.done ? ' done' : ''}${step.id === next ? ' next' : ''}`)
      const box = el('input')
      box.type = 'checkbox'
      box.checked = !!item?.done
      box.addEventListener('change', () => {
        checkStep(key, step.id, box.checked, 'me')
        paint()
        changed()
        dataChanged()
      })
      row.append(box, el('span', 'tt-check-label', step.label))
      if (item?.done && (item.by === 'auto' || item.by === 'ai')) {
        const auto = el('span', 'tt-check-auto', item.by === 'ai' ? t('✦ KI') : item.why === 'Automation' ? t('✦ Automation') : t('✦ erkannt'))
        auto.title = item.by === 'ai' ? t('Von der KI abgehakt') : item.why ? t(item.why) : t('Vom HUB erkannt')
        row.appendChild(auto)
      }
      const when = item?.done && item.at ? new Date(item.at) : null
      if (when && !Number.isNaN(when.getTime())) row.appendChild(el('span', 'tt-muted tt-check-when', fmtShortDate(when)))
      if (notebook && step.id === 'ordered' && !item?.done) {
        const mail = el('button', 'link-btn tt-check-mail', t('Bestell-Mail an Thomas'))
        mail.type = 'button'
        mail.title = t('Öffnet einen Entwurf im Mailprogramm (Modell, Tastatur, altes Gerät aus dem Antrag) – du sendest selbst')
        mail.addEventListener('click', (e) => { e.preventDefault(); orderMail(issue, mail) })
        row.appendChild(mail)
      }
      rows.appendChild(row)
    }
    section.replaceChildren(head, bar, rows)
  }
  paint()
  return section
}
