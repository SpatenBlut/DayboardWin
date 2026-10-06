'use strict'

const { app, BrowserWindow, ipcMain, shell, Menu, net, session, screen, clipboard } = require('electron')
const path = require('path')
const fs = require('fs')
const { execFile, spawn } = require('child_process')
const { parseIcs } = require('./ics')

// Name und Datenverzeichnis fest verdrahten. Je nach Startweg (Pin, direkte
// exe, Autostart) hat Electron sonst teils das Standard-Profil %APPDATA%\Electron
// benutzt – dort liegt keine Config, und die App wirkte "nicht verbunden".
//
// DAYBOARD_DATA_DIR verlegt den Datenordner (für Tests oder einen portablen
// Ordner) – gleiche Variable wie in der macOS-Fassung.
app.setName('Dayboard')
const dataDirOverride = (process.env.DAYBOARD_DATA_DIR || '').trim()
app.setPath('userData', dataDirOverride
  ? path.resolve(dataDirOverride)
  : path.join(app.getPath('appData'), 'Dayboard'))

// Feste App-ID: Taskleisten-Pins mit derselben ID gruppieren sich mit dem
// laufenden Fenster, statt ein zweites Symbol zu erzeugen.
const APP_ID = 'hub.dayboard'
app.setAppUserModelId(APP_ID)

const APP_ICON = path.join(__dirname, '..', 'assets', 'dayboard.ico')
const WINDOW_BG = '#0e0f13'

const DEFAULT_CONFIG = {
  jira: {
    baseUrl: 'https://jira.example.com',
    token: '',
    mode: 'queue', // 'queue' | 'jql'
    projectKey: 'SUP',
    queueId: '222',
    jql: 'assignee = currentUser() AND resolution = Unresolved ORDER BY updated DESC',
    maxResults: 50
  },
  calendar: {
    source: 'outlook', // 'outlook' = lokales Outlook via COM, 'ics' = veröffentlichter Feed
    icsUrl: '',
    // Zeitraum des Meetings-Panels: 'week' = Wochentage weekFrom–weekTo
    // (1 = Mo … 7 = So), 'days' = ab heute daysAhead Tage.
    rangeMode: 'week',
    weekFrom: 1,
    weekTo: 3,
    daysAhead: 7
  },
  refreshMinutes: 10,
  autostart: true,
  // Tickets im Browser öffnen (Voreinstellung). Ausgeschaltet: eigenes
  // App-Fenster mit dauerhafter Anmeldung.
  openTicketsInBrowser: true,
  // Bevorzugter Browser: Brave, wenn installiert. Leer = Standardbrowser.
  // Ein eigener Pfad zu einer exe ist ebenfalls erlaubt.
  browser: 'brave',
  // Eigene Ticket-Stati, in den Einstellungen pflegbar. Die IDs „todo“ und
  // „waiting“ sind die der ursprünglich fest eingebauten Stati – bestehende
  // Einträge in ticket-status.json verweisen darauf und dürfen nicht brechen.
  // sortLast: nach den Tickets ohne Status einsortieren.
  ownStatuses: [
    { id: 'todo', label: 'Erledigen', menu: 'Muss ich erledigen', color: '#e0655d', sortLast: false },
    { id: 'waiting', label: 'Warten', menu: 'Ich warte', color: '#4cbf8c', sortLast: true }
  ],
  // Vordefinierte Antworten unter dem Kommentarfeld; die Farbe färbt die Notiz.
  noteTemplates: [
    { text: 'warten auf NB rückgabe', color: '#d9a548' },
    { text: 'abholbereit', color: '#4cbf8c' }
  ]
}

// Bekannte Installationsorte von Brave.
const BRAVE_PATHS = [
  path.join(process.env.ProgramFiles || 'C:\\Program Files', 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
  path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
  path.join(process.env.LOCALAPPDATA || '', 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe')
]

// Liefert den Pfad zum gewünschten Browser oder null (= Standardbrowser).
function resolveBrowser (setting) {
  const wanted = String(setting || '').trim()
  if (!wanted) return null
  if (wanted.toLowerCase() === 'brave') return BRAVE_PATHS.find((p) => p && fs.existsSync(p)) || null
  return fs.existsSync(wanted) ? wanted : null
}

let win = null

/* ------------------------------------------------------------------ store */

const storeFile = (name) => path.join(app.getPath('userData'), name)

// Liest die Datei, bei Defekt die Sicherungskopie. Ein Lesefehler wurde früher
// still verschluckt und sah dadurch exakt aus wie "noch nichts konfiguriert" –
// so verschwand der Jira-Token scheinbar aus dem Nichts.
function readJson (name, fallback) {
  const file = storeFile(name)

  for (const candidate of [file, `${file}.bak`]) {
    try {
      const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8'))
      if (candidate.endsWith('.bak')) {
        // Defekte Hauptdatei direkt ersetzen, sonst läuft jeder weitere
        // Zugriff wieder über die Sicherung.
        try {
          fs.copyFileSync(candidate, file)
          logLine(`readJson(${name}): Hauptdatei defekt – aus Sicherung wiederhergestellt`)
        } catch (copyErr) {
          logLine(`readJson(${name}): Sicherung verwendet, Reparatur fehlgeschlagen: ${copyErr.message}`)
        }
      }
      return parsed
    } catch (err) {
      if (err.code !== 'ENOENT') {
        logLine(`readJson(${path.basename(candidate)}) FEHLER: ${err.code || ''} ${err.message}`)
      }
    }
  }
  return fallback
}

// Atomar schreiben: erst in eine temporäre Datei, dann umbenennen. writeFileSync
// kürzt die Zieldatei zuerst auf 0 Bytes – wer in diesem Fenster liest, sieht
// eine leere Config. rename ist auf demselben Laufwerk unteilbar.
function writeJson (name, value) {
  const dir = app.getPath('userData')
  fs.mkdirSync(dir, { recursive: true })

  const file = path.join(dir, name)
  const tmp = `${file}.tmp`

  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8')
  try {
    if (fs.existsSync(file)) fs.copyFileSync(file, `${file}.bak`)
  } catch { /* ohne Sicherung weitermachen ist besser als gar nicht speichern */ }
  fs.renameSync(tmp, file)
}

// Mini-Diagnoselog in userData/debug.log – hilft, Start-über-Verknüpfung
// und Start-über-Terminal zu vergleichen. Kappt sich selbst.
function logLine (msg) {
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true })
    const f = path.join(app.getPath('userData'), 'debug.log')
    if (fs.existsSync(f) && fs.statSync(f).size > 128 * 1024) {
      fs.writeFileSync(f, fs.readFileSync(f, 'utf8').slice(-32 * 1024), 'utf8')
    }
    fs.appendFileSync(f, `${new Date().toISOString()} ${msg}\n`, 'utf8')
  } catch { /* Diagnose darf nie die App stören */ }
}

