// Einstellungen → KI mit drei Teilen: Modelle (Stand, Liste, Hugging Face), Laufzeit (Engine,
// Speicher, Kontext) und Prompts. Die Zugänge (Claude, Cloud-Anbieter, Websuche) baut dieselbe
// Datei auf, sie stehen aber unter Einstellungen → Verbindungen.
// Alles hier wirkt sofort (wie ein Knopf), nicht erst mit „Speichern“ – darum
// haben die Felder keine id und zählen nicht als ungespeicherte Änderung.

import { api, on } from './api.js'
import { el, relativeTime } from './util.js'
import { hint, card, select } from './settings-parts.js'
import { CLAUDE_LEVELS } from './chat-composer.js'
import { initSegmented } from './segmented.js'

let box = null // Inhalt der Seite, solange sie aufgebaut ist
let connBox = null // Zugänge auf der Seite „Verbindungen“
let promptsBox = null // Teil „Prompts“: baut sich nur einmal auf, damit Entwürfe stehen bleiben
let aiTab = 'models'
let message = null // { text, problem, where } – Rückmeldung zur letzten Aktion; where: Karte, in der sie steht

on('ai.state', (ai) => { if (box?.isConnected) render(ai) })

const tokens = (n) => Number(n || 0).toLocaleString('de-CH')

