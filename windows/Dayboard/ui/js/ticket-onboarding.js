// Eintritte (Pipeline der Art „onboarding“): der Knopf „Automatisch prüfen“ und die Helfer an den
// Schritten. Geprüft wird nur lesend – Konto, Rufnummer und Passwort im AD, Home-Freigabe auf dem
// Fileserver (Core/Onboarding.cs), Zeile in der Excel-Tabelle (Core/OnboardingTable.cs) –, Erledigtes
// hakt der HUB ab; was von Hand gesetzt ist, gilt immer. Was geprüft wird, hängt an den Parametern der
// Pipeline (pipeline-params.js). Im AD und auf dem Server ändert er nie etwas, auch nicht über Befehle
// zum Kopieren. In der Excel-Tabelle füllt er leere Zellen, nach Vorschau und Klick.

import { api } from './api.js'
import { state, entryOf, setEntry, dataChanged, mergeDetected, onboardingPipeline, pipelineOf } from './state.js'
import { parseOnboarding, detectOnboarding, phonesIn, fmtStart } from './onboarding-data.js'
import { siteOf, findRow, tableState } from './onboarding-table.js'
import { paramOf, paramValue, sitesOf } from './pipeline-params.js'
import { orderMailButton } from './order-mail.js'
import { tabler } from './icons.js'
import { openPopover, closePopover, menuItem } from './popover.js'
import { el, icon, fmtTime } from './util.js'
import { t, tn } from './i18n.js'

/** So lange gilt ein Ergebnis; der Knopf prüft immer sofort. War AD oder Fileserver weg (VPN), gleich wieder versuchen. */
const FRESH_MS = 10 * 60_000
const RETRY_MS = 60_000
const MAX_FREE = 12

/** Letztes Ergebnis je Ticket: { at, until, info, check, managers } – nur im Speicher, der Stand im AD ändert sich ja. */
const results = new Map()

const isOnboarding = (key) => pipelineOf(key)?.kind === 'onboarding'
const isFresh = (key) => Date.now() < (results.get(key)?.until || 0)

/* ------------------------------------------------------ excel-tabelle */

/** Zuletzt gelesene Tabelle, für alle Tickets dieselbe: Excel dafür zu starten dauert ein paar Sekunden. */
const table = { data: null, error: '', until: 0, link: '', reading: null }

function readTable (force) {
  const link = paramValue(onboardingPipeline(), 'table')
  if (table.link !== link) Object.assign(table, { data: null, error: '', until: 0, link })
  if (!link) return null
  if (!force && Date.now() < table.until) return null
  return (table.reading ||= api.onboardingTable().then((res) => {
    if (!res.ok) throw new Error(res.error)
    Object.assign(table, { data: res, error: '', until: Date.now() + FRESH_MS })
  }).catch((err) => {
    api.log(`excel-tabelle lesen FEHLER: ${err.message}`)
    Object.assign(table, { data: null, error: err.message, until: Date.now() + RETRY_MS })
  }).finally(() => { table.reading = null }))
}

/** Von Hand als eingetragen bestätigt: Dann sagt der HUB zur Tabelle nichts mehr. */
const tableConfirmed = (key) => entryOf(key).checklist?.excel?.by === 'me' && entryOf(key).checklist.excel.done

/**
 * Auswertung des letzten Ergebnisses, null wenn noch nie geprüft: { found, notes, site, table }.
 * Wird bei jedem Zeichnen neu gerechnet – Standort und Häkchen können sich ja von Hand ändern.
 */
function statusOf (key) {
  const last = results.get(key)
  if (!last) return null
  const { info, check, managers } = last
  const status = detectOnboarding(info, check)
  const rows = table.data?.rows || []
  const row = findRow(info, rows)
  status.site = siteOf(info, { sites: sitesOf(onboardingPipeline()), managers, row, chosen: entryOf(key).onboardingSite })
  if (table.error) status.notes.push({ level: 'warn', text: t('Excel-Tabelle nicht gelesen: {error}', { error: table.error }) })
  if (table.data) {
    status.table = tableState(info, table.data, { account: check.account, managers, site: status.site, row })
    if (status.table.complete) status.found.excel = { why: t('Steht vollständig in der Tabelle (Zeile {row})', { row: row.row }) }
    if (/^(ja|yes|x|ok|✓)$/i.test(row?.share || '')) status.found.excelShare = { why: t('Steht in der Tabelle auf {value} (Zeile {row})', { value: row.share, row: row.row }) }
    if (!tableConfirmed(key)) status.notes.push(...status.table.warnings.map((text) => ({ level: 'warn', text })))
  }
  return status
}

