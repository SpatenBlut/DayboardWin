// Einstellungen → KI: welches Modell die lokale KI verwendet, Download-Fortschritt,
// eigene Modelle (Link von Hugging Face oder .gguf-Datei auf dem PC).
// Alles hier wirkt sofort (wie ein Knopf), nicht erst mit „Speichern“ – darum
// haben die Felder keine id und zählen nicht als ungespeicherte Änderung.

import { api, on } from './api.js'
import { el } from './util.js'
import { hint, card, select } from './settings-parts.js'

let box = null // Inhalt der Seite, solange sie aufgebaut ist
let message = null // { text, problem } – Rückmeldung zur letzten Aktion

on('ai.state', (ai) => { if (box?.isConnected) render(ai) })

const tokens = (n) => Number(n || 0).toLocaleString('de-CH')

const gb = (bytes) => bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`

/** Baut die Seite in page auf und holt den aktuellen Stand. */
export function renderAiPage (page) {
  box = el('div', 'ai-settings')
  page.appendChild(box)
  refresh()
}

async function refresh () {
  try {
    render(await api.aiState())
  } catch (err) {
    box.replaceChildren(el('div', 'error', `KI-Stand nicht lesbar: ${err.message}`))
  }
}

async function act (fn, done) {
  message = null
  try {
    const res = await fn()
    if (res && res.ok === false && res.error) throw new Error(res.error)
    if (done) message = { text: done, problem: false }
  } catch (err) {
    message = { text: err.message, problem: true }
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

function render (ai) {
  const next = JSON.stringify({ ...ai, download: ai.download && { label: ai.download.label, total: ai.download.total }, message })
  if (next === shape && ai.download && box.querySelector('.ai-progress')) {
    updateProgress(ai.download)
    return
  }
  shape = next
  // Eingetippten Link beim Neuaufbau nicht verlieren.
  const typed = box.querySelector('.ai-link')?.value || ''
  const focused = document.activeElement?.classList.contains('ai-link')
  const ctxInput = box.querySelector('.ai-ctx')
  const typedCtx = ctxInput && ctxInput.value !== String(ctxInput.dataset.saved) ? ctxInput.value : null
  const ctxFocused = document.activeElement === ctxInput

  box.replaceChildren(
    el('div', 'look-label', 'Stand'), statusCard(ai),
    el('div', 'look-label', 'Modelle'), modelsCard(ai),
    el('div', 'look-label', 'Speicher'), memoryCard(ai),
    el('div', 'look-label', 'Kontext'), contextCard(ai, typedCtx),
    el('div', 'look-label', 'Modell von Hugging Face'), downloadCard(ai, typed),
    hint(`Läuft vollständig auf diesem PC – Texte verlassen den Rechner nicht. Das Modell wird bei der ersten Nutzung geladen${ai.idleMinutes ? ` und nach ${ai.idleMinutes} Minuten ohne Nutzung wieder aus dem Speicher entfernt` : ' und bleibt geladen, bis du es entlädst oder den HUB beendest'}.`))
  if (focused) box.querySelector('.ai-link')?.focus()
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
  if (message) node.appendChild(el('p', `ai-message${message.problem ? ' problem' : ''}`, message.text))
  return node
}

function updateProgress (d) {
  const pct = d.total ? Math.floor(d.received * 100 / d.total) : 0
  const fill = box.querySelector('.ai-progress > span')
  if (fill) fill.style.width = `${pct}%`
  const amount = box.querySelector('.ai-amount')
  if (amount) amount.textContent = d.total ? `${gb(d.received)} von ${gb(d.total)} · ${pct} %` : ''
}

function modelsCard (ai) {
  const list = el('div', 'ai-models')
  if (!ai.models.length) list.appendChild(el('p', 'ai-muted', 'Noch kein Modell vorhanden.'))
  for (const m of ai.models) {
    const row = el('div', `ai-model${m.active ? ' active' : ''}`)
    const name = el('div', 'ai-model-name')
    name.append(el('b', null, m.name),
      el('span', 'ai-muted', m.exists ? `${gb(m.size)}${m.managed ? '' : ` · ${m.path}`}` : `fehlt · ${m.path}`))
    row.appendChild(name)
    if (m.active) row.appendChild(el('span', 'ai-badge', 'Aktiv'))
    else if (m.exists) row.appendChild(button('Verwenden', 'btn-ghost', () => act(() => api.aiSelect(m.path))))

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
  return card(list, actions)
}

function downloadCard (ai, typed) {
  const link = el('input', 'ai-link')
  link.type = 'text'
  link.value = typed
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
  return card(row,
    hint('Link zum Modell oder direkt zu einer .gguf-Datei. Hat das Modell mehrere Grössen, wird Q4_K_M genommen – eine andere mit „:Q8_0“ am Ende des Links. Standard: ' + ai.defaultModel))
}