// Merge damit neue Config-Felder nach einem Update nicht fehlen.
function loadConfig () {
  const saved = readJson('config.json', {})
  const cfg = {
    ...DEFAULT_CONFIG,
    ...saved,
    jira: { ...DEFAULT_CONFIG.jira, ...(saved.jira || {}) },
    calendar: { ...DEFAULT_CONFIG.calendar, ...(saved.calendar || {}) }
  }
  // "system" aus einer kopierten macOS-Config gibt es hier nicht – dort ist
  // das der Weg zu den Outlook-Terminen, hier ist es das lokale Outlook.
  if (cfg.calendar.source !== 'ics') cfg.calendar.source = 'outlook'
  if (!Array.isArray(cfg.ownStatuses)) cfg.ownStatuses = DEFAULT_CONFIG.ownStatuses
  if (!Array.isArray(cfg.noteTemplates)) cfg.noteTemplates = DEFAULT_CONFIG.noteTemplates
  return cfg
}

/* ---------------------------------------------------------- übernahme */

// Einmalige Übernahme der Ticket-Stati aus einer mitgelieferten Datei.
//
// Bevorzugt eine `ticket-status.json` (die enthält auch die Kommentare), sonst
// den Textauszug `ticket-status.txt` – beide werden im Projektordner bzw.
// neben der App gesucht. Läuft nur, wenn im Datenordner noch keine eigene
// Datei liegt – eine bereits gepflegte Liste wird also nie überschrieben.
function importLegacyTicketStatusIfNeeded () {
  if (fs.existsSync(storeFile('ticket-status.json'))) return

  const roots = [...new Set([
    app.getAppPath(),
    path.dirname(process.execPath),
    path.resolve(path.dirname(process.execPath), '..'),
    process.cwd()
  ])]

  for (const root of roots) {
    const file = path.join(root, 'ticket-status.json')
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (parsed && typeof parsed === 'object' && Object.keys(parsed).length) {
        writeJson('ticket-status.json', parsed)
        logLine(`Übernahme: ${Object.keys(parsed).length} Ticket-Stati aus ${file}`)
        return
      }
    } catch { /* nächste Stelle probieren */ }
  }

  for (const root of roots) {
    const file = path.join(root, 'ticket-status.txt')
    try {
      const parsed = parseStatusText(fs.readFileSync(file, 'utf8'))
      if (Object.keys(parsed).length) {
        writeJson('ticket-status.json', parsed)
        logLine(`Übernahme: ${Object.keys(parsed).length} Ticket-Stati aus ${file}`)
        return
      }
    } catch { /* nächste Stelle probieren */ }
  }
}

// Liest den Textauszug: `[rot] Erledigen` / `[gruen] Warten` als Abschnitts-
// überschrift, darunter eingerückt `SUP-1234  Titel`.
function parseStatusText (text) {
  const out = {}
  let current = null

  for (const line of text.split(/\r?\n/)) {
    const lower = line.toLowerCase()
    if (lower.includes('[rot]')) { current = 'todo'; continue }
    if (lower.includes('[gruen]') || lower.includes('[grün]')) { current = 'waiting'; continue }
    if (lower.startsWith('legende')) continue // erklärt die Farben, listet keine Tickets

    const match = /^\s+([A-Z][A-Z0-9_]*-\d+)\b/.exec(line)
    if (current && match) out[match[1]] = { status: current, note: '' }
  }
  return out
}

/* ------------------------------------------------------------ jira login */

// Integrierte Windows-Anmeldung (Kerberos/NTLM) für die Firmendomain zulassen –
// ohne diese Freigabe zeigt ein SSO-geschütztes Jira bei jedem Fenster einen
// Anmeldedialog. Muss vor app.whenReady gesetzt werden.
try {
  const host = new URL(loadConfig().jira.baseUrl).hostname
  const authDomain = '*.' + host.split('.').slice(-2).join('.')
  app.commandLine.appendSwitch('auth-server-whitelist', authDomain)
  app.commandLine.appendSwitch('auth-negotiate-delegate-whitelist', authDomain)
} catch { /* keine gültige Jira-URL konfiguriert */ }

const JIRA_PARTITION = 'persist:jira'
const jiraSession = () => session.fromPartition(JIRA_PARTITION)

// Chromium hält Cookies im Arbeitsspeicher und schreibt sie nur verzögert auf
// die Platte. Ohne ausdrückliches Flush gehen genau die frisch erzeugten
// Anmelde-Cookies beim Beenden verloren – der häufigste Grund dafür, dass
// eine Anmeldung den Neustart nicht übersteht.
let flushTimer = null