/** Erkanntes übernehmen. Der Standort zuerst: Von ihm hängt ab, welche Schritte es gibt. Liefert die Zahl neuer Häkchen. */
function applyStatus (key) {
  const status = statusOf(key)
  if (!status) return 0
  const before = doneCount(key)
  if (entryOf(key).onboardingRemote !== status.site.remote) setEntry(key, { onboardingRemote: status.site.remote })
  mergeDetected(key, status.found)
  return doneCount(key) - before
}

/** Auffälligkeiten für die Liste (Tooltip), '' wenn alles gut ist. */
export const onboardingWarnings = (key) => (statusOf(key)?.notes || []).filter((n) => n.level === 'warn').map((n) => n.text).join('\n')

/**
 * Tickets prüfen und Erkanntes abhaken, alle in einer Abfrage. force: auch kürzlich geprüfte.
 * Liefert, bei wie vielen Schritten ein Häkchen dazukam.
 */
export async function checkOnboardings (issues, { force = false } = {}) {
  const todo = issues.filter((i) => isOnboarding(i.key) && (force || !isFresh(i.key))).map((issue) => ({ key: issue.key, info: parseOnboarding(issue) }))
  if (!todo.length) return 0
  const pipeline = onboardingPipeline()
  const what = {
    ad: !!paramOf(pipeline, 'ad'),
    homes: !!paramOf(pipeline, 'homeServer'),
    server: paramValue(pipeline, 'homeServer'),
    sites: sitesOf(pipeline).map(({ name, group }) => ({ name, group })),
    managers: [...new Set(todo.map((x) => x.info.manager).filter(Boolean))]
  }
  const accounts = todo.map((x) => x.info.account).filter(Boolean)
  const reading = readTable(force)
  let res = {}
  if ((what.ad || what.homes) && (accounts.length || what.managers.length)) {
    try {
      res = await api.onboardingCheck(accounts, what)
      if (!res.ok) throw new Error(res.error)
    } catch (err) {
      api.log(`eintritte prüfen FEHLER: ${err.message}`)
      res = { adError: err.message }
    }
  }
  await reading
  const { accounts: found = {}, managers = {}, ...common } = res
  const at = Date.now()
  const until = at + (common.adError || common.homeError || table.error ? RETRY_MS : FRESH_MS)
  let checked = 0
  for (const { key, info } of todo) {
    results.set(key, { at, until, info, managers, check: { ...common, ad: what.ad, account: found[info.account] } })
    checked += applyStatus(key)
  }
  if (checked) dataChanged()
  return checked
}

const doneCount = (key) => Object.values(entryOf(key).checklist || {}).filter((s) => s.done).length

/* --------------------------------------------------------------- helfer */

function linkButton (label, title, onClick) {
  const button = el('button', 'link-btn', label)
  button.type = 'button'
  button.title = title
  // Die Zeile ist ein <label>: ohne preventDefault würde der Klick den Schritt abhaken.
  button.addEventListener('click', (e) => {
    e.preventDefault()
    onClick(button)
  })
  return button
}

async function copyFrom (button, text) {
  // Beim zweiten Klick steht noch „kopiert ✓“ da – die eigentliche Beschriftung merken.
  const label = button.dataset.label ||= button.textContent
  try {
    await api.copy(text)
    button.textContent = t('kopiert ✓')
  } catch (err) {
    button.textContent = t('Kopieren ging nicht')
    api.log(`eintritt kopieren FEHLER: ${err.message}`)
  }
  setTimeout(() => { button.textContent = label }, 2500)
}

const tableUrl = () => {
  const url = paramValue(onboardingPipeline(), 'table')
  return /^https:\/\//i.test(url) ? url : ''
}

const openTableLink = () => {
  const url = tableUrl()
  return url ? [linkButton(t('Tabelle öffnen'), url, () => api.openInBrowser(url))] : []
}

/* ----------------------------------------------------------- standort */

