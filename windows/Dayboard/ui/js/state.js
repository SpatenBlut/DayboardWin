// Gemeinsamer Zustand und Speichern. Alle Daten bleiben als rohe Objekte
// erhalten – Felder, die die Oberfläche nicht kennt, wandern unverändert mit.

import { api } from './api.js'
import { $ } from './util.js'
import { sitesOf } from './pipeline-params.js'
import { t } from './i18n.js'

export const state = {
  config: null,
  todos: [],
  ticketStatus: {},
  issues: [],
  events: [],
  range: null,
  weekly: null, // Zahlen für den Wochenbericht im HUB (jira.weekly)
  knowledge: null // Stand des Firmenwissens der Ticket-KI (ticketai.knowledge)
}

/** Meldet einen fehlgeschlagenen Schreibvorgang sichtbar in der Titelleiste. */
function reportSaveResult (result, what) {
  const info = $('synced')
  if (result && result.ok === false) {
    // what: 'Ticket-Status' oder 'Todos' (steht so auch im Log)
    info.textContent = t('{what} NICHT gespeichert', { what: t(what) })
    info.classList.add('problem')
  } else if (info.classList.contains('problem')) {
    info.classList.remove('problem')
    info.textContent = ''
  }
}

/* ------------------------------------------------------------- änderungen */

const dataListeners = new Set()
let dataQueued = false

/**
 * Wer Tickets, Termine oder Todos zeigt (z. B. die Fenster auf dem Desktop),
 * meldet sich hier an. Mehrere Änderungen kurz hintereinander lösen nur einen
 * Aufruf aus. Liefert die Abmeldung.
 */
export function onData (fn) {
  dataListeners.add(fn)
  return () => dataListeners.delete(fn)
}

export function dataChanged () {
  if (dataQueued) return
  dataQueued = true
  queueMicrotask(() => {
    dataQueued = false
    for (const fn of dataListeners) fn()
  })
}

/* ------------------------------------------------------------------ config */

let configChain = Promise.resolve()

/**
 * Einziger Weg zu config.json. Speichervorgänge laufen nacheinander, jeder mit
 * dem Stand, der beim Losschicken aktuell ist. Die Antwort des Hosts (Standards
 * ergänzt, leerer Token behalten) übernimmt nur, wer seither nichts mehr
 * geändert hat – sonst ginge eine schnellere zweite Änderung (Theme, dann
 * Gruppen aus) still verloren; der nächste Speichervorgang bringt sie ohnehin mit.
 */
export function saveConfig (changes = {}) {
  state.config = { ...state.config, ...changes }
  const run = configChain.then(async () => {
    const sent = state.config
    const saved = ensureDefaults(await api.setConfig(sent))
    if (state.config === sent) state.config = saved
    return state.config
  })
  configChain = run.catch(() => {})
  return run
}

/** Wartet, bis alle angestossenen Config-Speichervorgänge durch sind (beim Schliessen). */
export const configSaved = () => configChain

async function guarded (what, save) {
  try {
    reportSaveResult(await save(), what)
  } catch (err) {
    reportSaveResult({ ok: false }, what)
    api.log(`${what} speichern fehlgeschlagen: ${err.message}`)
  }
}

/* ------------------------------------------------------------ ticket-status */

/**
 * Notizen sind Einträge: notes = [{ id, text, by: 'me'|'ai', at }], die neueste
 * zuletzt. note bleibt als Abschrift der neuesten stehen – dort lesen die kurzen
 * Anzeigen und die KI-Gewohnheiten.
 */
const noteId = () => `n-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`

function notesFromFile (value) {
  const notes = Array.isArray(value.notes)
    ? value.notes.filter((n) => n && typeof n.text === 'string' && n.text.trim()).map(({ color: _old, ...n }) => ({ ...n, id: n.id || noteId(), by: n.by === 'ai' ? 'ai' : 'me' }))
    : []
  if (Array.isArray(value.notes)) return notes
  // Stand von vor den Einträgen: der eine Kommentar wird die erste Notiz.
  if (value.note) notes.push({ id: noteId(), text: value.note, by: 'me', at: null })
  return notes
}

/**
 * Früher stand pro Ticket nur der Status als Zeichenkette in der Datei, danach
 * Status und ein Kommentar. Beim Laden auf { status, note, notes } heben –
 * weitere Felder bleiben.
 */
