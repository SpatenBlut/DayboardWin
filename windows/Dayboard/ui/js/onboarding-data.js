// Eintritte, der rechnende Teil (ohne Oberfläche und ohne Host): Angaben aus dem Ticket lesen,
// nach Monat gruppieren, aus dem Stand im AD die erledigten Schritte ableiten und die Texte
// zum Kopieren bauen (Excel-Zeile, PowerShell-Befehle). Anzeige: ticket-onboarding.js.

import { t, tn, locale } from './i18n.js'

/* ---------------------------------------------------- angaben im ticket */

/**
 * Beschriftungen, unter denen die Angaben stehen: im Antragsformular (englisch) oder als
 * Zeilen „Vorname: …“ in der Beschreibung.
 */
const LABELS = {
  first: /^(vorname|first\s*name)$/i,
  last: /^(nachname|last\s*name|surname)$/i,
  start: /^(start|start\s*datum|start\s*date|eintritt|eintritts(datum|tag))$/i,
  account: /^(k(ü|ue)rzel|.*\baccount\s*name)$/i,
  manager: /^(vg|vorgesetzte[rn]?|manager)$/i,
  role: /^(rolle|funktion|position|job\s*title)$/i,
  org: /^(organisation|abteilung|standort|department)$/i,
  device: /^(ger(ä|ae)t|laptop|notebook(\s*type)?)$/i
}

const MONTHS = ['jan', 'feb', 'mär|mar|maer', 'apr', 'mai|may', 'jun', 'jul', 'aug', 'sep', 'okt|oct', 'nov', 'dez|dec'].map((m) => new RegExp(`^(${m})`, 'i'))