function scheduleCookieFlush () {
  clearTimeout(flushTimer)
  flushTimer = setTimeout(() => {
    jiraSession().cookies.flushStore()
      .then(() => logLine('jira-cookies: auf Platte geschrieben'))
      .catch((err) => logLine(`jira-cookies flush FEHLER: ${err.message}`))
  }, 1500)
}

// Zählt, was tatsächlich dauerhaft gespeichert ist – die Wahrheit über die
// Frage "übersteht die Anmeldung den Neustart?".
async function logCookieState (when) {
  try {
    const all = await jiraSession().cookies.get({})
    const persistent = all.filter((c) => !c.session)
    const names = persistent.map((c) => `${c.domain}${c.name}`).slice(0, 12).join(', ')
    logLine(`jira-cookies ${when}: ${all.length} gesamt, ${persistent.length} dauerhaft [${names}]`)
  } catch (err) {
    logLine(`jira-cookies ${when} FEHLER: ${err.message}`)
  }
}

// Jira/SSO legen die Anmeldung oft nur in Session-Cookies ab, die Chromium
// grundsätzlich nicht auf die Platte schreibt. Hier bekommen sie ein
// Ablaufdatum (30 Tage) und überleben damit den Neustart. Läuft die Sitzung
// serverseitig ab, ist eine erneute Anmeldung trotzdem nötig.
function persistJiraLogin () {
  const cookies = jiraSession().cookies
  let failuresLogged = 0

  cookies.on('changed', (_e, cookie, _cause, removed) => {
    if (removed) return

    // Bereits festgeschriebene Cookies (session=false) nur noch sichern –
    // dadurch läuft der Handler nicht in eine Endlosschleife.
    if (!cookie.session) { scheduleCookieFlush(); return }

    const details = {
      url: `${cookie.secure ? 'https' : 'http'}://${cookie.domain.replace(/^\./, '')}${cookie.path}`,
      name: cookie.name,
      value: cookie.value,
      path: cookie.path,
      secure: cookie.secure,
      httpOnly: cookie.httpOnly,
      expirationDate: Math.floor(Date.now() / 1000) + 30 * 24 * 3600
    }
    // Domain nur übernehmen, wenn es ein Domain-Cookie ist – sonst würde aus
    // einem Host-Cookie ungewollt ein Domain-Cookie.
    if (cookie.domain && cookie.domain.startsWith('.')) details.domain = cookie.domain
    if (cookie.sameSite && cookie.sameSite !== 'unspecified') {
      if (cookie.sameSite !== 'no_restriction' || cookie.secure) details.sameSite = cookie.sameSite
    }

    cookies.set(details)
      .then(scheduleCookieFlush)
      .catch((err) => {
        if (failuresLogged++ < 20) {
          logLine(`jira-cookie "${cookie.domain}${cookie.name}" nicht dauerhaft: ${err.message}`)
        }
      })
  })
}

/* ------------------------------------------------------------------- http */

// net.fetch statt globalem fetch: nutzt Chromiums Netzwerk-Stack und damit
// den Windows-Zertifikatsspeicher (Firmen-CA) und die System-Proxy-Einstellungen.
async function httpGet (url, { token, accept = 'application/json' } = {}) {
  const headers = { Accept: accept, 'User-Agent': 'Dayboard' }
  if (token) headers.Authorization = `Bearer ${token}`

  let res
  try {
    res = await net.fetch(url, { headers, redirect: 'follow' })
  } catch (err) {
    throw new Error(`Verbindung fehlgeschlagen: ${err.message} (URL erreichbar? VPN aktiv?)`)
  }
  const body = await res.text()

  if (!res.ok) {
    let detail = body.slice(0, 300)
    try {
      const parsed = JSON.parse(body)
      const msgs = [].concat(parsed.errorMessages || [], Object.values(parsed.errors || {}))
      if (msgs.length) detail = msgs.join(' | ')
    } catch { /* body ist kein JSON – Rohtext behalten */ }

    const hint = res.status === 401 || res.status === 403
      ? ' (Token ungültig oder abgelaufen? Siehe Einstellungen)'
      : ''
    throw new Error(`HTTP ${res.status}${hint}: ${detail}`)
  }
  return body
}

/* ------------------------------------------------------------------- jira */

function mapIssue (issue, baseUrl) {
  const f = issue.fields || {}
  return {
    key: issue.key,
    summary: f.summary || '(kein Titel)',
    status: f.status?.name || '',
    statusCategory: f.status?.statusCategory?.key || 'undefined', // new | indeterminate | done
    priority: f.priority?.name || '',
    type: f.issuetype?.name || '',
    assignee: f.assignee?.displayName || null,
    reporter: f.reporter?.displayName || null,
    updated: f.updated || null,
    due: f.duedate || null,
    url: `${baseUrl.replace(/\/+$/, '')}/browse/${issue.key}`
  }
}

// Service-Desk-Queues haben eine eigene API – die Queue-ID aus der URL
// (/queues/custom/222) gilt pro Service Desk, den wir erst suchen müssen.
async function resolveServiceDeskId (baseUrl, token, projectKey) {
  let start = 0
  for (let page = 0; page < 20; page++) {
    const url = `${baseUrl}/rest/servicedeskapi/servicedesk?start=${start}&limit=50`
    const data = JSON.parse(await httpGet(url, { token }))
    const hit = (data.values || []).find(
      (sd) => String(sd.projectKey).toUpperCase() === projectKey.toUpperCase()
    )
    if (hit) return hit.id
    if (data.isLastPage || !(data.values || []).length) break
    start += data.size || 50
  }
  throw new Error(`Kein Service Desk für Projekt ${projectKey} gefunden`)
}

