// Verbindung zum C#-Host (WebView2). Jede Funktion schickt { id, method, args }
// und wartet auf { id, ok, result | error }. Ereignisse vom Host kommen als
// { event, data } und gehen an die mit on() registrierten Empfänger.
//
// Jede Anfrage hat ein Zeitlimit: Antwortet der Host nicht (hängt in Outlook,
// Antwort beim Neuladen verloren), wird sie abgewiesen statt ewig zu warten.

import { t } from './i18n.js'

const webview = window.chrome?.webview
// Länger als der längste Abruf im Host (Outlook bis 90 s, Jira mehrere Anfragen à 45 s).
const TIMEOUT_MS = 180_000
const pending = new Map()
const listeners = new Map()
let seq = 0

if (webview) {
  webview.addEventListener('message', (e) => receive(e.data))
}

function receive (message) {
  if (!message) return
  if (message.event) {
    for (const fn of listeners.get(message.event) || []) fn(message.data)
    return
  }
  const waiting = pending.get(message.id)
  if (!waiting) return
  pending.delete(message.id)
  clearTimeout(waiting.timer)
  if (message.ok) waiting.resolve(message.result)
  else waiting.reject(new Error(message.error || t('Unbekannter Fehler')))
}

const call = (method, ...args) => send(TIMEOUT_MS, method, args)
// Die lokale KI lädt beim ersten Mal das Modell (je nach PC bis zu ein paar Minuten).
const callAi = (method, ...args) => send(10 * 60_000, method, args)

function send (timeoutMs, method, args, files) {
  if (!webview) return Promise.reject(new Error(t('Kein Host')))
  return new Promise((resolve, reject) => {
    const id = ++seq
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error(t('Keine Antwort vom Host ({method})', { method })))
    }, timeoutMs)
    pending.set(id, { resolve, reject, timer })
    // Mit Dateien: Der Host sieht dann ihren Pfad (hineingezogene Dateien und Ordner).
    try {
      if (files?.length && webview.postMessageWithAdditionalObjects) webview.postMessageWithAdditionalObjects({ id, method, args }, files)
      else webview.postMessage({ id, method, args })
    } catch (err) {
      clearTimeout(timer)
      pending.delete(id)
      reject(err)
    }
  })
}

/** Ereignis vom Host abonnieren (z. B. 'update.ready', 'window.state'). */
export function on (event, fn) {
  if (!listeners.has(event)) listeners.set(event, [])
  listeners.get(event).push(fn)
}