const gb = (bytes) => bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`

const AI_TABS = [['models', 'Modelle'], ['runtime', 'Laufzeit'], ['prompts', 'Prompts']]

function showAiTab (id, tabs) {
  aiTab = id
  for (const btn of tabs.querySelectorAll('button')) btn.classList.toggle('active', btn.dataset.tab === id)
  box.hidden = id === 'prompts'
  promptsBox.hidden = id !== 'prompts'
  if (id !== 'prompts') redraw()
}

/** Die Zugänge in page aufbauen (Seite „Verbindungen“). Vor renderAiPage aufrufen. */
export function renderAiConnections (page) {
  connBox = el('div', 'ai-settings ai-conn')
  page.appendChild(connBox)
}

/** Baut die Seite in page auf und holt den aktuellen Stand. */
export function renderAiPage (page) {
  const tabs = el('div', 'ai-tabs')
  tabs.setAttribute('role', 'tablist')
  for (const [id, label] of AI_TABS) {
    const btn = el('button', null, label)
    btn.type = 'button'
    btn.dataset.tab = id
    btn.addEventListener('click', () => showAiTab(id, tabs))
    tabs.appendChild(btn)
  }
  box = el('div', 'ai-settings')
  promptsBox = el('div', 'ai-settings ai-prompts')
  page.append(tabs, box, promptsBox)
  initSegmented(tabs)
  showAiTab(aiTab, tabs)
  loadPrompts()
  refresh()
  api.aiClaudeRefresh().catch(() => {}) // Anmeldung frisch abfragen; der neue Stand kommt als ai.state
}

/** Eingabefeld der Seite oder der Zugänge. */
const keep = (key) => box?.querySelector(`[data-keep="${key}"]`) || connBox?.querySelector(`[data-keep="${key}"]`)

const messageNode = (where) => (message && message.where === where ? el('p', `ai-message${message.problem ? ' problem' : ''}`, message.text) : null)

async function refresh () {
  try {
    render(await api.aiState())
  } catch (err) {
    box.replaceChildren(el('div', 'error', `KI-Stand nicht lesbar: ${err.message}`))
  }
}

async function act (fn, done, where = '') {
  message = null
  try {
    const res = await fn()
    if (res && res.ok === false && res.error) throw new Error(res.error)
    if (done) message = { text: done, problem: false, where }
  } catch (err) {
    message = { text: err.message, problem: true, where }
    api.log(`ki einstellungen FEHLER: ${err.message}`)
  }
  await refresh()
}

function button (label, className, onClick) {
  const btn = el('button', `btn ${className}`, label)
  btn.type = 'button'
  btn.addEventListener('click', onClick)
  return btn
}

let shape = '' // alles ausser dem Fortschritt – ändert sich nur der, wird nicht neu aufgebaut

let lastAi = null

/** Neu aufbauen ohne neuen Stand vom Host (Suche, Auswahl im Formular). */
function redraw () {
  shape = ''
  if (lastAi && box?.isConnected) render(lastAi)
}

/** Eingaben mit data-keep überstehen den Neuaufbau (samt Fokus). */
function keepInputs () {
  const inputs = () => [box, connBox].flatMap((root) => (root ? [...root.querySelectorAll('[data-keep]')] : []))
  const values = new Map(inputs().map((n) => [n.dataset.keep, n.value]))
  const focused = document.activeElement?.dataset?.keep
  return () => {
    for (const input of inputs()) {
      if (values.has(input.dataset.keep)) input.value = values.get(input.dataset.keep)
    }
    if (focused) keep(focused)?.focus()
  }
}

function render (ai) {
  lastAi = ai
  // Fortschritt (Download, Strata) und freier Platz ändern sich laufend: nur Balken und Text nachführen, nicht neu aufbauen.
  const strata = ai.strata && { ...ai.strata, percent: null, phase: '', freeDiskGB: 0 }
  const next = JSON.stringify({ ...ai, strata, download: ai.download && { label: ai.download.label, total: ai.download.total }, message, strataTest, aiTab })
  if (next === shape) {
    if (ai.download && box.querySelector('.ai-progress:not(.ai-strata-progress)')) {
      updateProgress(ai.download)
      return
    }
    if (ai.strata?.starting && box.querySelector('.ai-strata-progress')) {
      updateStrataProgress(ai.strata)
      return
    }
    // Der Fortschritt steht unter „Modelle“; sonst gibt es nichts nachzuführen.
    if (aiTab !== 'models') return
  }
  shape = next
  const restore = keepInputs()
  const ctxInput = box.querySelector('.ai-ctx')
  const typedCtx = ctxInput && ctxInput.value !== String(ctxInput.dataset.saved) ? ctxInput.value : null
  const ctxFocused = document.activeElement === ctxInput

  const strataMode = ai.engine === 'strata'
  const parts = []
  if (aiTab === 'runtime') {
    parts.push(el('div', 'look-label', 'Engine'), engineCard(ai), el('div', 'look-label', 'Speicher'), memoryCard(ai))
    if (!strataMode) parts.push(el('div', 'look-label', 'Kontext'), contextCard(ai, typedCtx))
  } else if (strataMode) {
    parts.push(
      el('div', 'look-label', 'Stand'), strataStatusCard(ai),
      el('div', 'look-label', 'Strata'), strataCard(ai),
      el('div', 'look-label', 'Claude für Tickets'), card(claudeModelList(ai)),
      hint('Eigene GGUF-Modelle laufen mit llama.cpp – Engine unter „Laufzeit“ umstellen.'))
  } else {
    parts.push(
      el('div', 'look-label', 'Stand'), statusCard(ai),
      el('div', 'look-label', 'Modelle'), modelsCard(ai),
      el('div', 'look-label', 'Modell von Hugging Face'), searchCard(ai))
  }
  connBox?.replaceChildren(
    el('div', 'look-label', 'Claude'), claudeCard(ai),
    el('div', 'look-label', 'Cloud-Anbieter (für den KI-Chat)'), providersCard(ai),
    el('div', 'look-label', 'Websuche für lokale Modelle'), webCard(ai))
  box.replaceChildren(...[messageNode('')].filter(Boolean), ...parts,
    hint(`Lokale Modelle laufen vollständig auf diesem PC – Texte verlassen den Rechner nicht, ausser du schaltest im KI-Chat „Web“ ein. Das Modell wird bei der ersten Nutzung geladen${ai.idleMinutes ? ` und nach ${ai.idleMinutes} Minuten ohne Nutzung wieder aus dem Speicher entfernt` : ' und bleibt geladen, bis du es entlädst oder den HUB beendest'}.`))
  restore()
  if (ctxFocused) box.querySelector('.ai-ctx')?.focus()
}

const IDLE_CHOICES = [[2, 'nach 2 Minuten'], [5, 'nach 5 Minuten'], [15, 'nach 15 Minuten'], [30, 'nach 30 Minuten'], [60, 'nach 1 Stunde'], [0, 'nie (bleibt geladen)']]

const mb = (mib) => mib >= 1024 ? `${(mib / 1024).toFixed(1)} GB` : `${Math.round(mib)} MB`

/** Wann das Modell den Speicher wieder freigibt, und wo es gerade liegt. */
function memoryCard (ai) {
  const choices = IDLE_CHOICES.some(([v]) => v === ai.idleMinutes) ? IDLE_CHOICES : [...IDLE_CHOICES, [ai.idleMinutes, `nach ${ai.idleMinutes} Minuten`]]
  const pick = select('ai-idle', choices, ai.idleMinutes)
  // Wirkt sofort – ohne id zählt es nicht als ungespeicherte Änderung der Seite.
  const native = pick.querySelector('select')
  native.removeAttribute('id')
  native.addEventListener('change', () => {
    const minutes = Number(native.value)
    act(() => api.aiSetOptions({ idle: minutes }), minutes ? `Wird nach ${minutes} Min. ohne Nutzung entladen.` : 'Bleibt geladen, bis du es entlädst.')
  })
  const field = el('div', 'field ai-link-field')
  field.appendChild(pick)
  const row = el('div', 'ai-link-row')
  row.append(el('span', 'ai-muted ai-idle-label', 'Entladen ohne Nutzung'), field)
  if (ai.loaded) row.appendChild(button('Jetzt entladen', 'btn-ghost', () => act(api.aiUnload, 'Entladen – Speicher ist wieder frei.')))

  const node = card(row)
  const m = ai.memory
  if (m) {
    const parts = []
    if (m.layersTotal) parts.push(`${m.layers}/${m.layersTotal} Schichten auf der Grafikkarte`)
    parts.push(`Grafikspeicher ${mb(m.gpuMiB)}`, `Arbeitsspeicher ${mb(m.ramMiB)}`)
    if (m.kvMiB) parts.push(`Kontext-Cache ${mb(m.kvMiB)}`)
    const line = el('div', 'ai-status ai-memory')
    line.append(el('b', null, m.gpu || 'Prozessor'), el('span', 'ai-muted', parts.join(' · ')))
    node.appendChild(line)
  }
  return node
}

/** Kontext: automatisch (Maximum des Modells, begrenzt durch den Speicher) oder ein eigener Wert. */
function contextCard (ai, typed) {
  const max = ai.model.maxCtx || 0
  const line = el('div', 'ai-status')
  line.append(el('b', null, ai.ctx ? `${tokens(ai.ctx)} Tokens` : 'Automatisch'))
  const facts = []
  if (max) facts.push(`Modell kann bis ${tokens(max)} Tokens`)
  if (ai.loaded && ai.loadedCtx) facts.push(`geladen mit ${tokens(ai.loadedCtx)}`)
  if (facts.length) line.appendChild(el('span', 'ai-muted', facts.join(' · ')))

  const input = el('input', 'ai-ctx')
  input.type = 'number'
  input.min = '512'
  input.step = '1024'
  if (max) input.max = String(max)
  input.placeholder = max ? `automatisch (${tokens(max)})` : 'automatisch'
  input.dataset.saved = ai.ctx ? String(ai.ctx) : ''
  input.value = typed ?? input.dataset.saved
  input.setAttribute('aria-label', 'Kontext in Tokens')
  const apply = button('Übernehmen', 'btn-primary', () => {
    const value = Math.round(Number(input.value) || 0)
    act(() => api.aiSetContext(value), value ? `Kontext auf ${tokens(value)} Tokens gesetzt.` : 'Kontext automatisch.')
  })
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); apply.click() } })
  const field = el('div', 'field ai-link-field')
  field.appendChild(input)
  const row = el('div', 'ai-link-row')
  row.append(field, apply)
  if (ai.ctx) row.appendChild(button('Automatisch', 'btn-ghost', () => act(() => api.aiSetContext(0), 'Kontext automatisch.')))

  const node = card(line, row)
  if (ai.ctx && max && ai.ctx > max) node.appendChild(el('p', 'ai-message problem', `Mehr als das Modell kann (${tokens(max)}) – längere Chats werden unzuverlässig.`))
  node.appendChild(hint('Automatisch nimmt das Maximum des Modells. Reicht der Speicher dafür nicht, wird der Kontext so weit verkleinert, bis es passt. Ein eigener Wert gilt genau – passt er nicht auf die Grafikkarte, läuft ein Teil im Arbeitsspeicher (langsamer). Ein geladenes Modell startet beim nächsten Senden neu.'))
  return node
}

function statusCard (ai) {
  const node = card()
  const line = el('div', 'ai-status')
  let text
  if (ai.download) text = 'Wird heruntergeladen …'
  else if (!ai.runtimeReady || !ai.model.exists) text = 'Noch nicht eingerichtet'
  else if (ai.busy) text = 'Arbeitet gerade'
  else if (ai.loaded) text = ai.idleMinutes ? `Geladen – wird nach ${ai.idleMinutes} Min. ohne Nutzung entladen` : 'Geladen – bleibt geladen'
  else text = 'Bereit – lädt bei der ersten Nutzung'
  line.append(el('span', `ai-dot${ai.loaded ? ' on' : ''}`), el('b', null, ai.model.name || '–'), el('span', 'ai-muted', text))
  node.appendChild(line)

  if (ai.download) {
    const bar = el('div', 'ai-progress')
    bar.appendChild(el('span'))
    const row = el('div', 'ai-progress-row')
    row.append(
      el('span', null, ai.download.label),
      el('span', 'ai-muted ai-amount'),
      button('Abbrechen', 'btn-ghost', () => act(api.aiCancel, 'Abgebrochen – beim nächsten Start geht es weiter.')))
    node.append(bar, row)
    queueMicrotask(() => updateProgress(ai.download))
  } else if (!ai.runtimeReady || (!ai.model.exists && ai.model.isDefault)) {
    const row = el('div', 'ai-progress-row')
    row.append(el('span', 'ai-muted', 'Laufzeit und Modell fehlen noch.'), button('Jetzt herunterladen', 'btn-primary', () => act(api.aiSetup)))
    node.appendChild(row)
  }
  if (ai.error && !ai.download) node.appendChild(el('p', 'ai-message problem', `Letzter Download fehlgeschlagen: ${ai.error}`))
  return node
}

function updateProgress (d) {
  const pct = d.total ? Math.floor(d.received * 100 / d.total) : 0
  const fill = box.querySelector('.ai-progress:not(.ai-strata-progress) > span')
  if (fill) fill.style.width = `${pct}%`
  const amount = box.querySelector('.ai-amount')
  if (amount) amount.textContent = d.total ? `${gb(d.received)} von ${gb(d.total)} · ${pct} %` : ''
}

/** Auswahl, die sofort wirkt – ohne id zählt sie nicht als ungespeicherte Änderung der Seite. */
function thinkRow (id, label, choices, value, apply) {
  const pick = select(id, choices, value)
  const native = pick.querySelector('select')
  native.removeAttribute('id')
  native.setAttribute('aria-label', label)
  native.addEventListener('change', () => apply(native.value))
  const field = el('div', 'field ai-link-field')
  field.appendChild(pick)
  const row = el('div', 'ai-link-row')
  row.append(el('span', 'ai-muted ai-idle-label', label), field)
  return row
}

/** Claude als Modell für die Ticket-KI und alle Ticket-Funktionen. */
function claudeModelList (ai) {
  const list = el('div', 'ai-models')
  for (const m of ai.claude?.models || []) {
    const active = ai.ticketClaude?.id === m.id
    const row = el('div', `ai-model${active ? ' active' : ''}`)
    const name = el('div', 'ai-model-name')
    const title = el('b', null, m.name)
    if (m.problem) title.appendChild(el('span', 'ai-model-problem', ' !'))
    name.append(title, el('span', m.problem ? 'ai-model-problem-text' : 'ai-muted', m.problem || 'Immer die neueste Version · für Ticket-KI und Ticket-Funktionen'))
    row.appendChild(name)
    if (active) row.appendChild(el('span', 'ai-badge', 'Aktiv'))
    else {
      const use = button('Verwenden', 'btn-ghost', () => act(() => api.aiTicketModel(m.id), `${m.name} gilt jetzt für Ticket-KI und Ticket-Funktionen. Ihre Texte gehen an Anthropic.`))
      use.disabled = !!m.problem
      if (m.problem) use.title = 'Zuerst unter Einstellungen → Verbindungen bei „Claude“ einrichten'
      row.appendChild(use)
    }
    list.appendChild(row)
  }
  return list
}

function modelsCard (ai) {
  const list = el('div', 'ai-models')
  if (!ai.models.length) list.appendChild(el('p', 'ai-muted', 'Noch kein Modell vorhanden.'))
  for (const m of ai.models) {
    // Ist Claude gewählt, antwortet bei Tickets nicht dieses Modell: Es darf dann nicht „Aktiv“ heissen.
    const active = m.active && !ai.ticketClaude
    const row = el('div', `ai-model${active ? ' active' : ''}`)
    const name = el('div', 'ai-model-name')
    name.append(el('b', null, m.name),
      el('span', 'ai-muted', m.exists ? `${gb(m.size)}${m.managed ? '' : ` · ${m.path}`}` : `fehlt · ${m.path}`))
    row.appendChild(name)
    if (active) row.appendChild(el('span', 'ai-badge', 'Aktiv'))
    else if (m.exists) {
      row.appendChild(button('Verwenden', 'btn-ghost', () => act(async () => {
        const cleared = ai.ticketClaude ? await api.aiTicketModel('') : null
        return cleared?.ok === false ? cleared : api.aiSelect(m.path)
      })))
    }

    // Entfernen in zwei Schritten: heruntergeladene Modelle werden gelöscht, eigene Dateien nur vergessen.
    const remove = button(m.managed ? 'Löschen' : 'Entfernen', 'btn-ghost ai-remove', () => {
      if (!remove.classList.contains('confirm')) {
        remove.classList.add('confirm')
        remove.textContent = m.managed ? 'Wirklich löschen?' : 'Aus der Liste?'
        return
      }
      act(() => api.aiRemove(m.path), m.managed ? `${m.name} gelöscht.` : `${m.name} aus der Liste entfernt (Datei bleibt).`)
    })
    remove.title = m.managed ? 'Heruntergeladene Datei löschen' : 'Nur aus der Liste nehmen – die Datei bleibt, wo sie ist'
    row.appendChild(remove)
    list.appendChild(row)
  }
  const actions = el('div', 'ai-actions')
  actions.append(
    button('Eigene .gguf-Datei wählen …', 'btn-ghost', () => act(api.aiPickFile)),
    button('Ordner öffnen', 'btn-ghost', () => api.aiOpenFolder()))
  const localThink = thinkRow('ai-ticket-think', 'Denken bei Ticket-Funktionen', [['auto', 'Automatisch'], ['on', 'An'], ['off', 'Aus']], ai.ticketThink,
    (value) => act(() => api.aiSetOptions({ ticketThink: value }), 'Gilt ab der nächsten Ticket-Funktion mit einem lokalen Modell.'))
  const claudeThink = thinkRow('ai-ticket-effort', 'Denkstufe bei Ticket-Funktionen', CLAUDE_LEVELS, ai.ticketEffort,
    (value) => act(() => api.aiSetOptions({ ticketEffort: value }), 'Gilt ab der nächsten Ticket-Funktion mit Claude. Höhere Stufen dauern länger und verbrauchen mehr.'))
  return card(el('div', 'ai-sub', 'Lokale Modelle'), list, localThink, actions, el('div', 'ai-sub', 'Claude'), claudeModelList(ai), claudeThink)
}

/* ----------------------------------------------------------------- strata */

let strataTest = null // { busy, text, problem } – Ergebnis von „Verbindung testen“

/** Welche lokale Engine antwortet: llama.cpp (Standard) oder Strata. Wirkt sofort. */
function engineCard (ai) {
  const pick = select('ai-engine', [['llama', 'llama.cpp (Standard)'], ['strata', 'Strata (grosse MoE-Modelle)']], ai.engine || 'llama')
  const native = pick.querySelector('select')
  native.removeAttribute('id')
  native.addEventListener('change', () => {
    const id = native.value
    act(() => api.aiSetEngine(id), id === 'strata' ? 'Strata ist die aktive Engine.' : 'llama.cpp ist die aktive Engine.')
  })
  const field = el('div', 'field ai-link-field')
  field.appendChild(pick)
  const row = el('div', 'ai-link-row ai-engine-row')
  row.append(el('span', 'ai-muted ai-idle-label', 'Lokale Engine'), field)
  return card(row, hint('Strata ist ein eigenes Programm für sehr grosse Modelle (Qwen3.8-Flash-Next) auf Grafikkarten mit 12 GB. Es braucht viel Arbeitsspeicher und rund 70 GB Platz. Es läuft immer nur eine Engine.'))
}

function strataStatusCard (ai) {
  const s = ai.strata
  const node = card()
  const line = el('div', 'ai-status')
  let text
  if (!s.found) text = 'Nicht installiert'
  else if (s.starting) text = ai.model.exists ? 'Startet …' : 'Wird eingerichtet …'
  else if (ai.busy) text = 'Arbeitet gerade'
  else if (s.running) text = ai.idleMinutes ? `Läuft – wird nach ${ai.idleMinutes} Min. ohne Nutzung beendet` : 'Läuft – bleibt geladen'
  else if (ai.model.exists) text = 'Bereit – startet bei der ersten Nutzung'
  else text = 'Noch nicht eingerichtet'
  line.append(el('span', `ai-dot${s.running ? ' on' : ''}`), el('b', null, ai.model.name || '–'), el('span', 'ai-muted', text))
  node.appendChild(line)
  if (s.starting) {
    const bar = el('div', 'ai-progress ai-strata-progress')
    bar.appendChild(el('span'))
    const row = el('div', 'ai-progress-row')
    row.append(
      el('span', 'ai-strata-phase', s.phase || 'Vorbereiten …'),
      el('span', 'ai-muted ai-strata-amount'),
      button('Abbrechen', 'btn-ghost', () => act(api.aiStrataCancel, 'Abgebrochen.')))
    node.append(bar, row)
    queueMicrotask(() => updateStrataProgress(s))
  }
  if (s.error && !s.starting) node.appendChild(el('p', 'ai-message problem', s.error))
  return node
}

function updateStrataProgress (s) {
  const fill = box.querySelector('.ai-strata-progress > span')
  if (fill) fill.style.width = `${s.percent ?? 0}%`
  const phase = box.querySelector('.ai-strata-phase')
  if (phase) phase.textContent = s.phase || 'Vorbereiten …'
  const amount = box.querySelector('.ai-strata-amount')
  if (amount) amount.textContent = s.percent != null ? `${s.percent} %` : ''
}

function strataCard (ai) {
  const s = ai.strata
  if (!s.found) {
    const cmd = el('code', 'ai-strata-cmd', s.installCommand)
    const exeInput = el('input', 'ai-link')
    exeInput.type = 'text'
    exeInput.dataset.keep = 'strata-exe'
    exeInput.placeholder = 'Pfad zu strata.exe (nur wenn die Suche nichts findet)'
    exeInput.setAttribute('aria-label', 'Pfad zu strata.exe')
    const apply = button('Übernehmen', 'btn-ghost', () => {
      if (!exeInput.value.trim()) return exeInput.focus()
      act(() => api.aiStrataOptions({ exe: exeInput.value.trim() }), 'Pfad übernommen.')
    })
    exeInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); apply.click() } })
    const exeField = el('div', 'field ai-link-field')
    exeField.appendChild(exeInput)
    const exeRow = el('div', 'ai-link-row')
    exeRow.append(exeField, apply)
    const actions = el('div', 'ai-actions')
    actions.append(
      button('Strata herunterladen ↗', 'btn-primary', () => api.openInBrowser(s.releaseUrl)),
      button('Befehl kopieren', 'btn-ghost', () => act(() => api.copy(s.installCommand), 'Befehl kopiert – im PowerShell-Fenster einfügen.')),
      button('Erneut suchen', 'btn-ghost', () => act(api.aiStrataDetect, 'Suche abgeschlossen.')))
    return card(
      el('p', 'ai-muted', 'Strata ist ein eigenes Programm und noch nicht auf diesem PC. Es braucht eine NVIDIA-Grafikkarte (RTX 20–50) oder AMD (RX 7000/9000) mit mindestens 12 GB sowie 48–64 GB Arbeitsspeicher.'),
      actions, cmd,
      hint('Die Installation braucht keine Adminrechte. Danach „Erneut suchen“. Der HUB führt den Befehl nie selbst aus.'),
      exeRow)
  }

  const files = el('div', 'ai-files')
  for (const v of s.variants) {
    const row = el('div', 'ai-file')
    const name = el('div', 'ai-model-name')
    name.append(el('b', null, `Qwen3.8 ${v.label}`), el('span', 'ai-muted', `~${v.tps} tok/s · Speicher ${v.needGB} GB`))
    row.appendChild(name)
    if (/^i?q[1-3]_/.test(v.id)) {
      const low = row.appendChild(el('span', 'ai-fit warn', 'wenige Bit – schwächer'))
      low.title = 'Stark verkleinert: läuft in weniger Speicher, macht aber mehr Fehler als grössere Stufen.'
    }
    const fit = row.appendChild(el('span', `ai-fit ${v.fit}`, v.fitText))
    fit.title = v.fitText
    if (s.ready.includes(`${s.family}/${v.id}`)) row.appendChild(el('span', 'ai-muted', 'eingerichtet'))
    if (s.model === v.id) row.appendChild(el('span', 'ai-badge', 'Aktiv'))
    else row.appendChild(button('Verwenden', 'btn-ghost', () => act(() => api.aiStrataOptions({ model: v.id }))))
    files.appendChild(row)
  }

  const isReady = ai.model.exists
  const ctxChoices = s.contextChoices.map((c) => [c, c ? `${c / 1024} k Tokens` : 'Automatisch'])
  const pick = select('ai-strata-ctx', ctxChoices, s.ctx)
  const native = pick.querySelector('select')
  native.removeAttribute('id')
  native.addEventListener('change', () => act(() => api.aiStrataOptions({ ctx: Number(native.value) }), 'Kontext gespeichert – gilt ab dem nächsten Start.'))
  const ctxField = el('div', 'field ai-link-field')
  ctxField.appendChild(pick)
  const ctxRow = el('div', 'ai-link-row ai-engine-row')
  ctxRow.append(el('span', 'ai-muted ai-idle-label', 'Kontext'), ctxField)

  const actions = el('div', 'ai-actions')
  if (!s.running) {
    const start = button(isReady ? 'Starten' : 'Strata einrichten', 'btn-primary', () => act(api.aiStrataStart))
    start.disabled = s.starting
    actions.appendChild(start)
  } else {
    actions.appendChild(button('Beenden', 'btn-ghost', () => act(api.aiStrataStop, 'Strata wird beendet …')))
  }

  const test = el('div', 'test-row')
  const testBtn = button(strataTest?.busy ? 'Teste …' : 'Verbindung testen', 'btn-ghost', async () => {
    strataTest = { busy: true }
    redraw()
    try {
      const res = await api.aiStrataTest()
      if (res.ok === false) throw new Error(res.error)
      strataTest = { text: res.text, problem: false }
    } catch (err) {
      strataTest = { text: err.message, problem: true }
    }
    redraw()
  })
  testBtn.disabled = !!strataTest?.busy
  test.appendChild(testBtn)
  if (strataTest && !strataTest.busy) test.appendChild(el('span', `test-result ${strataTest.problem ? 'problem' : 'ok'}`, strataTest.text))

  const node = card(el('p', 'ai-muted ai-path', `Gefunden: ${s.exe}`), files, ctxRow, actions, test)
  if (!isReady) {
    node.appendChild(hint(`Beim ersten Mal lädt Strata die Engine und das Modell herunter (${s.downloadHint}). Das dauert je nach Leitung lange und läuft in diesem Fenster weiter.`))
    if (s.freeDiskGB && s.freeDiskGB < 85) node.appendChild(el('p', 'ai-message problem', `Nur noch ${s.freeDiskGB} GB frei – für die Einrichtung werden rund 85 GB gebraucht.`))
  }
  if (s.error && !s.starting) node.appendChild(el('p', 'ai-message problem', s.error))
  node.appendChild(hint('Die gemessenen Werte (tok/s) gelten für eine RTX 5070 mit 12 GB und 64 GB Arbeitsspeicher; kürzere Chats sind schneller. Der Kontext gilt ab dem nächsten Start.'))
  return node
}

/* ---------------------------------------------------------- hugging face */

// Suche lebt hier, nicht im Stand vom Host – sie übersteht so jeden Neuaufbau.
const search = { results: null, hardware: null, busy: false, error: '', open: '', files: null, split: 0, filesBusy: false, filesError: '' }

const compact = new Intl.NumberFormat('de-CH', { notation: 'compact', maximumFractionDigits: 1 })
const gib = (bytes) => `${Math.round(bytes / 2 ** 30)} GB`

async function runSearch (query) {
  Object.assign(search, { busy: true, error: '', open: '', files: null })
  redraw()
  try {
    const res = await api.aiHfSearch(query)
    if (res.ok === false) throw new Error(res.error)
    search.results = res.results || []
    search.hardware = res.hardware
  } catch (err) {
    search.error = err.message
    search.results = null
  }
  search.busy = false
  redraw()
}

async function toggleRepo (id) {
  if (search.open === id) {
    search.open = ''
    return redraw()
  }
  Object.assign(search, { open: id, files: null, split: 0, filesBusy: true, filesError: '' })
  redraw()
  try {
    const res = await api.aiHfFiles(id)
    if (res.ok === false) throw new Error(res.error)
    if (search.open !== id) return
    search.files = res.files || []
    search.split = res.split || 0
    search.hardware = res.hardware
  } catch (err) {
    if (search.open !== id) return
    search.filesError = err.message
  }
  search.filesBusy = false
  redraw()
}

function searchCard (ai) {
  const input = el('input', 'ai-search')
  input.type = 'search'
  input.dataset.keep = 'search'
  input.placeholder = 'Modell suchen – z. B. gemma, qwen, mistral'
  input.setAttribute('aria-label', 'Modell auf Hugging Face suchen')
  const go = button('Suchen', 'btn-primary', () => runSearch(input.value))
  go.disabled = search.busy
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go.click() } })
  const field = el('div', 'field ai-link-field')
  field.appendChild(input)
  const row = el('div', 'ai-link-row')
  row.append(field, go)

  const parts = [row]
  const hw = search.hardware
  if (hw) {
    const pc = [hw.gpu ? `${hw.gpu} mit ${gib(hw.vram)}` : 'keine eigene Grafikkarte erkannt', `${gib(hw.ram)} Arbeitsspeicher`]
    parts.push(el('p', 'ai-muted ai-pc', `Dieser PC: ${pc.join(' · ')}`))
  }
  if (search.busy) parts.push(el('p', 'ai-muted', 'Suche läuft …'))
  else if (search.error) parts.push(el('p', 'ai-message problem', search.error))
  else if (search.results) {
    if (!search.results.length) parts.push(el('p', 'ai-muted', 'Nichts gefunden – nur Modelle im GGUF-Format laufen hier.'))
    const list = el('div', 'ai-hits')
    for (const r of search.results) list.appendChild(hitNode(r, ai))
    parts.push(list)
  }
  parts.push(el('div', 'ai-sub', 'Oder Link einfügen'), linkRow(ai),
    hint('Link zum Modell oder direkt zu einer .gguf-Datei. Hat das Modell mehrere Grössen, wird Q4_K_M genommen – eine andere mit „:Q8_0“ am Ende des Links. Standard: ' + ai.defaultModel))
  return card(...parts)
}

function hitNode (r, ai) {
  const open = search.open === r.id
  const node = el('div', `ai-hit${open ? ' open' : ''}`)
  const head = el('button', 'ai-hit-head')
  head.type = 'button'
  head.setAttribute('aria-expanded', String(open))
  const name = el('div', 'ai-model-name')
  const when = Date.parse(r.updated)
  const meta = [`${compact.format(r.downloads)} Downloads`, `${compact.format(r.likes)} Likes`]
  if (when) meta.push(`geändert ${relativeTime(new Date(when))}`)
  name.append(el('b', null, r.id), el('span', 'ai-muted', meta.join(' · ')))
  head.appendChild(name)
  if (r.gated) {
    const badge = head.appendChild(el('span', 'ai-badge warn', 'Anmeldung nötig'))
    badge.title = 'Hugging Face gibt dieses Modell nur nach Anmeldung und Zustimmung heraus – der Download klappt hier nicht.'
  }
  head.appendChild(el('span', 'ai-hit-arrow', open ? '▾' : '▸'))
  head.addEventListener('click', () => toggleRepo(r.id))
  node.appendChild(head)
  if (open) node.appendChild(filesNode(r.id, ai))
  return node
}

const FIT = {
  gpu: ['ok', 'Passt auf die Grafikkarte'],
  mixed: ['warn', 'Teils im Arbeitsspeicher – langsamer'],
  big: ['problem', 'Zu gross für diesen PC']
}

function filesNode (repo, ai) {
  const box = el('div', 'ai-files')
  if (search.filesBusy) {
    box.appendChild(el('p', 'ai-muted', 'Dateien werden geladen …'))
    return box
  }
  if (search.filesError) {
    box.appendChild(el('p', 'ai-message problem', search.filesError))
    return box
  }
  if (!search.files?.length) box.appendChild(el('p', 'ai-muted', 'Keine einzelne .gguf-Datei in diesem Modell.'))
  for (const f of search.files || []) {
    const row = el('div', 'ai-file')
    const name = el('div', 'ai-model-name')
    name.title = f.path
    name.append(el('b', null, f.quant || f.name), el('span', 'ai-muted', gb(f.size)))
    row.appendChild(name)
    if (f.recommended) row.appendChild(el('span', 'ai-badge', 'Empfohlen'))
    // 1–3 Bit: passt zwar, aber das Modell wird spürbar dümmer.
    if (/(^|-)I?Q[1-3](_|$)/.test(f.quant)) {
      const low = row.appendChild(el('span', 'ai-fit warn', 'wenige Bit – schwächer'))
      low.title = 'Stark verkleinert: passt in weniger Speicher, macht aber deutlich mehr Fehler. Lieber ab 4 Bit (Q4_…, IQ4_…).'
    }
    const [kind, text] = FIT[f.fit] || FIT.big
    row.appendChild(el('span', `ai-fit ${kind}`, text))
    const local = ai.models.find((m) => m.managed && m.name === f.name)
    if (local?.active) row.appendChild(el('span', 'ai-badge', 'Aktiv'))
    else if (local) row.appendChild(button('Verwenden', 'btn-ghost', () => act(() => api.aiSelect(local.path))))
    else {
      const load = button('Laden', 'btn-ghost', () =>
        act(() => api.aiDownload(`https://huggingface.co/${repo}/resolve/main/${f.path}`), `Download gestartet – ${f.name} wird danach verwendet.`))
      load.disabled = !!ai.download
      row.appendChild(load)
    }
    box.appendChild(row)
  }
  if (search.split) box.appendChild(el('p', 'ai-muted', `${search.split} mehrteilige Dateien (sehr grosse Modelle) werden nicht angeboten.`))
  return box
}

