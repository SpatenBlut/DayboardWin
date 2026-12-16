// Eintritte (Pipeline der Art „onboarding“): der Knopf „Automatisch prüfen“ und die Helfer an den
// Schritten. Geprüft wird nur lesend – Konto, Rufnummer und Passwort im AD, Home-Freigabe auf dem
// Fileserver (Core/Onboarding.cs) –, Erledigtes hakt der HUB ab. Was etwas ändert, bereitet er nur
// vor, wie die Bestell-Mail: Excel-Zeile und PowerShell-Befehle landen in der Zwischenablage,
// ausgeführt werden sie von Hand. Passwort und Rollen fasst er nicht an.

import { api } from './api.js'
import { state, entryOf, setEntry, dataChanged, mergeDetected, onboardingPipeline, pipelineOf } from './state.js'
import { parseOnboarding, detectOnboarding, excelRow, phoneCommand, homeCommand, phonesIn } from './onboarding-data.js'
import { openSettings } from './hub.js'
import { el, fmtTime } from './util.js'
import { t, tn } from './i18n.js'

/** So lange gilt ein Ergebnis; der Knopf prüft immer sofort. War AD oder Fileserver weg (VPN), gleich wieder versuchen. */
const FRESH_MS = 10 * 60_000
const RETRY_MS = 60_000
const MAX_FREE = 12

/** Letztes Ergebnis je Ticket: { at, until, info, check } – nur im Speicher, der Stand im AD ändert sich ja. */
const results = new Map()

const isOnboarding = (key) => pipelineOf(key)?.kind === 'onboarding'
const isFresh = (key) => Date.now() < (results.get(key)?.until || 0)

/** Auswertung des letzten Ergebnisses, null wenn noch nie geprüft. */
function statusOf (key) {
  const last = results.get(key)
  return last ? detectOnboarding(last.info, last.check) : null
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
  const accounts = todo.map((x) => x.info.account).filter(Boolean)
  let res = {}
  if (accounts.length) {
    try {
      res = await api.onboardingCheck(accounts, onboardingPipeline()?.homeServer)
      if (!res.ok) throw new Error(res.error)
    } catch (err) {
      api.log(`eintritte prüfen FEHLER: ${err.message}`)
      res = { adError: err.message }
    }
  }
  const { accounts: found = {}, ...common } = res
  const at = Date.now()
  const until = at + (common.adError || common.homeError ? RETRY_MS : FRESH_MS)
  let checked = 0
  for (const { key, info } of todo) {
    results.set(key, { at, until, info, check: { ...common, account: found[info.account] } })
    const before = doneCount(key)
    mergeDetected(key, statusOf(key).found)
    checked += doneCount(key) - before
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
  const url = (onboardingPipeline()?.tableUrl || '').trim()
  return /^https:\/\//i.test(url) ? url : ''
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
    excel () {
      const url = tableUrl()
      const copy = linkButton(url ? t('Zeile kopieren und Tabelle öffnen') : t('Zeile kopieren'),
        t('Kopiert Vorname, Nachname, Start, Kürzel, VG, Rolle, Organisation und Gerät als eine Excel-Zeile'),
        async (button) => {
          await copyFrom(button, excelRow(info))
          if (url) api.openInBrowser(url)
        })
      return url ? [copy] : [copy, linkButton(t('Link der Tabelle eintragen'), t('Einstellungen → Pipeline → Eintritt'), () => openSettings('pipeline'))]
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
    adPhone (status) {
      const command = status?.verified ? phoneCommand(info.account, status.phone || entryOf(key).onboardingPhone || '') : ''
      if (!command) return []
      return [linkButton(t('Befehl kopieren'), `${t('PowerShell-Befehl für das AD. Der HUB führt ihn nicht aus – einfügen, lesen, bestätigen:')}\n\n${command}`, (button) => copyFrom(button, command))]
    },
    home (status) {
      const check = results.get(key)?.check
      const command = status?.verified && status.home === false ? homeCommand(info.account, check.domain, onboardingPipeline()?.homeFolder) : ''
      if (!command) return []
      return [linkButton(t('Befehl kopieren'), `${t('PowerShell-Befehl, als Administrator auf {server} auszuführen. Der HUB führt ihn nicht aus – einfügen, lesen, bestätigen:', { server: check.server })}\n\n${command}`, (button) => copyFrom(button, command))]
    },
    excelShare () {
      const url = tableUrl()
      return url ? [linkButton(t('Tabelle öffnen'), url, () => api.openInBrowser(url))] : []
    }
  }

  return {
    /** Beim Öffnen des Tickets von selbst prüfen, wenn das letzte Ergebnis alt ist. */
    start () { if (!isFresh(key)) run(false) },
    info () {
      if (running) return t('Prüft AD und Home-Freigabe …')
      const last = results.get(key)
      return last ? [t('Geprüft {time}', { time: fmtTime(new Date(last.at)) }), outcome].filter(Boolean).join(' · ') : ''
    },
    button () {
      const button = el('button', 'btn btn-ghost', t('✦ Automatisch prüfen'))
      button.type = 'button'
      button.disabled = running
      button.title = t('Sieht im AD und auf dem Fileserver nach und hakt Erledigtes ab. Geändert wird dort nichts.')
      button.addEventListener('click', () => run(true))
      return button
    },
    notes () {
      const box = el('div', 'tt-onb-notes')
      for (const note of statusOf(key)?.notes || []) box.appendChild(el('p', `tt-onb-note ${note.level}`, note.text))
      return box
    },
    decorate (stepId, row, done) {
      if (done) return
      const parts = helpers[stepId]?.(statusOf(key)) || []
      if (parts.length) {
        const box = el('span', 'tt-onb-actions')
        box.append(...parts)
        row.appendChild(box)
      }
      if (stepId === 'phone' && phoneSearch.key === key) row.after(phonePanel(key, repaint))
    }
  }
}
