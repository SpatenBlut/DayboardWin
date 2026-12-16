// Einstellungen → Pipeline: eigene Ticket-Pipelines anlegen. Eine Pipeline ist
// eine feste Liste von Schritten, die ein Ticket statt Notizen bekommt – sobald
// sein Titel eines der Wörter enthält, oder von Hand per Rechtsklick in der Liste.
// Jede Pipeline ist eine Zeile; aufgeklappt wird immer nur eine (weniger scrollen).
// ⚙ öffnet ihre Automationen: selbst geschriebener Code oder eine Anweisung an die KI
// (pipeline-automations.js). Bearbeitet wird ein Entwurf; gespeichert wird er erst mit
// „Speichern“ (settings.js).

import { api } from './api.js'
import { state, pipelineOf, PIPELINE_TEMPLATES } from './state.js'
import { $, el, icon, ICONS } from './util.js'
import { card, hint, editRow, textInput, smallButton, addButton, select } from './settings-parts.js'
import { TRIGGERS, triggerText, testAutomation, runLog, onRunLog } from './pipeline-automations.js'
import { checkCode } from './hub-script.js'
import { endpointCatalog } from './endpoints.js'
import { tabler } from './icons.js'
import { paramSection, newParam } from './settings-params.js'
import { cleanParams, sitesOf } from './pipeline-params.js'
import { openPopover, menuItem } from './popover.js'
import { initSegmented } from './segmented.js'
import { t, tn, locale } from './i18n.js'

const newId = (prefix) => `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`

const GEAR = tabler('settings', 15)
const CHEVRON = '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M3.5 1.8L6.7 5 3.5 8.2" stroke="currentColor" stroke-width="1.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>'

/** Leere Pipeline mit einem ersten Schritt. */
export const newPipeline = () => ({ id: newId('p'), name: '', match: '', steps: [{ id: newId('s'), label: '' }], automations: [] })

const newAutomation = (p) => ({ id: newId('a'), name: '', enabled: true, trigger: 'step', step: p.steps.find((s) => s.label)?.id || '', mode: 'code', code: '', instruction: '' })

/** Tickets, die gerade in dieser Pipeline stehen. */
function ticketsIn (id) {
  return Object.values(state.ticketStatus).filter((e) => e?.checklist && (e.pipeline || 'notebook') === id).length
}

/** Vorlage als Entwurf. An der Art als ID hängen Tickets, die schon früher darin standen. */
function fromTemplate (template, draft) {
  const { name, match, steps, params } = template.create()
  const free = !draft.some((p) => p.id === template.kind)
  return { id: free ? template.kind : newId('p'), kind: template.kind, name, match, steps: steps.map((s) => ({ ...s, label: t(s.label) })), params: params.map(newParam), automations: [] }
}

let openId = null // aufgeklappte Pipeline

/** Seite aufbauen: Liste der Pipelines und „Pipeline hinzufügen“. */
export function buildPipelinePage (page, draft) {
  const list = el('div', 'pipe-list')
  list.id = 'pipeline-editor'
  const add = el('div', 'pipe-add')
  const insert = (p) => {
    draft.push(p)
    openId = p.id
    renderPipelineEditor(draft)
    $('pipeline-editor').querySelector('.pipe-item.open .pipe-name')?.focus()
  }
  const button = addButton(t('Pipeline hinzufügen'), () => {
    const menu = el('div')
    menu.appendChild(menuItem(t('Leere Pipeline'), () => insert(newPipeline())))
    for (const template of PIPELINE_TEMPLATES) {
      if (!draft.some((p) => p.kind === template.kind)) menu.appendChild(menuItem(t('Vorlage: {name}', { name: template.label }), () => insert(fromTemplate(template, draft))))
    }
    openPopover(menu, { anchor: button })
  })
  add.appendChild(button)
  page.append(
    list,
    add,
    hint(t('Ein Ticket bekommt die erste Pipeline, deren Wort in seinem Titel steht – oder du wählst sie per Rechtsklick in der Ticketliste.') + ' ' +
      t('Tickets mit Pipeline haben statt Notizen die Schritte zum Abhaken. Schritte umbenennen oder umsortieren behält die Häkchen.') + ' ' +
      t('Das Zahnrad öffnet die Automationen einer Pipeline: was passieren soll, wenn ein Ticket hineinkommt, ein Schritt abgehakt wird oder ein Kommentar kommt.')))
}