function linkRow (ai) {
  const link = el('input', 'ai-link')
  link.type = 'text'
  link.dataset.keep = 'link'
  link.placeholder = 'https://huggingface.co/lmstudio-community/gemma-4-E4B-it-GGUF'
  link.setAttribute('aria-label', 'Hugging-Face-Link')
  const start = button('Herunterladen', 'btn-primary', () => {
    if (!link.value.trim()) return link.focus()
    const value = link.value.trim()
    link.value = ''
    act(() => api.aiDownload(value), 'Download gestartet – das Modell wird danach automatisch verwendet.')
  })
  start.disabled = !!ai.download
  link.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); start.click() } })
  const field = el('div', 'field ai-link-field') // .field gibt dem Eingabefeld den gewohnten Stil
  field.appendChild(link)
  const row = el('div', 'ai-link-row')
  row.append(field, start)
  return row
}

/* --------------------------------------------------------- cloud-anbieter */

// Wo es den Schlüssel gibt.
const KEY_PAGES = {
  deepseek: 'https://platform.deepseek.com/api_keys',
  openrouter: 'https://openrouter.ai/keys',
  openai: 'https://platform.openai.com/api-keys'
}

let providerKind = ''
let saving = false

let webSaving = false

/** Schlüssel für die Brave Search API – ein Webdienst, der Brave-Browser hat damit nichts zu tun. */
function webCard (ai) {
  const web = ai.web || {}
  const key = textInput('webkey', web.configured ? `Neuer Schlüssel (bisher ${web.keyHint || 'gesetzt'})` : 'API-Schlüssel der Brave Search API', 'password')
  const save = button(webSaving ? 'Prüfe …' : web.configured ? 'Schlüssel ändern' : 'Speichern', 'btn-primary', async () => {
    const value = key.querySelector('input').value.trim()
    if (!value) return key.querySelector('input').focus()
    webSaving = true
    redraw()
    await act(() => api.aiWebKeySave(value), 'Schlüssel gespeichert – im KI-Chat „Web“ einschalten.', 'web')
    webSaving = false
    if (!message?.problem) {
      const input = keep('webkey')
      if (input) input.value = ''
    }
    redraw()
  })
  save.disabled = webSaving
  key.querySelector('input').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save.click() } })
  const row = el('div', 'ai-link-row')
  row.append(key, save)
  if (web.configured || web.keyLost) {
    const remove = button('Entfernen', 'btn-ghost ai-remove', () => act(() => api.aiWebKeyRemove(), 'Schlüssel entfernt.', 'web'))
    row.appendChild(remove)
  }
  const parts = []
  if (web.keyLost) parts.push(el('p', 'ai-message problem', 'Schlüssel nicht lesbar (anderes Windows-Konto oder anderer PC) – bitte neu eingeben.'))
  parts.push(row)
  const note = messageNode('web')
  if (note) parts.push(note)
  const link = el('button', 'ai-link-btn', 'Schlüssel bei Brave holen ↗')
  link.type = 'button'
  link.addEventListener('click', () => api.aiWebOpen('https://api-dashboard.search.brave.com/'))
  parts.push(link,
    hint('Für den Schalter „Web“ im KI-Chat. Suchanfragen gehen an Brave.'))
  return card(...parts)
}