/** Zeile „Standort: …“ mit Begründung. Was man hier wählt, gilt vor allem Erkannten. */
function siteLine (key, site, repaint) {
  const sites = sitesOf(onboardingPipeline())
  if (!sites.length) return null
  const line = el('p', `tt-onb-note tt-onb-site${site.name ? '' : ' warn'}`)
  const text = el('span')
  text.append(site.name ? el('strong', null, site.name) : t('Standort unklar'), document.createTextNode([site.why && ` – ${site.why}`, site.remote && ` · ${t('nichts vor Ort zu tun')}`].filter(Boolean).join('')))
  const choose = (name) => {
    setEntry(key, { onboardingSite: name })
    applyStatus(key)
    closePopover()
    repaint()
  }
  const change = linkButton(site.name ? t('Ändern') : t('Wählen'), t('Standort von Hand festlegen'), (button) => {
    const chosen = entryOf(key).onboardingSite
    const menu = el('div')
    for (const s of sites) menu.appendChild(menuItem(s.name, () => choose(s.name), { mark: s.name === chosen ? '✓' : '' }))
    menu.appendChild(menuItem(t('Automatisch'), () => choose(undefined), { mark: chosen ? '' : '✓' }))
    openPopover(menu, { anchor: button, align: 'right' })
  })
  line.append(icon(tabler('map-pin', 14)), text, change)
  return line
}

/* ------------------------------------------------- lücken in der tabelle */

/** Vorschau oder Eintrag, der gerade läuft – ausserhalb der Ansicht wie phoneSearch. */
const fill = { key: null, busy: false, error: '', plan: null, person: null, run: 0 }

async function previewFill (key, person, repaint) {
  const run = ++fill.run
  Object.assign(fill, { key, busy: true, error: '', plan: null, person })
  repaint()
  try {
    const res = await api.onboardingTablePreview(person)
    if (!res.ok) throw new Error(res.error)
    if (run === fill.run) fill.plan = res.plan
  } catch (err) {
    if (run === fill.run) fill.error = err.message
  }
  if (run !== fill.run) return
  fill.busy = false
  repaint()
}

async function writeFill (issue, repaint) {
  const { plan, person } = fill
  Object.assign(fill, { busy: true, error: '' })
  repaint()
  try {
    const res = await api.onboardingTableWrite(person, plan)
    if (!res.ok) throw new Error(res.error)
    fill.key = null
    // Das Skript hat diese Zellen vor dem Speichern nachgelesen; die Kopie bei SharePoint hinkt oft kurz nach.
    const written = Object.fromEntries(res.plan.fills.map((f) => [f.field, person[f.field]]))
    const row = table.data?.rows.find((r) => r.row === res.plan.row)
    if (row) Object.assign(row, written)
    else table.data?.rows.push({ ...Object.fromEntries(table.data.columns.map((c) => [c, ''])), ...written, row: res.plan.row })
    if (applyStatus(issue.key)) dataChanged()
  } catch (err) {
    api.log(`excel-tabelle eintragen FEHLER: ${err.message}`)
    Object.assign(fill, { error: err.message, plan: null })
  }
  fill.busy = false
  repaint()
}

/** Unter dem Schritt „eingetragen“: was in der Tabelle fehlt und was der HUB eintragen kann. */
function tablePanel (issue, state, repaint) {
  const key = issue.key
  const { row, missing, person } = state
  const panel = el('div', 'tt-onb-table')
  const mine = fill.key === key
  const button = (label, title, onClick, primary = false) => {
    const b = el('button', `btn ${primary ? 'btn-primary' : 'btn-ghost'}`, label)
    b.type = 'button'
    b.title = title
    b.disabled = mine && fill.busy
    b.addEventListener('click', onClick)
    return b
  }
  const actions = el('div', 'tt-onb-fill')
  const list = el('dl', 'tt-onb-fields')
  if (mine && fill.plan) {
    panel.appendChild(el('p', null, fill.plan.newRow ? t('Das kommt in die neue Zeile {row}:', { row: fill.plan.row }) : t('Das kommt in Zeile {row}:', { row: fill.plan.row })))
    for (const f of fill.plan.fills) list.append(el('dt', null, `${f.header} (${f.cell})`), el('dd', null, f.value))
    actions.append(
      button(fill.busy ? t('Trägt ein …') : t('Eintragen'), t('Schreibt genau diese Zellen in die Tabelle'), () => writeFill(issue, repaint), true),
      button(t('Abbrechen'), '', () => { fill.key = null; repaint() }),
      el('span', 'tt-muted', t('Nur leere Zellen. Überschrieben oder gelöscht wird nichts.')))
  } else {
    panel.appendChild(el('p', null, row ? t('Steht in Zeile {row}. Es fehlt noch:', { row: row.row }) : t('Steht noch nicht in der Tabelle. Einzutragen ist:')))
    for (const m of missing) list.append(el('dt', null, m.label), el('dd', m.value ? null : 'open', m.value || m.reason))
    const ready = person.start && person.first && person.last && person.account && missing.some((m) => m.value)
    if (ready) actions.appendChild(button(mine && fill.busy ? t('Sieht in der Tabelle nach …') : row ? t('Lücken füllen …') : t('Neue Zeile eintragen …'), t('Zeigt zuerst, welche Zelle welchen Wert bekommt. Geschrieben wird erst nach deinem Klick.'), () => previewFill(key, person, repaint)))
    if (missing.some((m) => !m.value)) actions.appendChild(el('span', 'tt-muted', t('Was offen ist, trägst du selbst ein.')))
  }
  panel.append(list, actions)
  if (mine && fill.error) panel.appendChild(el('p', 'tt-onb-problem', fill.error))
  return panel
}