// Die Service-Desk-Queue liefert nur die Felder, die in der Spaltenkonfiguration
// der Queue stehen – Priorität, Bearbeiter und letzte Aktivität fehlen dort
// schlicht. Sie werden über die normale Such-API für dieselben Tickets
// nachgeladen und ergänzt.
async function enrichFromSearch (baseUrl, token, issues) {
  if (!issues.length) return issues

  const keys = issues.map((i) => i.key).filter((k) => /^[A-Z][A-Z0-9_]*-\d+$/.test(k))
  if (!keys.length) return issues

  const jql = `key in (${keys.join(',')})`
  const fields = 'priority,assignee,reporter,duedate,issuetype,status,updated'
  const url = `${baseUrl}/rest/api/2/search?jql=${encodeURIComponent(jql)}` +
    `&maxResults=${keys.length}&fields=${fields}`

  try {
    const data = JSON.parse(await httpGet(url, { token }))
    const byKey = new Map((data.issues || []).map((i) => [i.key, i.fields || {}]))

    for (const issue of issues) {
      const f = byKey.get(issue.key)
      if (!f) continue
      // Nur füllen, was die Queue nicht geliefert hat.
      if (!issue.priority) issue.priority = f.priority?.name || ''
      if (!issue.assignee) issue.assignee = f.assignee?.displayName || null
      if (!issue.reporter) issue.reporter = f.reporter?.displayName || null
      if (!issue.due) issue.due = f.duedate || null
      if (!issue.type) issue.type = f.issuetype?.name || ''
      if (!issue.status) issue.status = f.status?.name || ''
      if (!issue.updated) issue.updated = f.updated || null
      if (issue.statusCategory === 'undefined' && f.status?.statusCategory?.key) {
        issue.statusCategory = f.status.statusCategory.key
      }
    }
    logLine(`jira: ${byKey.size} Tickets um Priorität/Bearbeiter ergänzt`)
  } catch (err) {
    // Ohne Ergänzung bleibt die Liste brauchbar – nur ohne Dringlichkeit.
    logLine(`jira: Nachladen der Felder fehlgeschlagen: ${err.message}`)
  }
  return issues
}

// Erledigte Tickets ausblenden. "done" ist die einzige Kategorie, die Jira für
// abgeschlossene Vorgänge vergibt; Status ohne zugeordnete Kategorie
// ("undefined", bei euch z. B. "Waiting for support") bleiben bewusst drin.
// Das Feld "resolution" taugt nicht – es ist auch bei erledigten Tickets leer.
const isOpenIssue = (issue) => issue.statusCategory !== 'done'

function dropClosed (issues) {
  const open = issues.filter(isOpenIssue)
  const removed = issues.length - open.length
  if (removed) logLine(`jira: ${removed} erledigte Tickets ausgeblendet`)
  return open
}

async function fetchJira (cfg) {
  const jira = cfg.jira
  const baseUrl = (jira.baseUrl || '').replace(/\/+$/, '')
  if (!baseUrl) throw new Error('Keine Jira-URL konfiguriert')
  if (!jira.token) throw new Error('Kein Jira-Token hinterlegt – bitte in den Einstellungen setzen')

  const limit = Math.min(Number(jira.maxResults) || 50, 100)

  if (jira.mode === 'queue') {
    const sdId = await resolveServiceDeskId(baseUrl, jira.token, jira.projectKey || 'SUP')
    const url = `${baseUrl}/rest/servicedeskapi/servicedesk/${sdId}/queue/${encodeURIComponent(jira.queueId)}/issue?limit=${limit}`
    const data = JSON.parse(await httpGet(url, { token: jira.token }))
    const issues = (data.values || []).map((i) => mapIssue(i, baseUrl))
    return dropClosed(await enrichFromSearch(baseUrl, jira.token, issues))
  }

  const fields = 'summary,status,priority,issuetype,assignee,reporter,updated,duedate'
  const url = `${baseUrl}/rest/api/2/search?jql=${encodeURIComponent(jira.jql)}&maxResults=${limit}&fields=${fields}`
  const data = JSON.parse(await httpGet(url, { token: jira.token }))
  return dropClosed((data.issues || []).map((i) => mapIssue(i, baseUrl)))
}

/* --------------------------------------------------------------- calendar */

// Liest den lokalen Outlook-Kalender über ein PowerShell-Skript (MAPI/COM).
// Der Weg funktioniert auch dort, wo die Firma das Veröffentlichen von
// Kalendern gesperrt hat – es braucht weder Token noch Admin-Rechte.
function fetchOutlook (from, to) {
  const script = path.join(__dirname, 'outlook-calendar.ps1')

  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script,
        '-From', from.toISOString(), '-To', to.toISOString()],
      { timeout: 90_000, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8', windowsHide: true },
      (err, stdout, stderr) => {
        if (err && !stdout) {
          return reject(new Error(
            err.killed
              ? 'Outlook hat nicht rechtzeitig geantwortet (läuft Outlook bzw. reagiert es?)'
              : `Outlook nicht erreichbar: ${(stderr || err.message).trim().slice(0, 300)}`
          ))
        }

        let parsed
        try {
          parsed = JSON.parse(stdout.trim())
        } catch {
          return reject(new Error(`Unerwartete Antwort von Outlook: ${stdout.trim().slice(0, 200)}`))
        }

        if (!parsed.ok) return reject(new Error(parsed.error || 'Outlook-Kalender konnte nicht gelesen werden'))
        resolve(parsed.items || [])
      }
    )
  })
}

const clampInt = (value, min, max, fallback) => {
  const n = Math.round(Number(value))
  return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : fallback
}