let claudeNote = null // { text, problem } – Rückmeldung direkt in der Karte
let claudeTesting = false

async function claudeAct (fn, done) {
  claudeNote = null
  try {
    const res = await fn()
    if (res?.ok === false) throw new Error(res.error)
    const text = res?.text || done
    if (text) claudeNote = { text, problem: false }
  } catch (err) {
    claudeNote = { text: err.message, problem: true }
    api.log(`ki einstellungen claude FEHLER: ${err.message}`)
  }
  await refresh()
  redraw()
}

/** Anmeldung über das offizielle Fenster der Claude-CLI oder ein API-Schlüssel. */
function claudeCard (ai) {
  const c = ai.claude || {}
  const parts = []
  if (!c.found) {
    parts.push(el('p', 'ai-muted', c.checked ? 'Für Claude braucht der HUB die offizielle Claude-CLI. Sie fehlt auf diesem PC.' : 'Sucht die Claude-CLI …'))
    const row = el('div', 'ai-link-row')
    row.append(
      button('Installationsanleitung ↗', 'btn-primary', () => api.aiWebOpen('https://code.claude.com/docs/en/setup')),
      button('Neu suchen', 'btn-ghost', () => claudeAct(() => api.aiClaudeRefresh())))
    parts.push(row)
  } else {
    const who = [c.email, c.org, c.plan].filter(Boolean).join(' · ')
    parts.push(el('p', 'ai-muted', c.signedIn ? `Angemeldet${who ? `: ${who}` : ''}` : 'Nicht angemeldet'))
    const row = el('div', 'ai-link-row')
    if (c.signedIn) {
      row.appendChild(button('Abmelden', 'btn-ghost', () => claudeAct(() => api.aiClaudeLogout(), 'Abgemeldet.')))
    } else {
      const login = button(c.loginRunning ? 'Anmeldung läuft …' : 'Mit Claude anmelden', 'btn-primary', () =>
        claudeAct(() => api.aiClaudeLogin(), 'Das Anmeldefenster ist offen. Melde dich im Browser an; danach steht es hier.'))
      login.disabled = !!c.loginRunning
      row.appendChild(login)
    }
    const test = button(claudeTesting ? 'Prüfe …' : 'Verbindung testen', 'btn-ghost', async () => {
      claudeTesting = true
      redraw()
      await claudeAct(() => api.aiClaudeTest())
      claudeTesting = false
      redraw()
    })
    test.disabled = claudeTesting || !c.ready
    test.title = 'Schickt eine kurze Anfrage an Claude. Das zeigt, ob dein Konto oder Schlüssel wirklich antworten darf.'
    row.appendChild(test)
    parts.push(row)

    const key = textInput('claudekey', c.keyHint ? `Neuer Schlüssel (bisher ${c.keyHint})` : 'Oder API-Schlüssel von Anthropic (optional)', 'password')
    const save = button(c.keyHint ? 'Schlüssel ändern' : 'Speichern', 'btn-ghost', async () => {
      const input = key.querySelector('input')
      const value = input.value.trim()
      if (!value) return input.focus()
      await claudeAct(() => api.aiClaudeKeySave(value), 'Schlüssel gespeichert. Er gilt jetzt statt der Anmeldung.')
      if (!claudeNote?.problem) {
        const field = keep('claudekey')
        if (field) field.value = ''
      }
    })
    const keyRow = el('div', 'ai-link-row')
    keyRow.append(key, save)
    if (c.keyHint || c.keyLost) keyRow.appendChild(button('Entfernen', 'btn-ghost ai-remove', () => claudeAct(() => api.aiClaudeKeyRemove(), 'Schlüssel entfernt.')))
    if (c.keyLost) parts.push(el('p', 'ai-message problem', 'Schlüssel nicht lesbar (anderes Windows-Konto oder anderer PC) – bitte neu eingeben.'))
    parts.push(keyRow)
  }
  if (claudeNote) parts.push(el('p', `ai-message${claudeNote.problem ? ' problem' : ''}`, claudeNote.text))
  parts.push(hint('Was du mit Claude nutzt, auch Tickets und Notizen, geht an Anthropic.'))
  return card(...parts)
}

