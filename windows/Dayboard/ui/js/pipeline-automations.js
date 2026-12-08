// Automationen der Pipelines (Einstellungen → Pipeline → ⚙): config.pipelines[].automations =
// [{ id, name, enabled, trigger, step, mode: 'code' | 'ai', code, instruction }].
//
// Auslöser: enter (Ticket kommt in die Pipeline), step (dieser Schritt wird abgehakt),
// done (alle Schritte erledigt) – gemeldet von state.js; comment (neuer Kommentar einer anderen
// Person) und refresh (jeder Abruf, nur Code) – gemeldet von afterRefresh (main.js).
//
// Code läuft im Sandkasten (hub-script.js), Art „KI“ über den AI Chat mit Client „auto“
// (hubapi.automation): nur Lesen und lokale Aktionen, nie etwas, das eine Bestätigung braucht.
// Jede Automation läuft je Ticket und Anlass einmal (ticket-status.json: autoRan), alle nacheinander.

import { api } from './api.js'
import { state, entryOf, setEntry, pipelineOf, onPipelineEvent } from './state.js'
import { runCode, ticketView, pipelineView } from './hub-script.js'
import { applyHubActions } from './hub-actions.js'
import { t } from './i18n.js'

export const TRIGGERS = [
  { id: 'enter', label: t('Ticket kommt in die Pipeline') },
  { id: 'step', label: t('Schritt wird abgehakt') },
  { id: 'done', label: t('Alle Schritte erledigt') },
  { id: 'comment', label: t('Neuer Kommentar (von anderen)') },
  { id: 'refresh', label: t('Bei jedem Abruf (nur Code)') }
]

const LOG_KEY = 'pipeline.runs'
const MAX_LOG = 40
let chain = Promise.resolve()
const logListeners = []

/** Letzte Läufe (neueste zuerst) – für den Dialog der Automationen. */
export function runLog () {
  try {
    return JSON.parse(localStorage.getItem(LOG_KEY) || '[]')
  } catch {
    return []
  }
}

export const onRunLog = (fn) => { logListeners.push(fn) }

function remember (entry) {
  const list = [entry, ...runLog()].slice(0, MAX_LOG)
  try {
    localStorage.setItem(LOG_KEY, JSON.stringify(list))
  } catch {}
  for (const fn of logListeners) fn(list)
}

export function triggerText (a, pipeline) {
  const step = pipeline?.steps?.find((s) => s.id === a.step)
  switch (a.trigger) {
    case 'enter': return t('wenn ein Ticket hineinkommt')
    case 'step': return t('wenn „{step}“ abgehakt wird', { step: step?.label || t('ein entfernter Schritt') })
    case 'done': return t('wenn alles erledigt ist')
    case 'comment': return t('bei neuem Kommentar')
    case 'refresh': return t('bei jedem Abruf')
    default: return a.trigger || t('ohne Auslöser')
  }
}

function describeEvent (type, step, extra) {
  switch (type) {
    case 'enter': return 'The ticket just came into the pipeline.'
    case 'step': return `The step "${step?.label || ''}" was just checked.`
    case 'done': return 'All steps of the pipeline are done now.'
    case 'comment': return `A new comment arrived${extra.comment?.author ? ` from ${extra.comment.author}` : ''}.`
    case 'test': return 'The agent runs this automation by hand as a test.'
    default: return 'HUB refreshed the tickets.'
  }
}

const matches = (a, type, extra) => a.enabled !== false && a.trigger === type && (type !== 'step' || a.step === extra.step)

/** Ein Anlass für ein Ticket: passende Automationen einreihen, jede je Anlass nur einmal. */
function trigger (type, key, extra = {}) {
  const pipeline = pipelineOf(key)
  const autos = (pipeline?.automations || []).filter((a) => matches(a, type, extra))
  if (!autos.length) return
  for (const a of autos) {
    if (type === 'refresh') {
      if (a.mode !== 'code') continue // die KI bei jedem Abruf wäre zu langsam
    } else {
      const marker = type === 'step' ? `step:${extra.step}` : type === 'comment' ? `comment:${extra.comment?.id}` : type
      const ran = entryOf(key).autoRan || {}
      if (ran[a.id] === marker) continue
      setEntry(key, { autoRan: { ...ran, [a.id]: marker } })
    }
    chain = chain.then(() => run(a, pipeline, key, type, extra)).catch(() => {})
  }
}

onPipelineEvent(trigger)

/**
 * Nach jedem Abruf: comment für neue Kommentare anderer, refresh für alle Tickets in einer
 * Pipeline. Beim ersten Blick auf ein Ticket merkt sich der HUB nur den Kommentar.
 */
export function afterRefresh (issues) {
  for (const issue of issues || []) {
    const pipeline = pipelineOf(issue.key)
    if (!pipeline?.automations?.some((a) => a.enabled !== false)) continue
    const last = issue.lastComment
    const seen = entryOf(issue.key).autoComment
    if (last?.id && seen !== last.id) {
      setEntry(issue.key, { autoComment: last.id })
      if (seen && !last.mine) trigger('comment', issue.key, { issue, comment: last })
    }
    trigger('refresh', issue.key, { issue })
  }
}

async function run (a, pipeline, key, type, extra) {
  const issue = extra.issue || state.issues.find((i) => i.key === key) || { key }
  const step = type === 'step' ? pipeline.steps?.find((s) => s.id === extra.step) || null : null
  const entry = { at: new Date().toISOString(), pipeline: pipeline.name, pipelineId: pipeline.id, automation: a.name || 'Automation', id: a.id, key, trigger: type, ok: true, text: '' }
  try {
    if (a.mode === 'ai') {
      const res = await api.hubAutomation(key, a.instruction || '', describeEvent(type, step, extra))
      if (res.ok === false) throw new Error(res.error)
      const done = await applyHubActions(res.actions, 'auto')
      entry.text = [res.text, ...done, ...(res.vault || []), ...(res.rejected || []).map((r) => t('Nicht möglich: {reason}', { reason: r }))].filter(Boolean).join(' · ') || t('Nichts zu tun')
    } else {
      const res = await runCode(a.code || '', { ticket: ticketView(issue), pipeline: pipelineView(pipeline), step: step ? { id: step.id, label: step.label } : null, args: {} }, 'auto')
      entry.text = [...res.log, res.value].filter(Boolean).join(' · ') || t('Ausgeführt')
    }
  } catch (err) {
    entry.ok = false
    entry.text = err.message
  }
  api.log(`automation „${entry.automation}“ ${key} (${type}): ${entry.ok ? '' : 'FEHLER '}${entry.text}`)
  // Ohne refresh: sonst stünde das Protokoll bei jedem Abruf voll.
  if (type !== 'refresh' || !entry.ok) remember(entry)
  return entry
}

/** „Testen“ im Dialog: einmal für ein Ticket, ohne Merker und auch wenn die Automation aus ist. */
export function testAutomation (a, pipeline, key) {
  const step = pipeline.steps?.find((s) => s.id === a.step)
  const result = chain.then(() => run(a, pipeline, key, a.trigger === 'step' ? 'step' : 'test', { step: step?.id }))
  chain = result.catch(() => {})
  return result
}
