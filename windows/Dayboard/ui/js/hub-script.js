// Führt Code von Automationen und eigenen Endpunkten im Sandkasten aus (hub-worker.js):
// je Lauf ein neuer Worker ohne Netz und DOM, nach 15 Sekunden ist Schluss. Der Code
// erreicht den HUB nur über hub.*; jeder Aufruf läuft hier durch callHub und nur, wenn
// sein Endpunkt für den Client an ist (Einstellungen → KI-Endpunkte). Jira schreiben,
// Einstellungen ändern oder Modelle laden kann Code nicht – das geht nur über eine Karte.

import { api } from './api.js'
import { state, pipelineOf } from './state.js'
import { endpointOn, customEndpoints } from './endpoints.js'
import { applyHubAction } from './hub-actions.js'
import { customParams } from './pipeline-params.js'
import { t } from './i18n.js'

const TIMEOUT_MS = 15_000
const MAX_DEPTH = 3

const text = (v, max) => String(v ?? '').trim().slice(0, max)
const squash = (v) => String(v ?? '').trim().toLocaleLowerCase('de-CH')

/** Ticket so, wie es der Code sieht – ohne interne Felder. */
export function ticketView (issue) {
  if (!issue) return null
  const pick = ({ key, summary, status, type, priority, reporter, assignee, created, updated, url, lastComment }) =>
    ({ key, summary, status, type, priority, reporter, assignee, created, updated, url, lastComment: lastComment ? { id: lastComment.id, author: lastComment.author, mine: !!lastComment.mine, created: lastComment.created, body: lastComment.body } : null })
  return pick(issue)
}

export const pipelineView = (p) => p ? { id: p.id, name: p.name, steps: (p.steps || []).map((s) => ({ id: s.id, label: s.label })), params: customParams(p) } : null

function findStatus (wanted) {
  const w = squash(wanted)
  const list = state.config?.ownStatuses || []
  return list.find((s) => s.id === wanted) || list.find((s) => squash(s.label) === w || squash(s.menu) === w) || null
}

function findStep (key, wanted) {
  const steps = pipelineOf(key)?.steps || []
  return steps.find((s) => s.id === wanted) || steps.find((s) => squash(s.label) === squash(wanted)) || null
}

const findPipeline = (wanted) => (state.config?.pipelines || []).find((p) => p.id === wanted || squash(p.name) === squash(wanted)) || null

const KEY = /^[A-Z][A-Z0-9_]*-\d+$/
function needKey (key) {
  const k = text(key, 40).toUpperCase()
  if (!KEY.test(k)) throw new Error(t('Ungültiges Ticket: {key}', { key }))
  return k
}

/** Ein hub.*-Aufruf aus dem Code. Prüft Endpunkt und Werte, dann wie eine geprüfte KI-Aktion. */
async function callHub (name, args, client, run) {
  const need = (id) => {
    if (!endpointOn(client, id)) throw new Error(t('Endpunkt „{id}“ ist ausgeschaltet (Einstellungen → KI-Endpunkte)', { id }))
  }
  const [a, b, c] = args || []
  switch (name) {
    case 'log':
      run.log.push(text(a, 300))
      return null
    case 'note':
      need('note')
      return applyHubAction({ type: 'note', ticket: needKey(a), text: text(b, 2000) }, client)
    case 'summary':
      need('summary')
      return applyHubAction({ type: 'summary', ticket: needKey(a), text: text(b, 2000) }, client)
    case 'todo':
      need('todo')
      if (!text(a, 200)) throw new Error(t('Das Todo ist leer.'))
      return applyHubAction({ type: 'todo', text: text(a, 200) }, client)
    case 'status': {
      need('status')
      const status = findStatus(b)
      if (!status) throw new Error(t('Den Status „{status}“ gibt es nicht.', { status: b }))
      return applyHubAction({ type: 'status', ticket: needKey(a), status: status.id, clear: !!status.default, label: status.label, reason: 'Automation' }, client)
    }
    case 'step': {
      need('step')
      const key = needKey(a)
      const step = findStep(key, b)
      if (!step) throw new Error(t('{key} hat keinen Schritt „{step}“.', { key, step: b }))
      return applyHubAction({ type: 'step', ticket: key, step: step.id, label: step.label, done: c !== false }, client)
    }
    case 'pipeline': {
      need('ticket_pipeline')
      const key = needKey(a)
      const pipeline = b ? findPipeline(b) : null
      if (b && !pipeline) throw new Error(t('Die Pipeline „{name}“ gibt es nicht.', { name: b }))
      return applyHubAction({ type: 'ticket_pipeline', ticket: key, pipeline: pipeline?.id || null, name: pipeline?.name || '' }, client)
    }
    case 'mail':
      need('mail')
      return applyHubAction({ type: 'mail', to: text(a, 500), subject: text(b, 200), text: text(c, 8000) }, client)
    case 'notify':
      need('notify')
      if (!text(a, 300)) throw new Error(t('Die Meldung ist leer.'))
      return applyHubAction({ type: 'notify', text: text(a, 300), ticket: KEY.test(String(b || '').toUpperCase()) ? String(b).toUpperCase() : '' }, client)
    case 'read': {
      const res = await api.hubRead({ ...(b && typeof b === 'object' ? b : {}), what: text(a, 40) })
      if (res.ok === false) throw new Error(res.error)
      return res.text
    }
    case 'call':
      if (run.depth >= MAX_DEPTH) throw new Error(t('Zu viele verschachtelte Endpunkte.'))
      return (await runCustom(text(a, 40), b && typeof b === 'object' ? b : {}, client, run.depth + 1)).value
    default:
      throw new Error(t('hub.{name} gibt es nicht.', { name }))
  }
}