function summaryOf (p) {
  const steps = p.steps.filter((s) => s.label.trim()).length
  const autos = (p.automations || []).length
  const on = (p.automations || []).filter((a) => a.enabled !== false).length
  return [
    tn(steps, '{n} Schritt', '{n} Schritte'),
    p.match.trim() ? t('Titel: {match}', { match: p.match.trim() }) : t('nur von Hand'),
    autos ? tn(autos, '{on}/{n} Automation an', '{on}/{n} Automationen an', { on }) : ''
  ].filter(Boolean).join(' · ')
}

export function renderPipelineEditor (draft) {
  const box = $('pipeline-editor')
  if (!box) return
  const rerender = () => renderPipelineEditor(draft)
  box.replaceChildren()

  if (!draft.length) {
    box.appendChild(card(el('p', 'pipe-empty', t('Noch keine Pipeline. Lege eine an, z. B. für Notebook-Anträge oder Eintritte: die Schritte, die du bei solchen Tickets immer abarbeitest.'))))
    return
  }

  const listCard = el('div', 'set-card pipe-card')
  draft.forEach((p, i) => {
    p.automations ??= []
    const open = openId === p.id
    const item = el('div', `pipe-item${open ? ' open' : ''}`)

    // Kopfzeile: Klick klappt auf und zu, die Knöpfe rechts nicht.
    const head = el('div', 'pipe-row')
    head.tabIndex = 0
    head.setAttribute('role', 'button')
    head.setAttribute('aria-expanded', String(open))
    const chev = el('span', 'pipe-chev')
    chev.appendChild(icon(CHEVRON))
    const title = el('span', 'pipe-title')
    title.append(el('strong', null, p.name.trim() || t('Ohne Namen')), el('span', 'pipe-meta', summaryOf(p)))
    head.append(chev, title)
    if (p.kind === 'notebook') {
      const badge = el('span', 'role-badge', 'auto')
      badge.title = t('Bisherige Notebook-Checkliste: erkennt Freigabe, Bestellung und Lieferung selbst, die KI findet weitere Anträge, Bestell-Mail beim Schritt „bestellt“')
      head.appendChild(badge)
    }
    if (p.kind === 'onboarding') {
      const badge = el('span', 'role-badge', 'auto')
      badge.title = t('Eintritte: eigene Ansicht nach Monat unter „Tickets“; der HUB sieht selbst nach, was erledigt ist')
      head.appendChild(badge)
    }
    const gear = smallButton(GEAR, t('Automationen dieser Pipeline'), (e) => {
      e.stopPropagation()
      openAutomations(p, rerender)
    })
    gear.classList.add('pipe-gear')
    if (p.automations.some((a) => a.enabled !== false)) gear.classList.add('active')
    const remove = smallButton(ICONS.x, t('Pipeline entfernen'), (e) => {
      e.stopPropagation()
      const used = ticketsIn(p.id)
      if (used && !confirm(tn(used, '{n} Ticket steht in der Pipeline „{name}“.', '{n} Tickets stehen in der Pipeline „{name}“.', { name: p.name || t('ohne Namen') }) + '\n' +
        t('Sie zeigen danach wieder Notizen; die Häkchen bleiben gespeichert, solange es die Pipeline nicht mehr gibt.\n\nTrotzdem entfernen?'))) return
      draft.splice(i, 1)
      rerender()
    }, { danger: true })
    head.append(gear, remove)
    const toggle = () => {
      openId = open ? null : p.id
      rerender()
    }
    head.addEventListener('click', toggle)
    head.addEventListener('keydown', (e) => {
      if ((e.key === 'Enter' || e.key === ' ') && e.target === head) {
        e.preventDefault()
        toggle()
      }
    })
    item.appendChild(head)

    if (open) item.appendChild(pipelineBody(p, () => {
      // Name und Zusammenfassung oben nachführen, ohne das Feld zu verlieren.
      title.firstChild.textContent = p.name.trim() || t('Ohne Namen')
      title.lastChild.textContent = summaryOf(p)
    }))
    listCard.appendChild(item)
  })
  box.appendChild(listCard)
}