export function normalizeTicketStatus (raw) {
  const out = {}
  for (const [key, value] of Object.entries(raw || {})) {
    if (typeof value === 'string') out[key] = { status: value, note: '', notes: [] }
    else if (value && typeof value === 'object') {
      const { noteColor: _old, ...rest } = value
      const entry = { ...rest, status: value.status || null, notes: notesFromFile(value) }
      copyNewest(entry)
      out[key] = entry
    }
  }
  return out
}

/* -------------------------------------------------------------- pipelines */

/*
 * Pipelines: feste Schritte statt Notizen für eine Art Ticket (z. B. ein
 * Notebook-Antrag vom Lifecycle bis zur Rückgabe des alten Geräts). Angelegt
 * in Einstellungen → Pipeline: config.pipelines = [{ id, name, match, steps:
 * [{ id, label, where? }], params, kind? }]. match: Wörter im Titel, durch Komma getrennt.
 * params: was der HUB über die eigene Firma wissen muss (pipeline-params.js). where am Schritt: 'onsite'
 * nur an Standorten mit Arbeit vor Ort, 'remote' nur an den anderen; ohne gilt er überall.
 * kind 'notebook' ist die frühere feste Notebook-Checkliste – nur sie erkennt
 * Schritte aus dem Ticket, lässt die KI Anträge suchen und hat die Bestell-Mail.
 * kind 'onboarding' sind die Eintritte: eigene Ansicht nach Monat in „Tickets“, der HUB sieht im AD
 * auf dem Fileserver und in der Excel-Tabelle nach, was schon erledigt ist (ticket-onboarding.js).
 *
 * Im Ticket (ticket-status.json): pipeline = ID, checklist = { schrittId: { done, by, why, at } },
 * pipelineOff = von Hand ausgeschaltet. Einträge von vor den Pipelines haben
 * nur checklist (immer die Notebook-Pipeline) und notebook: true/false (von Hand).
 */

/** Schritte der früheren festen Notebook-Checkliste – die IDs bleiben, daran hängen die Häkchen. */
export const NOTEBOOK_STEPS = [
  { id: 'lifecycle', label: 'Notebook aus dem Lifecycle' },
  { id: 'approved', label: 'Genehmigt' },
  { id: 'ordered', label: 'Notebook bestellt' },
  { id: 'arrived', label: 'Notebook angekommen' },
  { id: 'setup', label: 'Notebook aufgesetzt' },
  { id: 'pickedUp', label: 'Abgeholt' },
  { id: 'returned', label: 'Altes zurück erhalten' }
]

const NOTEBOOK_PIPELINE_ID = 'notebook'

/** Schritte der Eintritts-Pipeline – an den IDs hängt, was der HUB selbst erkennt (onboarding-data.js). */
export const ONBOARDING_STEPS = [
  { id: 'excel', label: 'In Excel-Tabelle eingetragen' },
  { id: 'order', label: 'Notebook bestellt', where: 'remote' },
  { id: 'phone', label: 'Telefonnummer zugewiesen' },
  { id: 'adPhone', label: 'Nummer im AD eingetragen' },
  { id: 'password', label: 'Passwort zurückgesetzt' },
  { id: 'home', label: 'Home-Ordner erstellt und freigegeben' },
  { id: 'excelShare', label: 'Home-Ordner in der Tabelle auf Ja' },
  { id: 'roles', label: 'Benutzerrollen zugewiesen' }
]

export const pipelines = () => (Array.isArray(state.config?.pipelines) ? state.config.pipelines : [])
export const pipelineDef = (id) => pipelines().find((p) => p.id === id) || null
export const notebookPipeline = () => pipelines().find((p) => p.kind === 'notebook') || null
export const onboardingPipeline = () => pipelines().find((p) => p.kind === 'onboarding') || null

/** Von Hand ausgeschaltet: Titel und KI zählen nicht mehr. */
export const isPipelineOff = (entry) => entry.pipelineOff === true || entry.notebook === false

/** Von Hand entschieden (an oder aus) – dann fragt der HUB die KI nicht mehr. */
export const isPipelineManual = (entry) => isPipelineOff(entry) || entry.pipelineBy === 'me' || entry.notebook === true