function providersCard (ai) {
  const parts = (ai.providers || []).map((p) => providerNode(p))
  parts.push(providerForm(ai))
  const note = messageNode('providers')
  if (note) parts.push(note)
  parts.push(hint('Chats mit einem Cloud-Modell gehen an diesen Anbieter und kosten je nach Tarif.'))
  return card(...parts)
}

function providerNode (p) {
  const node = el('div', 'ai-provider')
  const head = el('div', 'ai-model')
  const name = el('div', 'ai-model-name')
  const facts = [p.host, p.keyHint ? `Schlüssel ${p.keyHint}` : 'ohne Schlüssel', `${p.models.length} Modelle`]
  name.append(el('b', null, p.name), el('span', 'ai-muted', facts.join(' · ')))
  head.appendChild(name)
  const refresh = button('Neu laden', 'btn-ghost', () => act(() => api.aiProviderRefresh(p.id), `Modelle von ${p.name} neu geladen.`, 'providers'))
  refresh.title = 'Modellliste neu vom Anbieter holen'
  const remove = button('Entfernen', 'btn-ghost ai-remove', () => {
    if (!remove.classList.contains('confirm')) {
      remove.classList.add('confirm')
      remove.textContent = 'Wirklich entfernen?'
      return
    }
    act(() => api.aiProviderRemove(p.id), `${p.name} entfernt – samt Schlüssel.`, 'providers')
  })
  head.append(refresh, remove)
  node.appendChild(head)
  if (p.keyLost) node.appendChild(el('p', 'ai-message problem', 'Schlüssel nicht lesbar (anderes Windows-Konto oder anderer PC) – bitte unten neu eingeben.'))

  const chips = el('div', 'ai-chips')
  for (const model of p.shown) {
    const chip = el('span', 'ai-chip', model)
    const x = el('button', 'ai-chip-x', '×')
    x.type = 'button'
    x.title = 'Nicht mehr im Chat anbieten'
    x.addEventListener('click', () => act(() => api.aiProviderShow(p.id, model, false), '', 'providers'))
    chip.appendChild(x)
    chips.appendChild(chip)
  }
  if (!p.shown.length) chips.appendChild(el('span', 'ai-muted', 'Noch kein Modell im Chat – unten eines hinzufügen.'))
  node.appendChild(chips)

  const rest = p.models.filter((m) => !p.shown.includes(m.id))
  if (rest.length) {
    const input = el('input', 'ai-add-model')
    input.type = 'text'
    input.dataset.keep = `show-${p.id}`
    input.placeholder = `Modell hinzufügen (${rest.length} weitere) – tippen zum Suchen`
    const list = el('datalist')
    list.id = `ai-models-${p.id}`
    for (const m of rest) {
      const option = el('option')
      option.value = m.id
      list.appendChild(option)
    }
    input.setAttribute('list', list.id)
    const add = button('Hinzufügen', 'btn-ghost', () => {
      const value = input.value.trim()
      if (!value) return input.focus()
      input.value = ''
      act(() => api.aiProviderShow(p.id, value, true), `${value} ist jetzt im KI-Chat wählbar.`, 'providers')
    })
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add.click() } })
    const field = el('div', 'field ai-link-field')
    field.append(input, list)
    const row = el('div', 'ai-link-row')
    row.append(field, add)
    node.appendChild(row)
  }
  return node
}