/** Aufgeklappter Teil: Name und Titel-Wörter nebeneinander, darunter die Schritte. */
function pipelineBody (p, changed) {
  const body = el('div', 'pipe-body')
  const name = textInput(p.name, t('z. B. Notebook-Antrag'), 'pipe-name', (v) => { p.name = v; changed() })
  const match = textInput(p.match, t('z. B. new notebook request, neues notebook'), 'pipe-match', (v) => { p.match = v; changed() })
  const grid = el('div', 'pipe-fields')
  const nameField = el('label', 'field')
  nameField.append(el('span', 'field-label', 'Name'), name)
  const matchField = el('label', 'field')
  matchField.append(el('span', 'field-label', p.kind === 'onboarding' ? t('Titel beginnt mit (Komma trennt)') : t('Titel enthält (Komma trennt, leer = nur von Hand)')), match)
  grid.append(nameField, matchField)

  const steps = el('div', 'edit-list pipe-steps')
  const renderSteps = () => {
    steps.replaceChildren()
    p.steps.forEach((s, j) => {
      const row = editRow(p.steps, j, steps, renderSteps)
      row.appendChild(el('span', 'pipe-step-no', String(j + 1)))
      row.appendChild(textInput(s.label, t('Schritt'), 'grow', (v) => { s.label = v; changed() }))
      const used = (p.automations || []).filter((a) => a.trigger === 'step' && a.step === s.id).length
      if (used) {
        const tag = el('span', 'pipe-step-auto', String(used))
        tag.prepend(icon(tabler('settings', 11)))
        tag.title = tn(used, '{n} Automation bei diesem Schritt', '{n} Automationen bei diesem Schritt')
        row.appendChild(tag)
      }
      if (sitesOf(p).length || s.where) row.appendChild(whereButton(s, renderSteps))
      row.appendChild(smallButton(ICONS.x, t('Schritt entfernen'), () => {
        p.steps.splice(j, 1)
        renderSteps()
        changed()
      }, { danger: true }))
      steps.appendChild(row)
    })
    steps.dataset.rendered = '1'
  }
  renderSteps()

  const add = addButton(t('Schritt hinzufügen'), () => {
    p.steps.push({ id: newId('s'), label: '' })
    renderSteps()
    changed()
    steps.querySelector('.edit-row:last-child input')?.focus()
  })
  body.append(grid, el('div', 'look-label pipe-steps-label', t('Parameter')), paramSection(p, renderSteps), el('div', 'look-label pipe-steps-label', t('Schritte')), steps, add)
  return body
}

/** An welchen Standorten ein Schritt gilt – nur wichtig, wenn es Standorte ohne Arbeit vor Ort gibt. */
const WHERE = [['', t('alle Standorte')], ['onsite', t('nur vor Ort')], ['remote', t('nur remote')]]

function whereButton (step, rerender) {
  const button = el('button', `pipe-step-where${step.where ? ' set' : ''}`, WHERE.find(([id]) => id === (step.where || ''))[1])
  button.type = 'button'
  button.title = t('An welchen Standorten dieser Schritt gilt')
  button.addEventListener('click', () => {
    const menu = el('div')
    for (const [id, label] of WHERE) {
      menu.appendChild(menuItem(label, () => {
        if (id) step.where = id
        else delete step.where
        rerender()
      }, { mark: (step.where || '') === id ? '✓' : '' }))
    }
    openPopover(menu, { anchor: button, align: 'right' })
  })
  return button
}

/* ------------------------------------------------------- automationen */

let dialog = null

function closeAutomations () {
  if (!dialog) return
  const { overlay, onKey, onClick, done } = dialog
  dialog = null
  document.removeEventListener('keydown', onKey, true)
  overlay.removeEventListener('click', onClick)
  overlay.hidden = true
  overlay.replaceChildren()
  done()
}