/** Pipeline eines Eintrags – null, wenn keine oder sie in den Einstellungen entfernt wurde. */
function pipelineOfEntry (entry) {
  if (!entry?.checklist) return null
  return forSite(pipelineDef(entry.pipeline || NOTEBOOK_PIPELINE_ID), entry)
}

/**
 * Pipeline mit den Schritten, die am Standort dieses Tickets gelten. entry.onboardingRemote: dort ist nichts
 * vor Ort zu tun (ticket-onboarding.js); fehlt es, ist der Standort noch unklar und alle Schritte bleiben stehen.
 */
function forSite (pipeline, entry) {
  if (!pipeline?.steps?.some((s) => s.where)) return pipeline
  const remote = sitesOf(pipeline).some((s) => s.remote) ? entry.onboardingRemote : false
  return remote === undefined ? pipeline : { ...pipeline, steps: pipeline.steps.filter((s) => !s.where || (s.where === 'remote') === remote) }
}

export const pipelineOf = (key) => pipelineOfEntry(entryOf(key))

/** Kurzform für Liste, Desktop und KI: „3/7 · als Nächstes: Notebook angekommen“ (für die Anzeige übersetzt). */
export function checklistSummary (key) {
  return summaryOf(entryOf(key), true)
}

// Ohne display deutsch: so steht sie als note in ticket-status.json.
function summaryOf (entry, display = false) {
  const steps = pipelineOfEntry(entry)?.steps || []
  const list = entry.checklist || {}
  const done = steps.filter((s) => list[s.id]?.done).length
  const next = steps.find((s) => !list[s.id]?.done)
  if (display) return `${done}/${steps.length} · ${next ? t('als Nächstes: {step}', { step: next.label }) : t('alles erledigt')}`
  return `${done}/${steps.length} · ${next ? `als Nächstes: ${next.label}` : 'alles erledigt'}`
}

const squash = (text) => String(text || '').replace(/\s+/g, ' ').trim().toLocaleLowerCase('de-CH')

/** Wörter aus „match“: durch Komma, Strichpunkt oder Zeilen getrennt. */
const matchTerms = (p) => String(p.match || '').split(/[,;\n]/).map(squash).filter(Boolean)

/**
 * Passt der Titel zu dieser Pipeline? Bei Eintritten muss er mit dem Wort beginnen: „Bestellung
 * Laptop – … – Eintritt 01.02.“ gehört zu einem Eintritt, ist aber selbst keiner.
 */
export function titleMatches (p, issue) {
  const title = squash(issue?.summary)
  if (!title) return false
  if (p.kind !== 'onboarding') return matchTerms(p).some((term) => title.includes(term))
  return matchTerms(p).some((term) => title.startsWith(term) && !/^\p{L}/u.test(title.slice(term.length)))
}

/** Erste Pipeline, deren Wörter im Titel stehen. */
export const pipelineForTitle = (issue) => pipelines().find((p) => titleMatches(p, issue)) || null

/** Notebook-Antrag schon am Titel erkennbar – dann braucht es die KI nicht. */
export const isNotebookRequest = (issue) => {
  const nb = notebookPipeline()
  return !!nb && pipelineForTitle(issue)?.id === nb.id
}

/** Ticket mit Pipeline: dort gibt es keine Notizen. */
export const hasChecklist = (key) => !!pipelineOf(key)

/*
 * Ereignisse für die Automationen der Pipelines (pipeline-automations.js):
 * enter (Ticket kommt in die Pipeline), step (Schritt abgehakt), done (alle Schritte erledigt).
 * comment und refresh meldet der Abruf selbst (main.js).
 */
const pipelineListeners = []
export const onPipelineEvent = (fn) => { pipelineListeners.push(fn) }
export function emitPipeline (type, key, extra = {}) {
  for (const fn of pipelineListeners) {
    try {
      fn(type, key, extra)
    } catch (err) {
      api.log(`pipeline-ereignis ${type} ${key} FEHLER: ${err.message}`)
    }
  }
}

/**
 * Einen Schritt der Pipeline setzen. by: 'me' (von Hand), 'auto' (erkannt oder Automation),
 * 'ai' (KI im Chat). Wird ein Schritt neu erledigt, laufen seine Automationen – und die für
 * „alles erledigt“, wenn er der letzte war.
 */
