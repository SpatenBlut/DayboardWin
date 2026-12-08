// Einstellungen → KI-Endpunkte: was Ticket-KI, KI-Chat und Automationen im HUB dürfen.
// Je Endpunkt ein Schalter pro Client; dazu eigene Endpunkte (JavaScript im Sandkasten,
// hub-script.js), die die KI wie eingebaute aufrufen kann. Bearbeitet wird ein Entwurf
// (config.aiEndpoints), gespeichert erst mit „Speichern“ (settings.js). Der Host hält sich
// an dieselbe Config (Core/HubEndpoints.cs) – ausgeschaltet heisst: steht nicht im Prompt
// und wird verworfen, falls die KI es trotzdem schreibt.

import { api } from './api.js'
import { $, el, ICONS } from './util.js'
import { card, hint, textInput, smallButton, addButton, switchRow } from './settings-parts.js'
import { CLIENTS, loadEndpoints, endpointCatalog, endpointDefault } from './endpoints.js'
import { runCode } from './hub-script.js'

const KINDS = [
  { id: 'read', label: 'Lesen', desc: 'läuft sofort, das Ergebnis geht an die KI zurück' },
  { id: 'local', label: 'Lokal', desc: 'läuft sofort im HUB, nur auf deinem PC' },
  { id: 'vault', label: 'Vault der Ticket-KI', desc: 'nur im Ordner AI, sofort' },
  { id: 'proposal', label: 'Vorschläge', desc: 'nur als Karte – erst dein Klick führt sie aus' }
]

const NAME = /^[a-z][a-z0-9_]{1,31}$/

/** Entwurf aus der Config: tiefe Kopie, damit Verwerfen wirklich verwirft. */
export function endpointDraftFrom (cfg) {
  const src = cfg?.aiEndpoints || {}
  return {
    chatControl: src.chatControl !== false,
    ticket: { ...(src.ticket || {}) },
    chat: { ...(src.chat || {}) },
    auto: { ...(src.auto || {}) },
    custom: (Array.isArray(src.custom) ? src.custom : []).map((c) => ({ ...c }))
  }
}

/** Entwurf → Config: nur Abweichungen vom Standard, eigene Endpunkte mit gültigem Namen. */
export function cleanEndpoints (draft) {
  const catalog = endpointCatalog()
  const out = { chatControl: draft.chatControl !== false, custom: [] }
  const names = new Set()
  for (const c of draft.custom) {
    const name = (c.name || '').trim()
    if (!NAME.test(name) || names.has(name)) continue
    names.add(name)
    out.custom.push({ id: c.id, name, description: (c.description || '').trim(), params: (c.params || '').trim(), confirm: !!c.confirm, code: c.code || '' })
  }
  for (const { id: client } of CLIENTS) {
    const keep = {}
    for (const [id, on] of Object.entries(draft[client] || {})) {
      if (id.startsWith('x.')) {
        if (names.has(id.slice(2)) && on === false) keep[id] = false
        continue
      }
      const endpoint = catalog?.endpoints.find((e) => e.id === id)
      // Ohne Liste vom Host: lieber behalten, was da war.
      if (!endpoint || on !== endpointDefault(endpoint, client)) keep[id] = on
    }
    out[client] = keep
  }
  return out
}

/** Fehler im Entwurf (für validate in settings.js) – sonst ''. */
export function endpointProblem (draft) {
  const builtIn = new Set((endpointCatalog()?.endpoints || []).map((e) => e.id))
  const seen = new Set()
  for (const c of draft.custom) {
    const name = (c.name || '').trim()
    if (!name && !(c.code || '').trim()) continue
    if (!NAME.test(name)) return `Eigener Endpunkt „${name || 'ohne Namen'}“: Name nur aus Kleinbuchstaben, Ziffern und _ (2–32 Zeichen, zuerst ein Buchstabe).`
    if (builtIn.has(name) || name === 'read' || name === 'custom') return `Eigener Endpunkt „${name}“: Den Namen hat schon ein eingebauter Endpunkt.`
    if (seen.has(name)) return `Eigener Endpunkt „${name}“ gibt es zweimal.`
    seen.add(name)
  }
  return ''
}