// Zeitraum des Meetings-Panels, in den Einstellungen wählbar:
//  - 'week': fester Wochentag-Bereich (Standard Mo–Mi). Sobald der letzte Tag
//    vorbei ist, wird bereits der Bereich der kommenden Woche gezeigt. Ein
//    Bereich wie Fr–Mo läuft über das Wochenende.
//  - 'days': ab heute eine Anzahl Tage (heute mitgezählt).
function meetingRange (calendar = {}, now = new Date()) {
  const today = new Date(now)
  today.setHours(0, 0, 0, 0)

  let start
  let length
  if (calendar.rangeMode === 'days') {
    start = today
    length = clampInt(calendar.daysAhead, 1, 14, 7)
  } else {
    // Wochentage 1 = Mo … 7 = So
    const fromDay = clampInt(calendar.weekFrom, 1, 7, 1) - 1
    const toDay = clampInt(calendar.weekTo, 1, 7, 3) - 1
    length = ((toDay - fromDay + 7) % 7) + 1

    const todayIdx = (today.getDay() + 6) % 7 // 0 = Mo
    start = new Date(today)
    start.setDate(start.getDate() - ((todayIdx - fromDay + 7) % 7)) // letzter Starttag ≤ heute
    const lastDay = new Date(start)
    lastDay.setDate(lastDay.getDate() + length - 1)
    if (lastDay < today) start.setDate(start.getDate() + 7)
  }

  const end = new Date(start)
  end.setDate(end.getDate() + length) // Folgetag 00:00, exklusiv
  end.setMilliseconds(-1)
  return { from: start, to: end }
}

async function fetchCalendar (cfg) {
  const { from, to } = meetingRange(cfg.calendar)
  const range = { from: from.toISOString(), to: to.toISOString() }

  if (cfg.calendar.source !== 'ics') {
    if (process.platform !== 'win32') throw new Error('Outlook-Zugriff gibt es nur unter Windows')
    return { items: await fetchOutlook(from, to), range }
  }

  const url = (cfg.calendar.icsUrl || '').trim()
  if (!url) return { items: [], range }

  const normalized = url.replace(/^webcal:\/\//i, 'https://')
  const text = await httpGet(normalized, { accept: 'text/calendar, text/plain, */*' })
  return { items: parseIcs(text, from, to), range }
}

/* -------------------------------------------------------------- ipc + app */

ipcMain.handle('config:get', () => loadConfig())

ipcMain.handle('config:set', (_e, cfg) => {
  const current = loadConfig()

  // Schutz vor Datenverlust: Ein leeres Token-Feld darf ein gespeichertes
  // Token nie überschreiben. Sonst genügte ein Fehlstart mit automatisch
  // geöffneten Einstellungen plus Klick auf "Speichern", um den Token
  // dauerhaft zu löschen. Zum bewussten Entfernen: config.json löschen.
  if (!cfg?.jira?.token && current.jira.token) {
    cfg = { ...cfg, jira: { ...cfg.jira, token: current.jira.token } }
    logLine('config:set: leeres Token-Feld ignoriert, gespeicherten Token behalten')
  }

  writeJson('config.json', cfg)
  return loadConfig()
})

ipcMain.handle('todos:get', () => readJson('todos.json', []))

ipcMain.handle('todos:set', (_e, todos) => {
  try {
    writeJson('todos.json', todos)
    return { ok: true }
  } catch (err) {
    logLine(`todos:set FEHLER: ${err.code || ''} ${err.message}`)
    return { ok: false, error: String(err.message || err) }
  }
})

// Anordnung der Panels (sichtbar, Reihenfolge, Aufteilung, Zoom). Eigene
// Datei, damit häufige Layout-Änderungen nie die Config umschreiben.
ipcMain.handle('layout:get', () => readJson('layout.json', null))

ipcMain.handle('layout:set', (_e, layout) => {
  try {
    writeJson('layout.json', layout)
    return { ok: true }
  } catch (err) {
    logLine(`layout:set FEHLER: ${err.code || ''} ${err.message}`)
    return { ok: false, error: String(err.message || err) }
  }
})

// Eigener Bearbeitungsstatus pro Ticket – lokal, unabhängig vom Jira-Status.
ipcMain.handle('ticketStatus:get', () => readJson('ticket-status.json', {}))

ipcMain.handle('ticketStatus:set', (_e, statuses) => {
  try {
    writeJson('ticket-status.json', statuses)
    const counts = Object.values(statuses || {})
      .reduce((acc, v) => { acc[v.status || 'ohne'] = (acc[v.status || 'ohne'] || 0) + 1; return acc }, {})
    logLine(`ticketStatus:set gespeichert: ${JSON.stringify(counts)}`)
    return { ok: true }
  } catch (err) {
    // Früher still verschluckt – ein fehlgeschlagener Schreibvorgang war
    // im Fenster nicht zu erkennen.
    logLine(`ticketStatus:set FEHLER: ${err.code || ''} ${err.message}`)
    return { ok: false, error: String(err.message || err) }
  }
})

/* ---------------------------------------------------------- notifications */

// Benachrichtigungen: neue Tickets und neue Kommentare anderer Personen.
// Eigene Datei notifications.json - ticket-status.json bleibt unberührt.
// Der erste Abgleich legt nur die Ausgangslage fest (keine Flut an Meldungen).
const MAX_NOTIFICATIONS = 100
const plainText = (t) => String(t || '').replace(/\{[^}]*\}/g, ' ').replace(/\[~?([^\]|]*)[^\]]*\]/g, '$1').replace(/\s+/g, ' ').trim()
const emptyNotifications = () => ({ initialized: false, seen: {}, items: [] })

async function fetchCommentsFor (cfg, keys) {
  const baseUrl = cfg.jira.baseUrl.replace(/\/+$/, '')
  const out = new Map()
  for (let i = 0; i < keys.length; i += 40) {
    const chunk = keys.slice(i, i + 40)
    const jql = `key in (${chunk.join(',')})`
    const url = `${baseUrl}/rest/api/2/search?jql=${encodeURIComponent(jql)}&maxResults=${chunk.length}&fields=comment`
    const data = JSON.parse(await httpGet(url, { token: cfg.jira.token }))
    for (const issue of data.issues || []) out.set(issue.key, issue.fields?.comment?.comments || [])
  }
  return out
}