export function checkStep (key, stepId, done, by = 'me', why = '') {
  const entry = entryOf(key)
  const before = entry.checklist?.[stepId]
  const list = { ...(entry.checklist || {}), [stepId]: { done: !!done, by, at: new Date().toISOString(), ...(why ? { why } : {}) } }
  setEntry(key, { checklist: list })
  if (done && !before?.done) stepsDone(key, [stepId])
}

/** Nach dem Abhaken: Ereignisse step und – wenn jetzt alles erledigt ist – done. */
export function stepsDone (key, ids) {
  for (const id of ids) emitPipeline('step', key, { step: id })
  const steps = pipelineOf(key)?.steps || []
  const list = entryOf(key).checklist || {}
  if (ids.length && steps.length && steps.every((s) => list[s.id]?.done)) emitPipeline('done', key)
}

/**
 * Vom HUB Erkanntes ins Ticket übernehmen: found = { schrittId: { why, at } }. Von Hand
 * Gesetztes (by: 'me') bleibt, wie es ist – auch ein bewusst wieder entferntes Häkchen – und
 * Schritte, die es in der Pipeline nicht mehr gibt, zählen nicht. true, wenn sich etwas änderte.
 */
export function mergeDetected (key, found) {
  const before = entryOf(key).checklist || {}
  const steps = new Set((pipelineOf(key)?.steps || []).map((s) => s.id))
  const list = { ...before }
  const fresh = []
  for (const [id, { why, at }] of Object.entries(found)) {
    const now = list[id]
    if (!steps.has(id) || now?.by === 'me' || (now?.done && now.why === why)) continue
    if (!now?.done) fresh.push(id)
    list[id] = { done: true, by: 'auto', why, at: at || now?.at || new Date().toISOString() }
  }
  const changed = fresh.length > 0 || JSON.stringify(list) !== JSON.stringify(before)
  if (changed) setEntry(key, { checklist: list })
  // Neu erkannte Schritte lösen ihre Automationen aus wie von Hand abgehakte.
  if (fresh.length) stepsDone(key, fresh)
  return changed
}

/**
 * Tickets bekommen ihre Pipeline, sobald sie auftauchen – und keine Notizen:
 * Was schon dastand, fällt weg, neue nimmt der HUB nicht an.
 */
export function markPipelines (issues) {
  let changed = false
  const entered = []
  for (const issue of issues || []) {
    const entry = entryOf(issue.key)
    if (isPipelineOff(entry)) continue
    const current = pipelineOfEntry(entry)
    if (current) {
      if (entry.pipeline === current.id && !entry.notes?.length) continue
      // Eintrag von vor den Pipelines (nur checklist) oder Notizen von früher: festschreiben.
      state.ticketStatus[issue.key] = { ...entry, pipeline: current.id, notes: [] }
    } else {
      const found = pipelineForTitle(issue) || (entry.notebookAi === 'yes' ? notebookPipeline() : null)
      if (!found) continue
      // Die Eintritts-Pipeline kam mit einem Update dazu: Wer dort schon Notizen hat, behält sie (umstellen per Rechtsklick).
      if (found.kind === 'onboarding' && entry.notes?.length) continue
      state.ticketStatus[issue.key] = { ...entry, pipeline: found.id, checklist: {}, notes: [] }
      entered.push(issue)
    }
    changed = true
  }
  if (changed) saveTicketStatus()
  for (const issue of entered) emitPipeline('enter', issue.key, { issue })
  return changed
}

/**
 * Von Hand (Rechtsklick in der Liste): Ticket bekommt Pipeline id oder keine (null).
 * Ein: Checkliste, Notizen fallen weg; eine andere Pipeline beginnt leer.
 * Aus: Checkliste weg, Titel und KI zählen nicht mehr.
 */
export function setPipeline (key, id) {
  const { notebook: _old, pipelineOff: _off, ...entry } = entryOf(key)
  if (id) {
    const keep = pipelineOfEntry(entry)?.id === id ? entry.checklist : null
    state.ticketStatus[key] = { ...entry, pipeline: id, pipelineBy: 'me', checklist: keep || {}, notes: [] }
  } else {
    const { checklist: _gone, pipeline: _p, pipelineBy: _b, ...rest } = entry
    state.ticketStatus[key] = { ...rest, pipelineOff: true }
  }
  saveTicketStatus()
  dataChanged()
  if (id) emitPipeline('enter', key)
}