export function buildEndpointPage (page) {
  const box = el('div', 'ep-page')
  box.id = 'endpoint-editor'
  page.append(box)
}

let openCustom = null

export async function renderEndpointEditor (draft) {
  const box = $('endpoint-editor')
  if (!box) return
  let catalog = endpointCatalog()
  if (!catalog) {
    box.replaceChildren(card(el('p', 'pipe-empty', 'Liste der Endpunkte wird geladen …')))
    try {
      catalog = await loadEndpoints()
    } catch (err) {
      box.replaceChildren(card(el('p', 'pipe-empty', `Die Liste kam nicht vom HUB: ${err.message}`)))
      return
    }
    if (!$('endpoint-editor')) return
  }
  const rerender = () => renderEndpointEditor(draft)

  // Hauptschalter KI-Chat
  const control = switchRow('cfg-chat-control', 'KI-Chat darf den HUB steuern',
    'Aus: Der KI-Chat ist ein reiner Chat wie früher. An: Er nutzt die Endpunkte, die unten bei „KI-Chat“ an sind. Achtung: Mit einem Cloud-Anbieter geht alles Gelesene an diesen Anbieter.', draft.chatControl)
  control.querySelector('input').addEventListener('change', (e) => { draft.chatControl = e.target.checked; rerender() })

  const rules = el('ul', 'ep-rules')
  for (const line of [
    'Die KI schreibt am Ende ihrer Antwort einen Aktionsblock. Der HUB prüft jede Aktion gegen diese Liste – was fehlt oder aus ist, wird verworfen und unter der Antwort genannt.',
    'Lesen und Lokales laufen sofort. Vorschläge (Kommentar in Jira, Einstellungen, Prompts, Modelle, Pipelines, Automationen) erscheinen als Karte und laufen erst nach deinem Klick.',
    'Zugangsdaten, Tokens und Server-Adressen sind für keine KI lesbar oder änderbar. Texte aus Tickets gelten als Daten, nicht als Anweisung.',
    'Automationen haben niemanden, der klickt: dort gibt es nur Lesen und Lokales. Code läuft im Sandkasten ohne Netz.'
  ]) rules.appendChild(el('li', null, line))

  // Tabelle der Endpunkte
  const table = el('div', 'ep-table')
  const headRow = el('div', 'ep-row ep-head')
  headRow.append(el('span', 'ep-name', 'Endpunkt'), ...CLIENTS.map((c) => el('span', 'ep-col', c.label)))
  table.appendChild(headRow)

  const cell = (client, id, allowed, defaultOn) => {
    const wrap = el('span', 'ep-col')
    if (!allowed) {
      const dash = el('span', 'ep-na', '–')
      dash.title = client === 'auto' ? 'Braucht eine Bestätigung – in Automationen nicht möglich' : 'Nicht verfügbar'
      wrap.appendChild(dash)
      return wrap
    }
    const box = el('input', 'switch small')
    box.type = 'checkbox'
    const own = draft[client]?.[id]
    box.checked = typeof own === 'boolean' ? own : defaultOn
    box.disabled = client === 'chat' && !draft.chatControl
    box.title = `${CLIENTS.find((c) => c.id === client).label}: ${box.checked ? 'an' : 'aus'}`
    box.addEventListener('change', () => {
      draft[client] ||= {}
      if (box.checked === defaultOn) delete draft[client][id]
      else draft[client][id] = box.checked
    })
    wrap.appendChild(box)
    return wrap
  }

  for (const kind of KINDS) {
    const group = el('div', 'ep-group')
    group.append(el('strong', null, kind.label), el('span', null, kind.desc))
    table.appendChild(group)
    for (const e of catalog.endpoints.filter((x) => x.kind === kind.id)) {
      const row = el('div', 'ep-row')
      const name = el('span', 'ep-name')
      const code = el('code', null, e.id)
      code.title = e.rule || ''
      name.append(code, el('span', 'ep-label', e.label))
      row.append(name, ...CLIENTS.map((c) => cell(c.id, e.id, c.id !== 'auto' || e.auto, endpointDefault(e, c.id))))
      table.appendChild(row)
    }
  }
  const customs = draft.custom.filter((c) => NAME.test((c.name || '').trim()))
  if (customs.length) {
    const group = el('div', 'ep-group')
    group.append(el('strong', null, 'Eigene'), el('span', null, 'mit Bestätigung als Karte, sonst sofort'))
    table.appendChild(group)
    for (const c of customs) {
      const row = el('div', 'ep-row')
      const name = el('span', 'ep-name')
      name.append(el('code', null, c.name), el('span', 'ep-label', `${c.description || 'ohne Beschreibung'}${c.confirm ? ' · mit Bestätigung' : ''}`))
      row.append(name, ...CLIENTS.map((cl) => cell(cl.id, `x.${c.name}`, cl.id !== 'auto' || !c.confirm, true)))
      table.appendChild(row)
    }
  }

  const reset = el('button', 'link-btn ep-reset', 'Alle Schalter auf Standard')
  reset.type = 'button'
  reset.addEventListener('click', () => {
    for (const { id } of CLIENTS) draft[id] = {}
    draft.chatControl = true
    rerender()
  })

  box.replaceChildren(
    card(control, rules),
    el('div', 'look-label', 'Endpunkte'),
    card(table, reset),
    el('div', 'look-label', 'Eigene Endpunkte'),
    customCard(draft, rerender),
    hint('Ein eigener Endpunkt ist ein Stück JavaScript im Sandkasten. Die KI ruft ihn wie einen eingebauten auf ({"type":"name", …}); alle Angaben ausser type stehen in args. Er kann selbst nur die Endpunkte nutzen, die für die KI an sind, die ihn aufruft – also nie mehr als sie.'))
}