async function currentUser (cfg) {
  try {
    const baseUrl = cfg.jira.baseUrl.replace(/\/+$/, '')
    const me = JSON.parse(await httpGet(`${baseUrl}/rest/api/2/myself`, { token: cfg.jira.token }))
    return { name: me.name, key: me.key }
  } catch { return null }
}

async function updateNotifications (cfg, items) {
  const state = readJson('notifications.json', emptyNotifications())
  state.seen = state.seen || {}
  state.items = Array.isArray(state.items) ? state.items : []
  const first = !state.initialized
  const now = new Date().toISOString()
  const add = (n) => {
    if (first) return
    state.items.unshift({ id: `${Date.now()}-${Math.floor(Math.random() * 1e6)}`, read: false, at: now, ...n })
  }

  let comments
  let me
  try {
    me = await currentUser(cfg)
    comments = await fetchCommentsFor(cfg, items.map((i) => i.key).filter((k) => /^[A-Z][A-Z0-9_]*-\d+$/.test(k)))
  } catch (err) {
    logLine(`notifications: Kommentare nicht ladbar: ${err.message}`)
    return
  }

  for (const issue of items) {
    const list = comments.get(issue.key) || []
    const maxId = list.reduce((m, c) => Math.max(m, Number(c.id) || 0), 0)
    const known = state.seen[issue.key]
    if (!known) {
      add({ type: 'ticket', key: issue.key, summary: issue.summary, text: issue.summary })
    } else {
      const fresh = list.filter((c) => Number(c.id) > (known.lastComment || 0))
      for (const c of fresh.reverse()) {
        const a = c.author || {}
        if (me && ((a.name && a.name === me.name) || (a.key && a.key === me.key))) continue
        add({ type: 'comment', key: issue.key, summary: issue.summary, author: a.displayName || '', text: plainText(c.body).slice(0, 160) })
      }
    }
    state.seen[issue.key] = { lastComment: Math.max(maxId, known?.lastComment || 0) }
  }
  state.initialized = true
  state.items = state.items.slice(0, MAX_NOTIFICATIONS)
  writeJson('notifications.json', state)
}

ipcMain.handle('notifications:get', () => readJson('notifications.json', emptyNotifications()).items || [])

ipcMain.handle('notifications:markRead', (_e, id) => {
  const state = readJson('notifications.json', emptyNotifications())
  for (const n of state.items || []) if (!id || n.id === id) n.read = true
  writeJson('notifications.json', state)
  return state.items || []
})

ipcMain.handle('notifications:clear', () => {
  const state = readJson('notifications.json', emptyNotifications())
  state.items = []
  writeJson('notifications.json', state)
  return []
})

// Fehler werden als Wert zurückgegeben, damit ein defektes Panel
// die anderen beiden nicht mit abschiesst.
ipcMain.handle('jira:fetch', async () => {
  try {
    const items = await fetchJira(loadConfig())
    try { await updateNotifications(loadConfig(), items) } catch (err) { logLine(`notifications FEHLER: ${err.message}`) }
    // Schlüssel und Jira-Status mitschreiben: nur so lässt sich später
    // nachvollziehen, welche Tickets die Queue geliefert hat.
    const listing = items.map((i) => `${i.key}=${i.status}`).join(' ')
    logLine(`jira ok (${items.length} Tickets): ${listing}`)
    return { ok: true, items }
  } catch (err) {
    logLine(`jira FEHLER: ${err.message || err}`)
    return { ok: false, error: String(err.message || err) }
  }
})

ipcMain.handle('calendar:fetch', async () => {
  try {
    return { ok: true, ...(await fetchCalendar(loadConfig())) }
  } catch (err) {
    logLine(`kalender FEHLER: ${err.message || err}`)
    return { ok: false, error: String(err.message || err) }
  }
})

const isWebUrl = (url) => /^https?:\/\//i.test(url || '')

// Öffnet im eingestellten Browser (Brave), sonst im Standardbrowser.
function openInBrowser (url) {
  if (!isWebUrl(url)) return
  const browser = resolveBrowser(loadConfig().browser)
  if (browser) {
    try {
      spawn(browser, [url], { detached: true, stdio: 'ignore', windowsHide: false }).unref()
      return
    } catch (err) {
      logLine(`browser "${browser}" konnte nicht gestartet werden: ${err.message} – Standardbrowser`)
    }
  }
  shell.openExternal(url)
}

// Klick auf eine Karte: je nach Einstellung Browser oder App-Fenster.
ipcMain.handle('ticket:open', (_e, { url, key }) => {
  if (loadConfig().openTicketsInBrowser) openInBrowser(url)
  else openTicketWindow(url, key)
})

ipcMain.handle('ticket:openInBrowser', (_e, url) => openInBrowser(url))
ipcMain.handle('ticket:openInWindow', (_e, { url, key }) => openTicketWindow(url, key))

// Rechtsklick auf eine Karte: natives Kontextmenü wie in der macOS-Fassung.
ipcMain.handle('ticket:menu', (event, { url, key }) => {
  const inBrowser = loadConfig().openTicketsInBrowser
  const menu = Menu.buildFromTemplate([
    {
      label: inBrowser ? 'Im Browser öffnen' : 'Im Fenster öffnen',
      click: () => { if (inBrowser) openInBrowser(url); else openTicketWindow(url, key) }
    },
    {
      label: inBrowser ? 'Im Fenster öffnen' : 'Im Browser öffnen',
      click: () => { if (inBrowser) openTicketWindow(url, key); else openInBrowser(url) }
    },
    { type: 'separator' },
    { label: `${key} kopieren`, click: () => clipboard.writeText(key) },
    { label: 'Link kopieren', click: () => clipboard.writeText(url) }
  ])
  menu.popup({ window: BrowserWindow.fromWebContents(event.sender) })
})