/** Dialog der Automationen einer Pipeline. Ändert nur den Entwurf p; done zeichnet die Seite nach. */
function openAutomations (p, done) {
  if (dialog) return
  const overlay = $('dialog')
  const box = el('div', 'modal auto-dialog')
  box.setAttribute('role', 'dialog')
  box.setAttribute('aria-label', t('Automationen'))
  const head = el('div', 'modal-head')
  const close = el('button', 'icon-btn')
  close.type = 'button'
  close.title = t('Schliessen')
  close.appendChild(icon(ICONS.x))
  close.addEventListener('click', closeAutomations)
  head.append(el('h2', null, t('Automationen – {name}', { name: p.name.trim() || t('Pipeline ohne Namen') })), close)

  const list = el('div', 'auto-list')
  const editor = el('div', 'auto-editor')
  const main = el('div', 'auto-main')
  main.append(list, editor)

  const foot = el('div', 'modal-foot')
  const note = el('span', 'auto-foot-note', t('Gilt nach „Speichern“ in den Einstellungen.'))
  const fine = el('button', 'btn btn-primary', t('Fertig'))
  fine.type = 'button'
  fine.addEventListener('click', closeAutomations)
  foot.append(note, fine)

  let current = p.automations[0]?.id || null

  const renderList = () => {
    list.replaceChildren()
    for (const a of p.automations) {
      const row = el('button', `auto-item${a.id === current ? ' active' : ''}${a.enabled === false ? ' off' : ''}`)
      row.type = 'button'
      const label = el('span', 'auto-item-text')
      label.append(el('strong', null, a.name.trim() || t('Ohne Namen')), el('span', null, `${a.mode === 'ai' ? t('KI') : 'Code'} · ${triggerText(a, p)}`))
      row.appendChild(label)
      if (a.enabled === false) row.appendChild(el('span', 'auto-off', t('aus')))
      row.addEventListener('click', () => {
        current = a.id
        renderList()
        renderEditor()
      })
      list.appendChild(row)
    }
    if (!p.automations.length) list.appendChild(el('p', 'auto-empty', t('Noch keine Automation.')))
    list.appendChild(addButton(t('Automation'), () => {
      const a = newAutomation(p)
      p.automations.push(a)
      current = a.id
      renderList()
      renderEditor()
      editor.querySelector('.auto-name')?.focus()
    }))
  }

  const renderEditor = () => {
    const a = p.automations.find((x) => x.id === current)
    editor.replaceChildren()
    if (!a) {
      editor.appendChild(automationIntro())
      return
    }
    editor.appendChild(automationForm(p, a, () => renderList(), () => {
      p.automations = p.automations.filter((x) => x !== a)
      current = p.automations[0]?.id || null
      renderList()
      renderEditor()
    }))
  }

  renderList()
  renderEditor()
  box.append(head, main, foot)
  overlay.replaceChildren(box)
  overlay.hidden = false
  const onKey = (e) => {
    if (e.key === 'Escape' && !document.querySelector('.popover')) {
      e.stopPropagation()
      e.preventDefault()
      closeAutomations()
    }
  }
  const onClick = (e) => { if (e.target === overlay) closeAutomations() }
  document.addEventListener('keydown', onKey, true)
  overlay.addEventListener('click', onClick)
  dialog = { overlay, onKey, onClick, done }
}

function automationIntro () {
  const box = el('div', 'auto-intro')
  box.append(
    el('h3', null, t('Was eine Automation kann')),
    el('p', null, t('Sie läuft, wenn ein Ticket in die Pipeline kommt, ein bestimmter Schritt abgehakt wird, alle Schritte erledigt sind oder ein neuer Kommentar kommt – je Ticket und Anlass einmal.')),
    el('p', null, t('Selbst coden: ein Stück JavaScript im Sandkasten, ohne Netz. Es kann Notizen, Stati, Todos und Schritte setzen, Mail-Entwürfe öffnen, Meldungen zeigen und Daten lesen – nur über die Endpunkte, die unter KI-Endpunkte für Automationen an sind.')),
    el('p', null, t('KI machen lassen: Der AI Chat bekommt das Ticket und deine Anweisung und erledigt sie mit denselben Endpunkten. Was eine Bestätigung braucht (Kommentar in Jira, Einstellungen), kann eine Automation nie.')))
  return box
}