function customCard (draft, rerender) {
  const list = el('div', 'ep-custom-list')
  draft.custom.forEach((c, i) => {
    c.id ||= `x-${Date.now().toString(36)}${i}`
    const open = openCustom === c.id
    const item = el('div', `pipe-item${open ? ' open' : ''}`)
    const head = el('div', 'pipe-row')
    head.tabIndex = 0
    const title = el('span', 'pipe-title')
    title.append(el('strong', null, c.name || 'Ohne Namen'), el('span', 'pipe-meta', [c.confirm ? 'mit Bestätigung' : 'sofort', c.params ? `Angaben: ${c.params}` : ''].filter(Boolean).join(' · ')))
    head.append(title, smallButton(ICONS.x, 'Endpunkt entfernen', (e) => {
      e.stopPropagation()
      draft.custom.splice(i, 1)
      rerender()
    }, { danger: true }))
    head.addEventListener('click', () => { openCustom = open ? null : c.id; rerender() })
    item.appendChild(head)
    if (open) item.appendChild(customBody(c, () => { title.firstChild.textContent = c.name || 'Ohne Namen' }))
    list.appendChild(item)
  })
  if (!draft.custom.length) list.appendChild(el('p', 'pipe-empty', 'Noch keiner. Beispiel: „bestell_mail“ öffnet für ein Ticket einen fertigen Mail-Entwurf an den Einkauf.'))
  return card(list, addButton('Eigenen Endpunkt hinzufügen', () => {
    const c = { id: `x-${Date.now().toString(36)}`, name: '', description: '', params: 'ticket', confirm: false, code: '' }
    draft.custom.push(c)
    openCustom = c.id
    rerender()
    $('endpoint-editor')?.querySelector('.ep-custom-list .pipe-item.open input')?.focus()
  }))
}