/**
 * Vorlagen unter „Pipeline hinzufügen“: Pipelines, bei denen der HUB mithilft. Je eine pro Art. Die
 * Parameter sind angelegt, aber leer – ausfüllen oder entfernen.
 */
export const PIPELINE_TEMPLATES = [
  {
    kind: 'onboarding',
    label: t('Eintritte'),
    create: () => ({ name: t('Eintritte'), match: 'Eintritt, Onboarding', steps: ONBOARDING_STEPS, params: ['table', 'ad', 'homeServer', 'sites', 'order'] })
  },
  {
    kind: 'notebook',
    label: t('Notebook-Anträge'),
    create: () => ({ name: t('Notebook-Antrag'), match: 'new notebook request, notebook-antrag', steps: NOTEBOOK_STEPS, params: ['order'] })
  }
]

/**
 * Einmalig: Pipelines in die Config. Wer den HUB schon benutzt hat (existing),
 * behält die bisherige Notebook-Checkliste als Pipeline; neue Installationen
 * beginnen ohne und legen ihre eigenen an. true, wenn gespeichert werden muss.
 */
export function migratePipelines (cfg, existing) {
  if (!cfg || Array.isArray(cfg.pipelines)) return false
  cfg.pipelines = existing
    ? [{ id: NOTEBOOK_PIPELINE_ID, kind: 'notebook', name: 'Notebook-Antrag', match: 'new notebook request', steps: NOTEBOOK_STEPS.map((s) => ({ ...s })) }]
    : []
  return true
}

/**
 * Einmalig: die Eintritts-Pipeline für alle, die schon die Notebook-Pipeline haben. Sie kommt ans
 * Ende – eine eigene mit demselben Wort behält den Vortritt. Wer sie entfernt, bekommt sie nicht
 * wieder (onboardingAdded), kann sie aber unter „Pipeline hinzufügen“ neu anlegen. Die Parameter
 * ergänzt danach migrateParams. true, wenn gespeichert werden muss.
 */
export function migrateOnboarding (cfg) {
  if (!cfg || cfg.onboardingAdded || !Array.isArray(cfg.pipelines)) return false
  cfg.onboardingAdded = true
  if (cfg.pipelines.some((p) => p.kind === 'notebook') && !cfg.pipelines.some((p) => p.kind === 'onboarding')) {
    cfg.pipelines.push({ id: 'onboarding', kind: 'onboarding', name: 'Eintritt', match: 'Eintritt', steps: ONBOARDING_STEPS.map((s) => ({ ...s })), automations: [] })
  }
  return true
}

function copyNewest (entry) {
  // Mit Pipeline zeigt die Kurzanzeige ihren Stand statt der neuesten Notiz.
  entry.note = pipelineOfEntry(entry) ? summaryOf(entry) : entry.notes?.at(-1)?.text || ''
}

export const entryOf = (key) => state.ticketStatus[key] || { status: null, note: '', notes: [] }

export function saveTicketStatus () {
  // Leere Einträge nicht mitschleppen.
  for (const [key, value] of Object.entries(state.ticketStatus)) {
    copyNewest(value)
    if (!value.auto) delete value.auto
    if (!value.aiSummary) {
      delete value.aiSummary
      delete value.aiSummaryAt
    }
    if (!value.pipelineBy) delete value.pipelineBy
    if (!value.pipelineOff) delete value.pipelineOff
    if (!value.autoRan || !Object.keys(value.autoRan).length) delete value.autoRan
    if (!value.status && !value.notes?.length && !value.checklist && value.notebook === undefined && !value.pipelineOff && !value.notebookAi && !value.aiSummary && !value.read) delete state.ticketStatus[key]
  }
  return guarded('Ticket-Status', () => api.setTicketStatus(state.ticketStatus))
}

export function setEntry (key, changes) {
  state.ticketStatus[key] = { ...entryOf(key), ...changes }
  return saveTicketStatus()
}

/** Wie setEntry, und alle Anzeigen ziehen gleich nach (das Status-Menü wartet damit bis zum Schliessen). */
function changeEntry (key, changes) {
  const saved = setEntry(key, changes)
  dataChanged()
  return saved
}