function textInput (keep, placeholder, type = 'text') {
  const input = el('input')
  input.type = type
  input.dataset.keep = keep
  input.placeholder = placeholder
  input.setAttribute('aria-label', placeholder)
  input.spellcheck = false
  input.autocomplete = type === 'password' ? 'new-password' : 'off'
  const field = el('div', 'field ai-link-field')
  field.appendChild(input)
  return field
}

function providerForm (ai) {
  const presets = ai.presets || []
  if (!presets.some((p) => p.kind === providerKind)) providerKind = presets[0]?.kind || 'custom'
  const custom = providerKind === 'custom'
  const preset = presets.find((p) => p.kind === providerKind)
  const existing = custom ? null : (ai.providers || []).find((p) => p.kind === providerKind)

  const pick = select('ai-provider-kind', presets.map((p) => [p.kind, p.name]), providerKind)
  const native = pick.querySelector('select')
  native.removeAttribute('id') // wirkt sofort, zählt nicht als ungespeicherte Änderung
  native.addEventListener('change', () => {
    providerKind = native.value
    redraw()
  })
  const kindField = el('div', 'field ai-kind-field')
  kindField.appendChild(pick)

  const key = textInput('pkey', existing ? `Neuer Schlüssel (bisher ${existing.keyHint || 'keiner'})` : custom ? 'API-Schlüssel (falls nötig)' : 'API-Schlüssel', 'password')
  const save = button(saving ? 'Prüfe …' : existing ? 'Schlüssel ändern' : 'Hinzufügen', 'btn-primary', async () => {
    const value = (k) => keep(k)?.value.trim() || ''
    const input = { kind: providerKind, key: value('pkey'), url: value('purl'), name: value('pname') }
    if (!input.key && !custom) return keep('pkey')?.focus()
    saving = true
    redraw()
    await act(() => api.aiProviderSave(input), `${custom ? input.name || 'Anbieter' : preset.name} gespeichert – Modelle im KI-Chat wählbar.`, 'providers')
    saving = false
    if (!message?.problem) {
      for (const k of ['pkey', 'purl', 'pname']) {
        const node = keep(k)
        if (node) node.value = ''
      }
    }
    redraw()
  })
  save.disabled = saving
  key.querySelector('input').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save.click() } })

  const row = el('div', 'ai-link-row ai-provider-form')
  row.append(kindField, key, save)
  const node = el('div', 'ai-provider-new')
  node.append(el('div', 'ai-sub', existing ? `${preset.name}: Schlüssel ändern` : 'Anbieter hinzufügen'))
  if (custom) {
    const where = el('div', 'ai-link-row')
    where.append(textInput('pname', 'Name, z. B. LM Studio'), textInput('purl', 'Adresse, z. B. https://api.example.com/v1'))
    node.appendChild(where)
  }
  node.appendChild(row)
  if (KEY_PAGES[providerKind]) {
    const link = el('button', 'ai-link-btn', `Schlüssel bei ${preset.name} holen ↗`)
    link.type = 'button'
    link.addEventListener('click', () => api.openInBrowser(KEY_PAGES[providerKind]))
    node.appendChild(link)
  } else if (custom) {
    node.appendChild(el('p', 'ai-muted', 'Jede OpenAI-kompatible Schnittstelle (…/v1 mit /models und /chat/completions). http nur für Adressen auf diesem PC.'))
  }
  return node
}