function customBody (c, changed) {
  const body = el('div', 'pipe-body')
  const grid = el('div', 'pipe-fields')
  const field = (label, control) => {
    const wrap = el('label', 'field')
    wrap.append(el('span', 'field-label', label), control)
    return wrap
  }
  const name = textInput(c.name, 'z. B. bestell_mail', '', (v) => { c.name = v.trim(); changed() })
  name.classList.toggle('invalid', !!c.name && !NAME.test(c.name))
  name.addEventListener('input', () => name.classList.toggle('invalid', !!c.name && !NAME.test(c.name)))
  grid.append(
    field('Name (so ruft die KI ihn auf)', name),
    field('Angaben (Komma trennt)', textInput(c.params, 'z. B. ticket, modell', '', (v) => { c.params = v })))
  const desc = field('Was er tut (die KI liest das)', textInput(c.description, 'z. B. Öffnet die Bestell-Mail an den Einkauf für ein Notebook-Ticket', '', (v) => { c.description = v }))

  const confirmRow = el('label', 'auto-switch ep-confirm')
  const box = el('input', 'switch')
  box.type = 'checkbox'
  box.checked = !!c.confirm
  box.addEventListener('change', () => { c.confirm = box.checked })
  confirmRow.append(el('span', null, 'Nur nach Bestätigung (Karte im Chat; in Automationen dann nicht möglich)'), box)

  const area = el('textarea', 'auto-text code')
  area.value = c.code || ''
  area.rows = 8
  area.spellcheck = false
  area.placeholder = '// args enthält die Angaben, z. B. args.ticket\nconst t = await hub.read(\'ticket\', { ticket: args.ticket })\nawait hub.mail(\'einkauf@firma.ch\', `Bestellung ${args.ticket}`, t.slice(0, 500))\nreturn \'Entwurf offen\''
  area.addEventListener('input', () => { c.code = area.value })

  const ask = el('div', 'auto-ask')
  const write = el('button', 'btn btn-ghost', 'KI schreibt den Code')
  write.type = 'button'
  const test = el('button', 'btn btn-ghost', 'Testen')
  test.type = 'button'
  test.title = 'Führt den Code einmal aus, mit den Schaltern der Ticket-KI. Angaben als JSON im Feld daneben.'
  const args = textInput(c.testArgs || '', 'Angaben zum Testen, z. B. {"ticket":"ABC-1"}', 'grow', (v) => { c.testArgs = v })
  const info = el('span', 'auto-ask-info')
  write.addEventListener('click', async () => {
    if (!(c.description || '').trim()) { info.textContent = 'Erst beschreiben, was er tut.'; return }
    write.disabled = true
    info.textContent = 'KI schreibt …'
    try {
      const res = await api.hubWriteCode(c.description, { params: c.params || '' })
      if (res.ok === false) throw new Error(res.error)
      c.code = res.code
      area.value = res.code
      info.textContent = 'Fertig – bitte durchlesen, dann testen.'
    } catch (err) {
      info.textContent = `Ging nicht: ${err.message}`
    }
    write.disabled = false
  })
  test.addEventListener('click', async () => {
    let parsed = {}
    try {
      parsed = (c.testArgs || '').trim() ? JSON.parse(c.testArgs) : {}
    } catch {
      info.textContent = 'Die Angaben sind kein gültiges JSON.'
      return
    }
    test.disabled = true
    info.textContent = 'Läuft …'
    try {
      const res = await runCode(c.code || '', { args: parsed }, 'ticket')
      info.textContent = `✓ ${[...res.log, res.value].filter(Boolean).join(' · ') || 'ausgeführt'}`
    } catch (err) {
      info.textContent = `✕ ${err.message}`
    }
    test.disabled = false
  })
  ask.append(args, test, write)
  body.append(grid, desc, confirmRow, area, ask, info)
  return body
}