ipcMain.handle('data:openFolder', () => shell.openPath(app.getPath('userData')))
ipcMain.handle('data:dir', () => app.getPath('userData'))

ipcMain.handle('autostart:get', () => isAutostartEnabled())

ipcMain.handle('autostart:set', (_e, enabled) => {
  setAutostart(!!enabled)
  return isAutostartEnabled()
})

/* -------------------------------------------------------------- autostart */

// Im Dev-Modus (npm start) zeigt process.execPath auf electron.exe – dann muss
// der Projektpfad als Argument mit, sonst startet Windows nur eine leere Shell.
function loginOptions () {
  const options = { name: 'Dayboard' }
  if (!app.isPackaged) {
    options.path = process.execPath
    options.args = [path.resolve(app.getAppPath())]
  }
  return options
}

const isAutostartEnabled = () => app.getLoginItemSettings(loginOptions()).openAtLogin

function setAutostart (enabled) {
  try {
    app.setLoginItemSettings({ ...loginOptions(), openAtLogin: enabled })
    logLine(`autostart(${enabled}) gesetzt`)
  } catch (err) {
    logLine(`autostart(${enabled}) FEHLER: ${err.message}`)
  }
}

/* ---------------------------------------------------------- ticket window */

// Ein einziges, wiederverwendetes Ticket-Fenster: neue Tickets werden darin
// nachgeladen statt ein weiteres Fenster zu öffnen.
let ticketWindow = null
let ticketWindowKey = null

// Grösse und Position der Ticket-Fenster merken, damit eine einmal gewählte
// Grösse für alle weiteren Tickets gilt.
const TICKET_WINDOW_FILE = 'ticket-window.json'
const MIN_TICKET_SIZE = { width: 480, height: 360 }
const DEFAULT_TICKET_SIZE = { width: 1100, height: 860 }

// Liegt das Fenster noch auf einem angeschlossenen Bildschirm? Nach einem
// Monitorwechsel wäre eine gespeicherte Position sonst ausserhalb des Sichtfelds.
function isOnSomeDisplay (bounds) {
  return screen.getAllDisplays().some((display) => {
    const area = display.workArea
    return bounds.x < area.x + area.width &&
      bounds.x + bounds.width > area.x &&
      bounds.y < area.y + area.height &&
      bounds.y + bounds.height > area.y
  })
}

function loadTicketBounds () {
  const saved = readJson(TICKET_WINDOW_FILE, null)
  if (!saved || !Number.isFinite(saved.width) || !Number.isFinite(saved.height)) {
    return { ...DEFAULT_TICKET_SIZE, maximized: false }
  }

  const bounds = {
    width: Math.max(MIN_TICKET_SIZE.width, Math.round(saved.width)),
    height: Math.max(MIN_TICKET_SIZE.height, Math.round(saved.height)),
    // "zoomed" schreibt die macOS-Fassung – dieselbe Datei soll auf beiden
    // Systemen lesbar bleiben.
    maximized: !!(saved.maximized ?? saved.zoomed)
  }

  if (Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
    const candidate = { width: bounds.width, height: bounds.height, x: Math.round(saved.x), y: Math.round(saved.y) }
    if (isOnSomeDisplay(candidate)) {
      bounds.x = candidate.x
      bounds.y = candidate.y
    }
  }
  return bounds
}

function saveTicketBounds (ticketWin) {
  if (!ticketWin || ticketWin.isDestroyed()) return

  const maximized = ticketWin.isMaximized()
  // Im maximierten Zustand die normale Grösse behalten – sonst würde die
  // Bildschirmgrösse zur neuen Standardgrösse für alle Tickets.
  const box = maximized ? ticketWin.getNormalBounds() : ticketWin.getBounds()

  writeJson(TICKET_WINDOW_FILE, {
    width: box.width,
    height: box.height,
    x: box.x,
    y: box.y,
    maximized
  })
}

// Menüleiste des Ticket-Fensters: der Ausweg in den Browser, falls eine
// Anmeldung im eingebauten Fenster hakt – dazu Zurück und Neu laden.
// Entspricht dem Knopf „Im Browser öffnen“ in der Titelzeile der macOS-Fassung.
function ticketWindowMenu (ticketWin) {
  const contents = () => ticketWin.webContents
  return Menu.buildFromTemplate([
    {
      label: '‹ Zurück',
      click: () => { if (contents().navigationHistory.canGoBack()) contents().navigationHistory.goBack() }
    },
    { label: '↻ Neu laden', click: () => contents().reload() },
    { label: 'Im Browser öffnen', click: () => openInBrowser(contents().getURL()) },
    { label: 'Link kopieren', click: () => clipboard.writeText(contents().getURL()) }
  ])
}