/* ------------------------------------------------------- freie nummer */

/**
 * Feld „Freie Nummer suchen“: Nummern aus der Tabelle einfügen, der HUB streicht die vergebenen.
 * Es liegt ausserhalb der Ansicht, weil die bei jedem Abruf neu gebaut wird.
 */
const phoneSearch = { key: null, text: '', busy: false, error: '', free: [], taken: 0, run: 0 }

/** Für andere Eintritte schon gewählte Nummern – im AD stehen sie noch nicht. */
const reservedPhones = (key) => new Set(Object.entries(state.ticketStatus).filter(([k]) => k !== key).map(([, e]) => e?.onboardingPhone).filter(Boolean))

async function searchFree (key, repaint) {
  const run = ++phoneSearch.run
  const numbers = phonesIn(phoneSearch.text)
  Object.assign(phoneSearch, { busy: numbers.length > 0, error: '', free: [], taken: 0 })
  if (!numbers.length) {
    if (phoneSearch.text.trim()) phoneSearch.error = t('Keine Nummer mit Landesvorwahl (+41 …) gefunden.')
    repaint()
    return
  }
  repaint()
  try {
    const res = await api.phoneCheck(numbers)
    if (run !== phoneSearch.run) return
    if (!res.ok) throw new Error(res.error)
    const reserved = reservedPhones(key)
    phoneSearch.free = numbers.filter((n) => !res.taken[n] && !reserved.has(n))
    phoneSearch.taken = numbers.length - phoneSearch.free.length
  } catch (err) {
    if (run !== phoneSearch.run) return
    phoneSearch.error = err.message
  }
  phoneSearch.busy = false
  repaint()
}

function phonePanel (key, repaint) {
  const panel = el('div', 'tt-onb-phone')
  const input = el('textarea')
  input.rows = 3
  input.placeholder = t('Nummern aus der Excel-Tabelle hier einfügen – auch die ganze Spalte')
  input.setAttribute('aria-label', t('Nummern zum Prüfen'))
  input.value = phoneSearch.text
  const out = el('div', 'tt-onb-result')
  const paintResult = () => {
    out.replaceChildren()
    if (phoneSearch.busy) out.appendChild(el('span', 'tt-muted', t('Prüft im AD …')))
    else if (phoneSearch.error) out.appendChild(el('span', 'tt-onb-problem', phoneSearch.error))
    else if (phoneSearch.free.length || phoneSearch.taken) {
      out.appendChild(el('span', 'tt-muted', t('{free} frei, {taken} vergeben', { free: phoneSearch.free.length, taken: phoneSearch.taken })))
      for (const number of phoneSearch.free.slice(0, MAX_FREE)) {
        const pick = el('button', 'tt-onb-number', number)
        pick.type = 'button'
        pick.title = t('Nummer wählen und kopieren')
        pick.addEventListener('click', () => {
          setEntry(key, { onboardingPhone: number })
          phoneSearch.key = null
          api.copy(number).catch(() => {})
          repaint()
        })
        out.appendChild(pick)
      }
      if (phoneSearch.free.length) out.appendChild(el('p', 'tt-muted', t('„Frei“ heisst: im AD bei niemandem eingetragen. Ressourcenkonten und Warteschlangen stehen dort nicht – die gewählte Nummer kurz in Teams gegenprüfen (Strg+E).')))
    }
  }
  let timer = 0
  input.addEventListener('input', () => {
    if (input.value === phoneSearch.text) return
    phoneSearch.text = input.value
    clearTimeout(timer)
    timer = setTimeout(() => searchFree(key, () => (panel.isConnected ? paintResult() : repaint())), 350)
  })
  paintResult()
  panel.append(input, out)
  return panel
}