/* ------------------------------------------------------------ ungelesen */

// read: was ich zuletzt gesehen habe, die ID des neuesten Kommentars oder „opened“ bei einem Ticket ohne Kommentar.
const readMark = (issue) => issue.lastComment?.id || 'opened'

/**
 * Ungelesen: der neueste Kommentar ist von jemand anderem und ich habe ihn noch nicht
 * gesehen, oder das Ticket ist neu und noch nie geöffnet. Was vor unreadSince geschah, zählt nicht.
 */
export function isUnread (issue) {
  const since = Date.parse(state.config?.unreadSince || '') || Date.now()
  const c = issue.lastComment
  if (c?.mine) return false
  if (Date.parse((c || issue).created || '') <= since) return false
  const read = entryOf(issue.key).read
  const seenId = Number(read)
  // Kommentare diesmal nicht mitgekommen (Jira kurz nicht erreichbar, Benutzer unbekannt):
  // Ich hatte schon einen gelesen – dann ist nichts Neues bekannt, kein Punkt.
  if (!c && seenId > 0) return false
  // Kommentar-IDs steigen: Nur ein neuerer als der gelesene zählt (ein gelöschter macht nichts ungelesen).
  if (c && seenId > 0 && Number(c.id) > 0) return Number(c.id) > seenId
  return read !== readMark(issue)
}

/** Ticket ist offen: als gelesen merken. true, wenn es vorher ungelesen war. */
export function markRead (issue) {
  if (!issue || entryOf(issue.key).read === readMark(issue)) return false
  // Ohne Kommentare im Abruf nicht auf „opened“ zurückfallen – sonst leuchtet es beim nächsten Abruf wieder.
  if (!issue.lastComment && Number(entryOf(issue.key).read) > 0) return false
  const was = isUnread(issue)
  setEntry(issue.key, { read: readMark(issue) })
  return was
}

/* ------------------------------------------------------------- notizen */

export const notesOf = (key) => entryOf(key).notes || []

/** Neue Notiz, by: 'me' oder 'ai'. Eine Notiz der KI überschreibt nie eine eigene. */
export function addNote (key, text, by = 'me') {
  const clean = (text || '').trim()
  if (!clean || hasChecklist(key)) return null
  return changeEntry(key, { notes: [...notesOf(key), { id: noteId(), text: clean, by, at: new Date().toISOString() }] })
}

/** Text ändern. Was ich an einer KI-Notiz ändere, ist danach meine Notiz. */
export function updateNote (key, id, text) {
  const clean = (text || '').trim()
  return changeEntry(key, {
    notes: notesOf(key).map((n) => (n.id !== id || n.text === clean ? n : { ...n, text: clean, by: 'me', at: new Date().toISOString() }))
  })
}

export const removeNote = (key, id) => changeEntry(key, { notes: notesOf(key).filter((n) => n.id !== id) })

/** Meine neueste Notiz – das, was das Feld im Status-Menü zeigt. */
export const ownNoteOf = (key) => [...notesOf(key)].reverse().find((n) => n.by !== 'ai') || null

/**
 * Das Feld im Status-Menü: ändert meine neueste Notiz (oder legt sie an), leer
 * entfernt sie. Sie rückt dabei nach vorn, weil sie jetzt das Aktuellste ist.
 * Notizen der KI bleiben unberührt.
 */
export function setOwnNote (key, text) {
  if (hasChecklist(key)) return null
  const clean = (text || '').trim()
  const own = ownNoteOf(key)
  const others = notesOf(key).filter((n) => n !== own)
  if (!clean) return setEntry(key, { notes: others })
  const base = own || { id: noteId(), by: 'me' }
  const changed = !own || own.text !== clean
  const note = { ...base, text: clean, at: changed ? new Date().toISOString() : own.at }
  return setEntry(key, { notes: [...others, note] })
}

/* ------------------------------------------------------------------ todos */

export const saveTodos = () => {
  dataChanged()
  return guarded('Todos', () => api.setTodos(state.todos))
}

/** Ein neues Todo, vorne in state.todos einzufügen. */
export const newTodo = (text) => ({ id: `${Date.now()}-${Math.floor(Math.random() * 1000)}`, text, done: false, priority: 'low', created: new Date().toISOString() })