/* ---------------------------------------------------------------- prompts */

async function loadPrompts () {
  const target = promptsBox
  try {
    const res = await api.aiPrompts()
    if (!res.ok) throw new Error(res.error)
    if (target !== promptsBox) return
    drawPrompts(res.prompts)
  } catch (err) {
    target.replaceChildren(el('div', 'error', `Prompts nicht lesbar: ${err.message}`))
  }
}

function drawPrompts (prompts) {
  const parts = [hint('Das schicken die KI-Funktionen dem Modell als Anweisung. Änderungen gelten ab der nächsten Anfrage. Was die KI darf, ändert sich dadurch nicht: Senden kann sie nie, und lokal gilt immer dieselbe feste Liste von Aktionen.')]
  let group = null
  for (const prompt of prompts) {
    if (prompt.group !== group) {
      group = prompt.group
      parts.push(el('div', 'look-label', group))
    }
    parts.push(promptNode(prompt))
  }
  promptsBox.replaceChildren(...parts)
}

function promptNode (prompt) {
  const node = el('details', 'ai-prompt set-card')
  const summary = el('summary')
  const badge = el('span', 'ai-badge', 'Angepasst')
  badge.hidden = !prompt.custom
  summary.append(el('b', null, prompt.title), badge)

  const area = el('textarea', 'ai-prompt-text')
  area.value = prompt.text
  area.rows = 10
  area.spellcheck = false
  area.setAttribute('aria-label', `Prompt ${prompt.title}`)

  const note = el('span', 'test-result')
  const say = (text, problem) => {
    note.textContent = text
    note.className = `test-result ${problem ? 'problem' : 'ok'}`
  }
  const write = async (text, done) => {
    try {
      const res = await api.aiPromptSet(prompt.id, text)
      if (!res.ok) throw new Error(res.error)
      const fresh = res.prompts.find((p) => p.id === prompt.id)
      Object.assign(prompt, fresh)
      area.value = fresh.text
      badge.hidden = !fresh.custom
      sync()
      say(done, false)
    } catch (err) {
      say(err.message, true)
    }
  }
  const save = button('Speichern', 'btn-primary', () => write(area.value, 'Gespeichert ✓'))
  const reset = button('Auf Standard zurücksetzen', 'btn-ghost ai-remove', () => {
    if (!reset.classList.contains('confirm')) {
      reset.classList.add('confirm')
      reset.textContent = 'Eigene Fassung wirklich löschen?'
      return
    }
    disarm()
    write('', 'Standard wiederhergestellt ✓')
  })
  const disarm = () => {
    reset.classList.remove('confirm')
    reset.textContent = 'Auf Standard zurücksetzen'
  }
  reset.addEventListener('blur', disarm)
  const sync = () => {
    save.disabled = area.value === prompt.text
    reset.disabled = area.value === prompt.default && !prompt.custom
  }
  area.addEventListener('input', () => {
    note.textContent = ''
    sync()
  })
  sync()

  const row = el('div', 'test-row')
  row.append(save, reset, note)
  node.append(summary, el('p', 'ai-muted ai-prompt-desc', prompt.description), area, row)
  return node
}