function automationForm (p, a, changedList, removeIt) {
  const form = el('div', 'auto-form')
  const uid = a.id

  // Name + an/aus
  const top = el('div', 'auto-top')
  const name = textInput(a.name, t('Name, z. B. Lieferung prüfen'), 'auto-name', (v) => { a.name = v; changedList() })
  const sw = el('label', 'auto-switch')
  const box = el('input', 'switch')
  box.type = 'checkbox'
  box.checked = a.enabled !== false
  box.addEventListener('change', () => { a.enabled = box.checked; changedList() })
  sw.append(el('span', null, t('An')), box)
  top.append(name, sw, smallButton(ICONS.x, t('Automation entfernen'), removeIt, { danger: true }))

  // Auslöser
  const when = el('div', 'auto-when')
  const trig = select(`auto-trigger-${uid}`, TRIGGERS.map((t) => [t.id, t.label]), a.trigger)
  const steps = p.steps.filter((s) => s.label.trim())
  const stepSel = select(`auto-step-${uid}`, steps.length ? steps.map((s) => [s.id, s.label]) : [['', t('(keine Schritte)')]], a.step || steps[0]?.id || '')
  if (a.trigger === 'step' && !a.step) a.step = steps[0]?.id || ''
  stepSel.hidden = a.trigger !== 'step'
  trig.querySelector('select').addEventListener('change', (e) => {
    a.trigger = e.target.value
    if (a.trigger === 'refresh') a.mode = 'code'
    if (a.trigger === 'step' && !a.step) a.step = steps[0]?.id || ''
    changedList()
    rebuild()
  })
  stepSel.querySelector('select').addEventListener('change', (e) => { a.step = e.target.value; changedList() })
  when.append(el('span', 'auto-label', t('Wann')), trig, stepSel)

  // Art: Code oder KI
  const kind = el('div', 'auto-kind ai-tabs')
  const modes = [['code', t('Selbst coden')], ['ai', t('KI machen lassen')]]
  for (const [id, label] of modes) {
    const b = el('button', a.mode === id ? 'active' : '', label)
    b.type = 'button'
    b.disabled = id === 'ai' && a.trigger === 'refresh'
    if (b.disabled) b.title = t('Bei jedem Abruf geht nur Code – die KI wäre dafür zu langsam')
    b.addEventListener('click', () => {
      a.mode = id
      changedList()
      rebuild()
    })
    kind.appendChild(b)
  }

  const content = el('div', 'auto-content')
  if (a.mode === 'ai') content.append(...aiPart(a))
  else content.append(...codePart(p, a))

  form.append(top, when, kind, content, testPart(p, a))
  initSegmented(kind)

  function rebuild () {
    form.replaceWith(automationForm(p, a, changedList, removeIt))
  }
  return form
}

function aiPart (a) {
  const area = el('textarea', 'auto-text')
  area.value = a.instruction || ''
  area.rows = 6
  area.placeholder = t('z. B. Wenn im Ticket steht, welches Modell bestellt wurde, schreib es als Notiz dazu und hake „Bestellt“ ab. Sonst nichts tun.')
  area.addEventListener('input', () => { a.instruction = area.value })
  return [
    area,
    el('p', 'auto-hint', t('Der AI Chat (lokal oder Claude, wie unter KI gewählt) liest das Ticket samt Kommentaren und führt die Anweisung aus. Er darf nur, was unter KI-Endpunkte bei „Automationen“ an ist – nie Kommentare in Jira oder Einstellungen.'))
  ]
}

function codePart (p, a) {
  const area = el('textarea', 'auto-text code')
  area.value = a.code || ''
  area.rows = 9
  area.spellcheck = false
  area.placeholder = t('// z. B.\nif (step?.label === \'Bestellt\') {\n  await hub.todo(`${ticket.key}: Lieferung in 5 Tagen prüfen`)\n}')
  area.addEventListener('input', () => { a.code = area.value })
  area.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return
    e.preventDefault()
    area.setRangeText('  ', area.selectionStart, area.selectionEnd, 'end')
    a.code = area.value
  })

  // Beschreibung → Code von der KI
  const ask = el('div', 'auto-ask')
  const describe = textInput(a.describe || '', t('Beschreibe, was passieren soll – die KI schreibt den Code'), 'grow', (v) => { a.describe = v })
  const write = el('button', 'btn btn-ghost', t('KI schreibt den Code'))
  write.type = 'button'
  const info = el('span', 'auto-ask-info')
  write.addEventListener('click', async () => {
    const text = (a.describe || '').trim()
    if (!text) { describe.focus(); return }
    write.disabled = true
    info.textContent = t('KI schreibt …')
    try {
      const res = await api.hubWriteCode(text, { pipeline: { id: p.id, name: p.name, steps: p.steps.map((s) => ({ id: s.id, label: s.label })) }, trigger: a.trigger, step: a.step })
      if (res.ok === false) throw new Error(res.error)
      a.code = res.code
      area.value = res.code
      info.textContent = t('Fertig – bitte durchlesen, dann testen.')
    } catch (err) {
      info.textContent = t('Ging nicht: {error}', { error: err.message })
    }
    write.disabled = false
  })
  ask.append(describe, write)
  // Beim Verlassen des Felds: Lässt sich der Code übersetzen?
  area.addEventListener('change', async () => {
    const problem = await checkCode(area.value)
    info.textContent = problem ? t('Syntaxfehler: {error}', { error: problem }) : ''
    info.classList.toggle('problem', !!problem)
  })

  const help = el('details', 'auto-help')
  help.append(el('summary', null, t('Was der Code kann')), el('pre', null, codeHelp()))
  return [area, ask, info, help]
}