const iso = (y, m, d) => {
  const year = y < 100 ? 2000 + y : y
  const date = new Date(Date.UTC(year, m - 1, d))
  // 31.02. und Ähnliches rutscht sonst in den nächsten Monat.
  if (date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return ''
  return date.toISOString().slice(0, 10)
}

/** Erstes Datum in einem Text als „2027-03-01“: 2027-03-01, 01.03.2027, 1.3.27, „1. März 2027“, „1 März 27“. */
export function parseDate (text) {
  const s = String(text || '')
  let m = s.match(/(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/)
  if (m) return iso(+m[1], +m[2], +m[3])
  m = s.match(/(?<!\d)(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4}|\d{2})(?!\d)/)
  if (m) return iso(+m[3], +m[2], +m[1])
  for (m of s.matchAll(/(?<!\d)(\d{1,2})\.?\s*(\p{L}{3,9})\.?\s+(\d{4}|\d{2})(?!\d)/gu)) {
    const month = MONTHS.findIndex((re) => re.test(m[2]))
    if (month >= 0) return iso(+m[3], month + 1, +m[1])
  }
  return ''
}

const tidy = (text) => String(text || '').replace(/[\u0001-\u0004]/g, '').replace(/\*/g, '').replace(/\s+/g, ' ').trim()

/** Kürzel, so wie AD und Befehle es brauchen – alles andere (Satz, Sonderzeichen) ist keines. */
const cleanAccount = (text) => {
  const s = tidy(text).toLowerCase()
  return /^[a-z0-9][a-z0-9._-]{0,19}$/.test(s) ? s : ''
}

/**
 * { first, last, name, start, account, manager, role, org, device } aus Formular, Beschreibung und
 * Titel; Fehlendes ist ''. Nennen Titel und Formular verschiedene Daten, gilt der Titel (den sieht
 * jeder), und das andere steht in otherStart.
 */
export function parseOnboarding (issue) {
  const info = { first: '', last: '', start: '', otherStart: '', account: '', manager: '', role: '', org: '', device: '' }
  const take = (label, value) => {
    const id = Object.keys(LABELS).find((k) => LABELS[k].test(tidy(label)))
    if (id && !info[id]) info[id] = tidy(value)
  }
  for (const f of issue?.fields || []) take(f.label, f.value)
  for (const line of String(issue?.description || '').split('\n')) {
    const m = tidy(line).match(/^[-–•\s]*([^:]{2,30}):\s*(.+)$/)
    if (m) take(m[1], m[2])
  }
  const title = tidy(issue?.summary)
  const form = parseDate(info.start)
  info.start = parseDate(title) || form
  info.otherStart = form && form !== info.start ? form : ''
  info.account = cleanAccount(info.account)
  // „Eintritt (von) Vorname Nachname per/zum …“
  const named = title.match(/^\S*eintritt[\s_]+(?:von\s+)?(.+?)\s+(?:per|zum|ab|am)\s/i)
  info.name = `${info.first} ${info.last}`.trim() || named?.[1] || ''
  return info
}

/* ------------------------------------------------------------- monate */

const dayNumber = (isoDate) => Math.round(Date.parse(`${isoDate}T00:00:00Z`) / 86_400_000)
const localIso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** Tage bis zum Eintritt (negativ = vorbei), null ohne Datum. */
export const daysUntil = (start, today = new Date()) => (start ? dayNumber(start) - dayNumber(localIso(today)) : null)

/** „01.03.2027“ */
export const fmtStart = (start) => (start ? start.split('-').reverse().join('.') : '')

/**
 * Gruppen nach Eintrittsmonat, der nächste zuoberst. Monate, in denen schon alle gestartet sind
 * (Ticket noch offen), kommen danach, Tickets ohne Datum zuletzt. items: [{ issue, info }].
 */
export function monthGroups (items, today = new Date()) {
  const now = localIso(today)
  const groups = new Map()
  for (const item of items) {
    const id = item.info.start.slice(0, 7)
    if (!groups.has(id)) groups.set(id, [])
    groups.get(id).push(item)
  }
  const rank = (id) => (!id ? 2 : groups.get(id).some((x) => x.info.start >= now) ? 0 : 1)
  return [...groups.entries()]
    .sort(([a], [b]) => rank(a) - rank(b) || (a < b ? -1 : 1))
    .map(([id, list]) => {
      list.sort((a, b) => a.info.start.localeCompare(b.info.start) || a.info.name.localeCompare(b.info.name, 'de'))
      return { id, past: rank(id) === 1, label: monthLabel(id), hint: monthHint(id, list, rank(id), today), items: list }
    })
}

function monthLabel (id) {
  if (!id) return t('Ohne Eintrittsdatum')
  return new Date(`${id}-01T12:00:00`).toLocaleDateString(locale(), { month: 'long', year: 'numeric' })
}

function monthHint (id, list, rank, today) {
  const count = tn(list.length, '{n} Eintritt', '{n} Eintritte')
  if (rank === 2) return count
  if (rank === 1) return `${count} · ${t('schon gestartet, Ticket noch offen')}`
  const next = list.map((x) => daysUntil(x.info.start, today)).find((d) => d >= 0)
  return `${count} · ${next === 0 ? t('heute') : tn(next, 'in {n} Tag', 'in {n} Tagen')}`
}

/* ----------------------------------------------------------- erkennen */

const PARTICLES = new Set(['von', 'van', 'de', 'der', 'den', 'di', 'da', 'del', 'la', 'le', 'zu', 'zur'])

/** Namensteile zum Vergleichen: ohne Akzente, ü = ue, ohne „von“ und Ähnliches. Erst die Akzente, sonst wäre „Raphaël“ nicht „Raphael“. */
const nameParts = (text) => String(text || '').toLowerCase()
  .normalize('NFD').replace(/\p{M}/gu, '').replace(/ß/g, 'ss')
  .replace(/ae/g, 'a').replace(/oe/g, 'o').replace(/ue/g, 'u')
  .split(/[^\p{L}]+/u).filter((w) => w.length > 1 && !PARTICLES.has(w))

const shares = (a, b) => a.some((w) => b.includes(w))

/**
 * Gehört das AD-Konto zur Person im Ticket? Vor- und Nachname müssen je einen Teil gemeinsam haben.
 * null, wenn im Ticket oder im AD kein Name steht – dann lässt es sich nicht sagen.
 */
export function samePerson (info, account) {
  const ticket = nameParts(info.name)
  const first = nameParts(account.first)
  const last = nameParts(account.last)
  if (!ticket.length || !last.length) return null
  return shares(ticket, last) && (!first.length || shares(ticket, first))
}

const PHONE = /\+?\(?\d[\d\s()/.'’-]{6,}\d/

/** „0041 44 …“ und „+41 (44) …“ als „+4144…“. '' wenn die Landesvorwahl fehlt oder es keine Nummer ist. */
export function cleanPhone (text) {
  // „… 24 / 25“ und „… 24 int. 12“: nur die erste Nummer zählt.
  const raw = String(text || '').replace(/\(0\)/g, '').split(/\s\/\s/)[0].match(PHONE)?.[0] || ''
  const plus = /^\s*\+/.test(raw)
  let digits = raw.replace(/\D/g, '')
  if (!plus && digits.startsWith('00')) digits = digits.slice(2)
  else if (!plus && digits.startsWith('0')) return ''
  return digits.length >= 9 && digits.length <= 15 ? `+${digits}` : ''
}

/** Alle Nummern aus eingefügtem Text (eine Spalte aus Excel, auch mit Text daneben), jede einmal. */
export function phonesIn (text) {
  const found = String(text || '')
    .replace(/(?<![\d.])\d{1,2}\.\d{1,2}\.(\d{4}|\d{2})(?![\d.])|(?<!\d)\d{1,2}:\d{2}(?!\d)/g, ';') // Datum und Uhrzeit daneben
    .split(/[\n\t;,|]/).flatMap((part) => part.replace(/\(0\)/g, '').match(new RegExp(PHONE, 'g')) || [])
  return [...new Set(found.map(cleanPhone).filter(Boolean))]
}

/** Ein Passwort, das gleich beim Anlegen entstand, ist noch nicht zurückgesetzt. */
const RESET_AFTER_MS = 5 * 60_000

/**
 * Aus dem Stand im AD und auf dem Fileserver: was erledigt ist und was auffällt.
 * found: { schrittId: { why, at } } · notes: [{ level: 'warn' | 'info', text }] ·
 * verified: Konto gefunden und es gehört der Person – nur dann gibt es Befehle zum Kopieren.
 */
export function detectOnboarding (info, check) {
  const found = {}
  const notes = []
  const result = { found, notes, verified: false, phone: '', home: null }
  const warn = (text) => notes.push({ level: 'warn', text })
  const account = check?.account

  if (info.otherStart) warn(t('Eintrittsdatum unklar: Im Titel steht {title}, im Antrag {form}.', { title: fmtStart(info.start), form: fmtStart(info.otherStart) }))
  if (!info.account) {
    warn(t('Im Ticket steht kein Kürzel – ohne Kürzel lässt sich nichts prüfen.'))
    return result
  }
  if (check?.adError) warn(t('Active Directory nicht erreichbar: {error}', { error: check.adError }))
  if (check?.homeError) warn(t('Home-Freigabe nicht geprüft: {error}', { error: check.homeError }))
  if (!account || account.found == null) return result
  if (!account.found) {
    warn(t('Konto „{account}“ gibt es im AD noch nicht.', { account: info.account }))
    return result
  }
  const same = samePerson(info, account)
  if (!same) {
    warn(same === false
      ? t('Achtung: „{account}“ gehört im AD {owner}, nicht {person}. Kürzel zuerst klären – hier wird nichts abgehakt.', { account: info.account, owner: account.name, person: info.name })
      : t('Name im Ticket oder im AD fehlt – bitte selbst prüfen, ob „{account}“ ({owner}) die richtige Person ist.', { account: info.account, owner: account.name || '?' }))
    return result
  }

  result.verified = true
  notes.push({ level: 'info', text: account.enabled
    ? t('Konto „{account}“ ({owner}) ist aktiv.', { account: info.account, owner: account.name })
    : t('Konto „{account}“ ({owner}) ist angelegt, aber noch deaktiviert.', { account: info.account, owner: account.name }) })

  // Rufnummer: muss unter „Rufnummer“ und unter „Andere…“ stehen.
  const main = cleanPhone(account.phone)
  const others = (account.others || []).map(cleanPhone).filter(Boolean)
  result.phone = main || others[0] || ''
  if (result.phone) {
    found.phone = { why: t('Im AD steht {phone}', { phone: result.phone }) }
    if (main && others.includes(main)) found.adPhone = { why: t('{phone} steht bei „Rufnummer“ und „Andere…“', { phone: main }) }
    else if (main && others.length) warn(t('Im AD stehen zwei verschiedene Nummern: {main} bei „Rufnummer“, {other} bei „Andere…“.', { main, other: others.join(', ') }))
    else warn(main ? t('{phone} steht nur bei „Rufnummer“, unter „Andere…“ fehlt sie.', { phone: main }) : t('{phone} steht nur unter „Andere…“, bei „Rufnummer“ fehlt sie.', { phone: others[0] }))
  }

  // Passwort: nach dem Anlegen noch einmal gesetzt.
  const set = Date.parse(account.passwordSet || '')
  if (set - Date.parse(account.created || '') > RESET_AFTER_MS) found.password = { why: t('Passwort im AD nach dem Anlegen neu gesetzt'), at: account.passwordSet }
  else if (account.mustChange) warn(t('„Benutzer muss Kennwort bei der nächsten Anmeldung ändern“ ist noch angehakt.'))

  result.home = account.home ?? null
  if (account.home) found.home = { why: t('Freigabe {share} gibt es', { share: `\\\\${check.server}\\${info.account}$` }) }
  return result
}

/* ---------------------------------------------------- texte zum kopieren */

/** Eine Zelle: ohne Tabulator und Umbruch. Beginnt sie mit = + - @ oder ", rechnet Excel damit oder liest sie falsch – der Text stammt aus dem Ticket, also entschärfen. */
const cell = (value) => {
  const text = String(value || '').replace(/[\s\p{Cc}]+/gu, ' ').trim()
  return /^[=+\-@"]/.test(text) ? `'${text}` : text
}

/** Zeile für die Excel-Tabelle, Spalten wie in der Anleitung: Vorname, Nachname, Start, Kürzel, VG, Rolle, Organisation, Gerät. */
export const excelRow = (info) => [info.first || info.name, info.last, fmtStart(info.start), info.account.toUpperCase(), info.manager, info.role, info.org, info.device].map(cell).join('\t')

/*
 * Befehle für die Schritte, die etwas ändern. Der HUB führt sie nie aus. Hinein kommen nur geprüfte
 * Werte (Kürzel, Nummer, Domäne, Pfad), nie freier Text aus dem Ticket. Beide sehen zuerst nach,
 * ob schon etwas da ist, und PowerShell fragt vor dem Ändern noch einmal (-Confirm).
 */
const isAccount = (account) => !!account && cleanAccount(account) === account
const DOMAIN = /^[A-Za-z0-9][A-Za-z0-9.-]{0,62}$/
const FOLDER = /^[A-Za-z]:\\[\p{L}\p{N} _.\\-]*$/u

/** Rufnummer in beide Felder im AD. '' wenn etwas fehlt oder nicht passt. */
export function phoneCommand (account, phone) {
  if (!isAccount(account) || !phone || cleanPhone(phone) !== phone) return ''
  return [
    '& {',
    `  $nr = '${phone}'`,
    `  $u = Get-ADUser -Identity '${account}' -Properties telephoneNumber, otherTelephone`,
    "  $alt = @($u.telephoneNumber) + @($u.otherTelephone) | Where-Object { $_ -and ($_ -replace '[^0-9+]') -ne $nr }",
    '  if ($alt) { Write-Warning "$($u.Name) hat schon eine andere Nummer: $alt"; return }',
    '  Set-ADUser -Identity $u -Replace @{ telephoneNumber = $nr; otherTelephone = $nr } -Confirm',
    '}'
  ].join('\n')
}

/** Home-Ordner anlegen und als „kürzel$“ freigeben (nur der Benutzer: Ändern und Lesen) – auf dem Fileserver auszuführen. */
export function homeCommand (account, domain, folder) {
  const root = String(folder || '').trim().replace(/\\+$/, '')
  if (!isAccount(account) || !DOMAIN.test(domain || '') || !FOLDER.test(`${root}\\`)) return ''
  return [
    '& {',
    `  $name = '${account}$'`,
    `  $pfad = '${root}\\${account}'`,
    '  if (Get-SmbShare -Name $name -ErrorAction SilentlyContinue) { Write-Warning "Die Freigabe $name gibt es schon"; return }',
    '  if (-not (Test-Path -LiteralPath $pfad)) { New-Item -ItemType Directory -Path $pfad -Confirm -ErrorAction Stop | Out-Null }',
    '  if (-not (Test-Path -LiteralPath $pfad)) { return }',
    `  New-SmbShare -Name $name -Path $pfad -ChangeAccess '${domain}\\${account}' -Confirm`,
    '}'
  ].join('\n')
}