/* ------------------------------------------------------ in der checkliste */

/** Was die Checkliste eines Eintritts zusätzlich zeigt. repaint zeichnet Checkliste und Liste neu. */
export function onboardingTools (issue, repaint) {
  const key = issue.key
  const info = parseOnboarding(issue)
  let running = false
  let outcome = ''

  async function run (force) {
    if (running) return
    running = true
    outcome = ''
    repaint()
    const added = await checkOnboardings([issue], { force })
    running = false
    outcome = added ? tn(added, '{n} Schritt abgehakt', '{n} Schritte abgehakt') : force ? t('nichts Neues') : ''
    repaint()
  }

  /** Helfer am Schritt, nur solange er offen ist. */
  const helpers = {
    excel: openTableLink,
    order () {
      const status = statusOf(key)
      const mail = orderMailButton(issue, pipelineOf(key), {
        person: info.name,
        facts: [['Eintritt', [info.name, info.account].filter(Boolean).join(', ')], ['Start', fmtStart(info.start)], ['Notebook', info.device], ['Standort', status?.site.name], ['Vorgesetzte/r', info.manager]]
      })
      return mail ? [mail] : []
    },
    phone () {
      const chosen = entryOf(key).onboardingPhone
      const open = phoneSearch.key === key
      const toggle = linkButton(open ? t('Schliessen') : chosen ? t('Andere suchen') : t('Freie Nummer suchen'),
        t('Nummern aus der Excel-Tabelle einfügen – der HUB zeigt, welche im AD noch niemandem gehören'),
        () => {
          Object.assign(phoneSearch, open ? { key: null } : { key, text: '', busy: false, error: '', free: [], taken: 0, run: phoneSearch.run + 1 })
          repaint()
        })
      return [...(chosen ? [el('span', 'tt-onb-chosen', chosen)] : []), toggle]
    },
    adPhone () {
      const chosen = entryOf(key).onboardingPhone
      return chosen ? [linkButton(t('Nummer kopieren'), t('Kopiert {phone} – eintragen musst du sie im AD selbst, der HUB ändert dort nichts', { phone: chosen }), (button) => copyFrom(button, chosen))] : []
    },
    excelShare: openTableLink
  }

  return {
    /** Beim Öffnen des Tickets von selbst prüfen, wenn das letzte Ergebnis alt ist. */
    start () { if (!isFresh(key)) run(false) },
    info () {
      if (running) return paramOf(onboardingPipeline(), 'table') ? t('Prüft … (die Tabelle braucht ein paar Sekunden)') : t('Prüft …')
      const last = results.get(key)
      return last ? [t('Geprüft {time}', { time: fmtTime(new Date(last.at)) }), outcome].filter(Boolean).join(' · ') : ''
    },
    button () {
      const button = el('button', 'btn btn-ghost', t('✦ Automatisch prüfen'))
      button.type = 'button'
      button.disabled = running
      button.title = t('Sieht im AD, auf dem Fileserver und in der Excel-Tabelle nach und hakt Erledigtes ab. Geändert wird dabei nichts.')
      button.addEventListener('click', () => run(true))
      return button
    },
    notes () {
      const box = el('div', 'tt-onb-notes')
      const status = statusOf(key)
      const site = status && siteLine(key, status.site, repaint)
      if (site) box.appendChild(site)
      for (const note of status?.notes || []) box.appendChild(el('p', `tt-onb-note ${note.level}`, note.text))
      return box
    },
    decorate (stepId, row, done) {
      if (done) return
      const parts = helpers[stepId]?.() || []
      if (parts.length) {
        const box = el('span', 'tt-onb-actions')
        box.append(...parts)
        row.appendChild(box)
      }
      if (stepId === 'phone' && phoneSearch.key === key) row.after(phonePanel(key, repaint))
      const table = stepId === 'excel' && statusOf(key)?.table
      if (table && !table.complete) row.after(tablePanel(issue, table, repaint))
    }
  }
}