/**
 * Code im Sandkasten ausführen. context: { ticket, pipeline, step, args }. client: wessen
 * Schalter gelten ('auto' für Automationen; ein eigener Endpunkt erbt den Client der KI).
 * Liefert { value, log }; wirft bei Fehler oder Zeitüberschreitung.
 */
/** Nur die Syntax prüfen (ohne auszuführen). Liefert '' oder die Fehlermeldung. */
export function checkCode (code) {
  return runCode(code, {}, 'auto', 0, 'check').then(() => '', (err) => err.message)
}

export function runCode (code, context = {}, client = 'auto', depth = 0, type = 'run') {
  if (/\bimport\s*\(/.test(code)) return Promise.reject(new Error(t('import() ist im Sandkasten nicht erlaubt.')))
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./hub-worker.js', import.meta.url))
    const run = { log: [], depth }
    let finished = false
    const finish = (fn, value) => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      worker.terminate()
      fn(value)
    }
    const timer = setTimeout(() => finish(reject, new Error(t('Abgebrochen nach {n} Sekunden', { n: TIMEOUT_MS / 1000 }))), TIMEOUT_MS)
    worker.onmessage = async (e) => {
      const m = e.data || {}
      if (m.type === 'call') {
        try {
          const result = await callHub(m.name, m.args, client, run)
          if (!finished) worker.postMessage({ type: 'result', id: m.id, ok: true, result: result ?? null })
        } catch (err) {
          if (!finished) worker.postMessage({ type: 'result', id: m.id, ok: false, error: err.message })
        }
      } else if (m.type === 'done') {
        if (m.ok) finish(resolve, { value: m.value, log: run.log })
        else finish(reject, new Error(m.error))
      }
    }
    worker.onerror = (e) => {
      e.preventDefault()
      finish(reject, new Error(e.message || t('Fehler im Code')))
    }
    worker.postMessage({ type, code: String(code || ''), context })
  })
}

/** Eigenen Endpunkt ausführen (aus einer KI-Antwort, einer Karte oder hub.call). */
export async function runCustom (name, args, client = 'ticket', depth = 0) {
  const custom = customEndpoints().find((c) => c.name === name)
  if (!custom) throw new Error(t('Den eigenen Endpunkt „{name}“ gibt es nicht.', { name }))
  if (!endpointOn(client, `x.${name}`)) throw new Error(t('Der eigene Endpunkt „{name}“ ist ausgeschaltet.', { name }))
  const key = typeof args?.ticket === 'string' ? args.ticket.toUpperCase() : ''
  const issue = key ? state.issues.find((i) => i.key === key) : null
  const res = await runCode(custom.code || '', { args, ticket: ticketView(issue), pipeline: issue ? pipelineView(pipelineOf(key)) : null }, client === 'auto' ? 'auto' : client, depth)
  api.log(`eigener endpunkt ${name}: ${res.log.join(' | ') || 'ok'}`)
  return res
}