function openTicketWindow (url, key) {
  if (!isWebUrl(url)) return

  if (ticketWindow && !ticketWindow.isDestroyed()) {
    if (ticketWindowKey !== key) {
      // Gleiches Fenster wiederverwenden statt ein neues zu öffnen – Grösse
      // und Position bleiben dadurch automatisch erhalten.
      ticketWindowKey = key
      ticketWindow.setTitle(key)
      ticketWindow.loadURL(url)
    }
    if (ticketWindow.isMinimized()) ticketWindow.restore()
    ticketWindow.focus()
    return
  }

  const stored = loadTicketBounds()
  const placed = Number.isFinite(stored.x) && Number.isFinite(stored.y)

  const ticketWin = new BrowserWindow({
    width: stored.width,
    height: stored.height,
    ...(placed ? { x: stored.x, y: stored.y } : {}),
    minWidth: MIN_TICKET_SIZE.width,
    minHeight: MIN_TICKET_SIZE.height,
    backgroundColor: WINDOW_BG,
    icon: APP_ICON,
    title: key,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Eigene, dauerhafte Session: die Jira-Anmeldung bleibt zwischen
      // Fenstern und Neustarts erhalten, ohne die App-Session zu berühren.
      partition: JIRA_PARTITION
    }
  })

  ticketWin.setMenu(ticketWindowMenu(ticketWin))
  if (stored.maximized) ticketWin.maximize()
  ticketWin.loadURL(url)
  ticketWindow = ticketWin
  ticketWindowKey = key

  // Titel bleibt die Ticket-Nummer, auch wenn die Seite ihren eigenen setzt.
  ticketWin.on('page-title-updated', (event) => event.preventDefault())

  // Beim Ziehen feuern die Ereignisse laufend – nur die Ruhelage speichern.
  let boundsTimer = null
  const rememberBounds = () => {
    clearTimeout(boundsTimer)
    boundsTimer = setTimeout(() => saveTicketBounds(ticketWin), 400)
  }

  for (const event of ['resize', 'move', 'maximize', 'unmaximize']) {
    ticketWin.on(event, rememberBounds)
  }

  // Beim Schliessen sofort sichern – das Fenster existiert hier noch.
  ticketWin.on('close', () => {
    clearTimeout(boundsTimer)
    saveTicketBounds(ticketWin)
  })

  ticketWin.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'Escape') {
      event.preventDefault()
      ticketWin.close()
    }
  })

  // Rechtsklick in der Seite: dieselben Wege wie in der Menüleiste.
  ticketWin.webContents.on('context-menu', (_e, params) => {
    const items = []
    if (isWebUrl(params.linkURL)) {
      items.push(
        { label: 'Link im Browser öffnen', click: () => openInBrowser(params.linkURL) },
        { label: 'Link-Adresse kopieren', click: () => clipboard.writeText(params.linkURL) },
        { type: 'separator' }
      )
    }
    if (params.isEditable) {
      items.push(
        { role: 'cut', label: 'Ausschneiden' },
        { role: 'copy', label: 'Kopieren' },
        { role: 'paste', label: 'Einfügen' },
        { type: 'separator' }
      )
    } else if (params.selectionText) {
      items.push({ role: 'copy', label: 'Kopieren' }, { type: 'separator' })
    }
    items.push(
      {
        label: 'Zurück',
        enabled: ticketWin.webContents.navigationHistory.canGoBack(),
        click: () => ticketWin.webContents.navigationHistory.goBack()
      },
      { label: 'Neu laden', click: () => ticketWin.webContents.reload() },
      { type: 'separator' },
      { label: 'Im Browser öffnen', click: () => openInBrowser(ticketWin.webContents.getURL()) }
    )
    Menu.buildFromTemplate(items).popup({ window: ticketWin })
  })

  // Popups (z. B. SSO-Anmeldung) im selben Kontext lassen, sonst bricht Login ab.
  ticketWin.webContents.setWindowOpenHandler(() => ({
    action: 'allow',
    overrideBrowserWindowOptions: { backgroundColor: WINDOW_BG, autoHideMenuBar: true, title: 'Anmeldung' }
  }))

  // Nach dem Schliessen ist die Anmeldung frisch – sofort sichern.
  ticketWin.on('closed', () => {
    ticketWindow = null
    ticketWindowKey = null
    logCookieState(`nach ${key}`)
    scheduleCookieFlush()
  })
}

function createWindow () {
  win = new BrowserWindow({
    width: 1180,
    height: 820,
    minWidth: 720,
    minHeight: 520,
    backgroundColor: WINDOW_BG,
    icon: APP_ICON,
    show: false,
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: WINDOW_BG, symbolColor: '#8b909a', height: 40 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  Menu.setApplicationMenu(null)
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'))
  win.once('ready-to-show', () => win.show())
  // Kein Seiten-Zoom per Touchpad – gezoomt wird pro Panel (Strg+Mausrad).
  win.webContents.setVisualZoomLevelLimits(1, 1)

  // Externe Links immer im Systembrowser, nie in einem App-Fenster.
  win.webContents.setWindowOpenHandler(({ url }) => {
    openInBrowser(url)
    return { action: 'deny' }
  })
}

// Nur eine Instanz zulassen (wichtig mit Autostart) – ein zweiter Start
// holt stattdessen das bestehende Fenster nach vorn.
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
    }
  })

  app.whenReady().then(() => {
    importLegacyTicketStatusIfNeeded()

    logLine(`START userData=${app.getPath('userData')} name=${app.getName()} ` +
      `tokenLen=${(loadConfig().jira.token || '').length} cwd=${process.cwd()} ` +
      `argv=${JSON.stringify(process.argv.slice(1))}`)

    // Registry-Eintrag mit der gespeicherten Einstellung abgleichen.
    setAutostart(loadConfig().autostart !== false)
    persistJiraLogin()
    logCookieState('beim Start')
    createWindow()
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

// Beenden kurz aufhalten, bis die Cookies auf der Platte sind. Ohne das
// verliert man genau die Anmeldung, die man gerade erst durchgeführt hat.
let quitting = false

app.on('before-quit', (event) => {
  if (quitting) return
  event.preventDefault()
  quitting = true

  let finished = false
  const done = () => {
    if (finished) return
    finished = true
    logLine('beenden: Cookies gesichert')
    app.quit()
  }

  // Nie länger als 3 Sekunden hängen bleiben.
  const timeout = setTimeout(done, 3000)
  jiraSession().cookies.flushStore()
    .catch((err) => logLine(`beenden: flush FEHLER: ${err.message}`))
    .then(() => { clearTimeout(timeout); done() })
})