function codeHelp () {
  return [
    t('Variablen: ticket { key, summary, status, reporter, assignee, url, lastComment }, pipeline { id, name, steps, params }, step (der abgehakte Schritt oder null)'),
    t('pipeline.params[\'Teamleitung\']       Wert eines eigenen Parameters'),
    '',
    t('await hub.note(key, text)            Notiz (nur Tickets ohne Pipeline)'),
    t('await hub.status(key, "Wartet")      eigener Status (ID oder Name)'),
    t('await hub.summary(key, text)         Zusammenfassung'),
    'await hub.todo(text)                 Todo',
    t('await hub.step(key, "Bestellt")      Schritt abhaken (false = Häkchen weg)'),
    t('await hub.pipeline(key, "Eintritt")  Ticket in eine andere Pipeline'),
    t('await hub.mail(to, betreff, text)    Mail-Entwurf öffnen – senden tust du'),
    t('await hub.notify(text, key)          Meldung unten links'),
    t('await hub.read("ticket", { ticket: key })  lesen wie die KI (calendar, docs, …)'),
    t('await hub.call("name", { … })        eigener Endpunkt'),
    t('hub.log(text)                        steht im Protokoll'),
    '',
    t('Kein Netz, kein DOM, höchstens 15 Sekunden. Jeder Aufruf nur, wenn sein Endpunkt'),
    t('unter Einstellungen → KI-Endpunkte für „Automationen“ an ist.')
  ].join('\n')
}

function testPart (p, a) {
  const wrap = el('div', 'auto-test')
  const keys = state.issues.filter((i) => pipelineOf(i.key)?.id === p.id).map((i) => [i.key, `${i.key} – ${(i.summary || '').slice(0, 50)}`])
  let key = keys[0]?.[0] || ''
  const pick = keys.length
    ? select(`auto-test-${a.id}`, keys, key)
    : textInput('', t('Ticket, z. B. ABC-123'), 'auto-test-key', (v) => { key = v.trim().toUpperCase() })
  pick.querySelector?.('select')?.addEventListener('change', (e) => { key = e.target.value })
  const go = el('button', 'btn btn-ghost', t('Jetzt testen'))
  go.type = 'button'
  go.title = t('Führt die Automation einmal für dieses Ticket aus – wirklich, nicht zum Schein')
  const out = el('div', 'auto-test-out')
  go.addEventListener('click', async () => {
    if (!/^[A-Z][A-Z0-9_]*-\d+$/.test(key)) { out.textContent = t('Erst ein Ticket wählen.'); return }
    go.disabled = true
    out.className = 'auto-test-out'
    out.textContent = t('Läuft …')
    const res = await testAutomation(a, p, key)
    out.classList.toggle('problem', !res.ok)
    out.textContent = `${res.ok ? '✓' : '✕'} ${res.text}`
    go.disabled = false
  })
  const row = el('div', 'auto-test-row')
  row.append(el('span', 'auto-label', 'Test'), pick, go)

  const runs = el('div', 'auto-runs')
  const paintRuns = (all = runLog()) => {
    const mine = all.filter((r) => r.id === a.id).slice(0, 5)
    runs.replaceChildren(...mine.map((r) => el('div', `auto-run${r.ok ? '' : ' problem'}`, `${new Date(r.at).toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'short' })} · ${r.key} · ${r.text}`)))
    runs.hidden = !mine.length
  }
  paintRuns()
  onRunLog((all) => { if (runs.isConnected) paintRuns(all) })
  wrap.append(row, out, runs)
  if (!endpointCatalog()) wrap.appendChild(el('p', 'auto-hint problem', t('Die Liste der Endpunkte fehlt noch – Code kann gerade nichts aufrufen.')))
  return wrap
}

/** Entwurf → Config: Leeres weg, Namen ergänzt. IDs bleiben – daran hängen die Häkchen. */
export function cleanPipelines (draft) {
  return draft
    .map((p) => ({
      ...p,
      name: (p.name || '').trim(),
      match: (p.match || '').trim(),
      params: cleanParams(p.params),
      steps: (p.steps || []).map((s) => ({ ...s, label: (s.label || '').trim() })).filter((s) => s.label),
      automations: (p.automations || [])
        .map(({ describe: _d, ...a }) => ({ ...a, name: (a.name || '').trim() || 'Automation' }))
        // Leer heisst: weder Code noch Anweisung – wer nur die Art wechselt, verliert nichts.
        .filter((a) => (a.code || '').trim() || (a.instruction || '').trim())
    }))
    .filter((p) => p.name || p.steps.length)
    .map((p) => ({ ...p, name: p.name || 'Pipeline' }))
}