export const api = {
  getConfig: () => call('config.get'),
  setConfig: (cfg) => call('config.set', cfg),
  getTodos: () => call('todos.get'),
  setTodos: (todos) => call('todos.set', todos),
  getTicketStatus: () => call('ticketStatus.get'),
  setTicketStatus: (statuses) => call('ticketStatus.set', statuses),
  fetchJira: () => call('jira.fetch'),
  fetchCalendar: () => call('calendar.fetch'),
  fetchCalendarRange: (from, to) => call('calendar.range', from.toISOString(), to.toISOString()),
  // Team-Sync (Core/TeamSync.cs); changes = [{ name, value }], value null = gelöscht.
  teamOpen: () => call('sync.open'),
  teamExchange: (changes) => call('sync.exchange', changes),
  teamJoin: (url, code) => call('sync.join', url, code),
  teamInvite: (kind) => call('sync.invite', kind),
  teamRemoveUser: (user) => call('sync.removeUser', user),
  teamLeave: () => call('sync.leave'),
  // Firmenprofil: vom Server holen, veröffentlichen (Admins), zuletzt übernommenen Stand lesen und merken.
  company: () => call('sync.company'),
  companyPublish: (rev, profile) => call('sync.companyPublish', rev, profile),
  companyApplied: () => call('sync.companyApplied'),
  companyRemember: (applied) => call('sync.companyRemember', applied),
  backupConfig: () => call('sync.backupConfig'),
  // Meine Einstellungen im privaten Profil (my-profile.js)
  mine: () => call('sync.mine'), // { rev, settings }
  mineSave: (rev, settings) => call('sync.mineSave', rev, settings), // { saved, rev }
  mineApplied: () => call('sync.mineApplied'),
  mineRemember: (applied) => call('sync.mineRemember', applied),
  companyPrompts: (all) => call('sync.companyPrompts', !!all), // eigene Fassungen fallen weg, wo die Firma eine vorgibt; all: überall
  ticketsMe: () => call('tickets.me'),
  getDesktop: () => call('desktop.get'),
  setDesktop: (desktop) => call('desktop.set', desktop),
  fetchWeekly: () => call('jira.weekly'),
  testJira: (url, token) => call('jira.test', url, token),
  testCalendar: (source, url) => call('calendar.test', source, url),
  ticketsList: (mode, query, keys) => call('tickets.list', mode, query || '', keys || []),
  // Eintritte (Core/Onboarding.cs), beides nur lesend: Stand der Konten im AD samt Home-Freigabe, und wem Nummern gehören.
  onboardingCheck: (accounts, what) => call('tickets.onboardingCheck', accounts, what),
  // Excel-Tabelle der Eintritte: lesen und Vorschau an einer Kopie; schreiben nur das Bestätigte, nur in leere Zellen (Core/OnboardingTableWriter.cs).
  onboardingTable: () => call('tickets.onboardingTable'),
  onboardingTableColumns: (param) => call('tickets.onboardingTableColumns', param),
  onboardingTablePreview: (person) => call('tickets.onboardingTablePreview', person),
  onboardingTableWrite: (person, plan) => call('tickets.onboardingTableWrite', person, plan),
  phoneCheck: (numbers) => call('tickets.phoneCheck', numbers),
  ticketDetail: (key) => call('tickets.detail', key),
  ticketApprovals: (keys) => call('tickets.approvals', keys),
  ticketImage: (url) => call('tickets.image', url),
  ticketUsers: (key, query) => call('tickets.users', key, query),
  ticketComment: (key, body, isPublic) => call('tickets.comment', key, body, !!isPublic),
  ticketMentions: (key, text) => call('tickets.mentions', key, text),
  ticketsLearn: () => call('tickets.learn'),
  ticketsResolved: (keys) => call('tickets.resolved', keys),
  aiState: () => call('ai.state'),
  aiPrompts: () => call('ai.prompts'), // { prompts: [{ id, text, default, hub, company, custom … }] }
  aiPromptSet: (id, text) => call('ai.promptSet', id, text),
  aiImprove: (text) => callAi('ai.improve', text),
  aiReply: (ticket) => callAi('ai.reply', ticket),
  aiStatus: (key, hints) => callAi('ai.status', key, hints || {}),
  // Lange Antworten (mit Denken, auf der CPU) dürfen dauern.
  aiPickPaths: (kind) => send(30 * 60_000, 'ai.pickPaths', [kind]),
  aiDroppedPaths: (files) => send(TIMEOUT_MS, 'ai.droppedPaths', [], files),
  aiTicketModel: (target) => call('ai.ticketModel', target),
  aiClaudeRefresh: () => send(60_000, 'ai.claudeRefresh', []),
  aiClaudeLogin: () => call('ai.claudeLogin'),
  aiClaudeLogout: () => send(60_000, 'ai.claudeLogout', []),
  aiClaudeTest: () => send(120_000, 'ai.claudeTest', []),
  aiClaudeKeySave: (key) => call('ai.claudeKeySave', key),
  aiClaudeKeyRemove: () => call('ai.claudeKeyRemove'),
  aiWebKeySave: (key) => call('ai.webKeySave', key),
  aiWebKeyRemove: () => call('ai.webKeyRemove'),
  aiWebOpen: (url) => call('ai.webOpen', url),
  aiSetContext: (tokens) => call('ai.setContext', tokens),
  aiSetOptions: (options) => call('ai.setOptions', options),
  aiUnload: () => call('ai.unload'),
  aiSetEngine: (id) => call('ai.setEngine', id),
  aiStrataOptions: (options) => call('ai.strataOptions', options),
  aiStrataStart: () => call('ai.strataStart'),
  aiStrataStop: () => call('ai.strataStop'),
  aiStrataCancel: () => call('ai.strataCancel'),
  aiStrataDetect: () => call('ai.strataDetect'),
  aiStrataTest: () => callAi('ai.strataTest'),
  aiHfSearch: (query) => call('ai.hfSearch', query),
  aiHfFiles: (repo) => call('ai.hfFiles', repo),
  // Ticket-KI: lokal oder Claude, nach aussen nur lesend (Core/TicketAi.cs).
  ticketAiChat: (id, messages, options) => send(30 * 60_000, 'ticketai.chat', [id, messages, options || {}]),
  ticketAiStop: () => call('ticketai.stop'),
  ticketAiConfirm: (id, edits) => send(10 * 60_000, 'ticketai.confirm', [id, edits || {}]),
  ticketAiDecline: (id) => call('ticketai.decline', id),
  ticketAiBridgePrompt: (messages, options) => call('ticketai.bridgePrompt', messages, options || {}),
  ticketAiBridgeAnswer: (answer, question, options) => call('ticketai.bridgeAnswer', answer, question, options || {}),
  ticketAiSummary: (key) => callAi('ticketai.summary', key),
  ticketAiNote: (key) => callAi('ticketai.note', key),
  ticketAiIsNotebook: (key) => callAi('ticketai.isNotebook', key),
  ticketAiTasks: (input) => callAi('ticketai.tasks', input),
  ticketAiChatList: () => call('ticketai.chatList'),
  ticketAiChatGet: (id) => call('ticketai.chatGet', id),
  ticketAiChatSave: (chat) => call('ticketai.chatSave', chat),
  ticketAiChatDelete: (id) => call('ticketai.chatDelete', id),
  ticketAiKnowledge: () => call('ticketai.knowledge'),
  ticketAiVaultOpen: (which) => call('ticketai.vaultOpen', which || ''),
  ticketAiVaultFolders: (path) => call('ticketai.vaultFolders', path || ''), // { folders: [{ name, notes }], ai, loose, solved }
  pickFolder: () => call('ai.pickFolder'), // Pfad oder ''
  // Verläufe der Tickets im Vault (AI\tickets): issues = [{ key, stamp }], gelesen wird nur Geändertes.
  ticketAiArchive: (issues) => send(10 * 60_000, 'ticketai.archive', [issues]),
  ticketAiExplain: (key, question, answer) => call('ticketai.explain', key, question, answer),
  ticketAiRemember: (text) => call('ticketai.remember', text),
  ticketAiSync: () => call('ticketai.sync'),
  ticketAiSyncCancel: () => call('ticketai.syncCancel'),
  ticketAiForget: () => call('ticketai.forget'),
  ticketAiTest: (url, token) => call('ticketai.test', url, token),
  aiDownload: (link) => call('ai.download', link),
  aiSetup: () => call('ai.setup'),
  aiCancel: () => call('ai.cancel'),
  aiSelect: (path) => call('ai.select', path),
  aiRemove: (path) => call('ai.remove', path),
  aiPickFile: () => call('ai.pickFile'),
  aiOpenFolder: () => call('ai.openFolder'),
  openTicket: (url, key) => call('ticket.open', url, key),
  openInBrowser: (url) => call('ticket.openInBrowser', url),
  composeMail: (to, subject, body) => call('mail.compose', to, subject, body),
  copy: (text) => call('clipboard.write', text),
  openDataFolder: () => call('data.openFolder'),
  getDataDir: () => call('data.dir'),
  getNotifications: () => call('notifications.get'),
  markNotificationsRead: (id) => call('notifications.markRead', id || ''),
  clearNotifications: () => call('notifications.clear'),
  getAutostart: () => call('autostart.get'),
  setAutostart: (enabled) => call('autostart.set', !!enabled),
  appInfo: () => call('app.info'),
  getSeenVersion: () => call('app.seenVersion.get'),
  setSeenVersion: (v) => call('app.seenVersion.set', v),
  checkUpdate: () => call('update.check'),
  applyUpdate: () => call('update.apply'),
  minimize: () => call('window.minimize'),
  toggleMaximize: () => call('window.toggleMaximize'),
  isMaximized: () => call('window.isMaximized'),
  close: () => call('window.close'),
  setGlass: (on) => call('window.setGlass', !!on),
  setBrand: (title, icon) => call('window.setBrand', title, icon),
  startResize: (edge) => call('window.startResize', edge),
  // Fokus-Modus: Fenster randlos über den ganzen Bildschirm, Alt+Tab wechselt im HUB.
  // Ereignisse: 'focus.switch' {dir}, 'focus.commit', 'focus.cancel', 'focus.exited'.
  setFocusMode: (on) => call('window.focusMode', !!on),
  isFocusMode: () => call('window.isFocusMode'),
  // HUB-Endpunkte (Core/HubEndpoints.cs): Liste, Lesen aus Code, Automation mit KI, Code schreiben lassen, Meldung.
  hubEndpoints: () => call('hubapi.endpoints'),
  hubRead: (read) => call('hubapi.read', read),
  hubAutomation: (key, instruction, event) => send(10 * 60_000, 'hubapi.automation', [key, instruction, event]),
  hubWriteCode: (description, context) => callAi('hubapi.writeCode', description, context || {}),
  hubNotify: (text, key) => call('hubapi.notify', text, key || ''),
  log: (text) => call('log', String(text))
}