/* ------------------------------------------------------------------ stati */

export const ownStatuses = () => (Array.isArray(state.config?.ownStatuses) ? state.config.ownStatuses : [])
export const statusDef = (id) => ownStatuses().find((s) => s.id === id) || null

/** Notiztext zum Vergleichen: ohne Rand, klein geschrieben. */
export const normNote = (text) => (text || '').trim().toLocaleLowerCase('de-CH')

/**
 * „Kein Status“ ist ein fester Eintrag der Liste, damit seine Stelle und Farbe
 * einstellbar sind. Ältere Configs bekommen ihn hier dazu – dort, wo früher
 * Tickets ohne Status einsortiert wurden.
 */
export function ensureDefaults (cfg) {
  if (!cfg) return cfg
  const statuses = Array.isArray(cfg.ownStatuses) ? cfg.ownStatuses : []
  if (!statuses.some((s) => s.default)) {
    const none = { id: 'none', default: true, label: 'Kein Status', menu: '', color: '#5c626d', sortLast: false }
    cfg.ownStatuses = [...statuses.filter((s) => !s.sortLast), none, ...statuses.filter((s) => s.sortLast)]
  }
  return cfg
}

/* ------------------------------------------------------- ablauf-stati */

/**
 * Stati mit Rolle steuern den automatischen Ablauf:
 * - support:  jemand anderes hat kommentiert – ich bin dran
 * - customer: ich habe geantwortet – ich warte auf den Kunden
 * - done:     erledigt, wartet nur noch aufs Schliessen in Jira
 */
export const statusByRole = (role) => ownStatuses().find((s) => s.role === role) || null

const STATUS_MODEL = 2

/**
 * Einmalige Umstellung auf den Ablauf „Need to do → Working on → Waiting on
 * customer / Waiting for support → Done“. Bestehende IDs bleiben (die Tickets
 * verweisen darauf), Kommentare und Notizen werden nicht angefasst.
 * Gibt true zurück, wenn die Config geändert wurde und gespeichert werden muss.
 */
export function migrateStatusModel (cfg) {
  if (!cfg || cfg.statusModel >= STATUS_MODEL) return false
  const list = Array.isArray(cfg.ownStatuses) ? cfg.ownStatuses.map((s) => ({ ...s })) : []
  const find = (id) => list.find((s) => s.id === id)
  const has = (role) => list.some((s) => s.role === role)

  const todo = find('todo')
  if (todo) Object.assign(todo, { label: 'Need to do', menu: 'Muss ich machen' })
  const waiting = find('waiting')
  if (waiting && !has('customer')) Object.assign(waiting, { label: 'Waiting on customer', menu: 'Ich warte auf den Kunden', role: 'customer' })

  const insertAfter = (anchor, entry) => {
    const i = anchor ? list.indexOf(anchor) : -1
    list.splice(i + 1, 0, entry)
  }
  if (!has('support')) {
    list.unshift({ id: 'support', role: 'support', label: 'Waiting for support', menu: 'Neue Antwort – ich bin dran', color: '#f08c3c', sortLast: false })
  }
  if (!find('working')) {
    insertAfter(todo || list.find((s) => s.role === 'support'), { id: 'working', label: 'Working on', menu: 'Ich arbeite daran', color: '#a78bfa', sortLast: false })
  }
  if (!has('customer')) {
    list.push({ id: 'customer', role: 'customer', label: 'Waiting on customer', menu: 'Ich warte auf den Kunden', color: '#4cbf8c', sortLast: false })
  }
  if (!has('done')) {
    list.push({ id: 'done', role: 'done', label: 'Done', menu: 'Erledigt – nur noch schliessen', color: '#6b7280', sortLast: false })
  }

  // „Kein Status“ hinter die Arbeits-Stati, damit oben steht, was zu tun ist.
  const none = list.find((s) => s.default)
  const working = find('working')
  if (none && working && list.indexOf(none) < list.indexOf(working)) {
    list.splice(list.indexOf(none), 1)
    insertAfter(working, none)
  }

  cfg.ownStatuses = list
  cfg.statusModel = STATUS_MODEL
  // Kommentare von vor der Umstellung lösen nichts aus.
  if (!cfg.autoStatus) cfg.autoStatus = { enabled: true, since: new Date().toISOString() }
  return true
}
