// Einstellungen → Pipeline: eigene Ticket-Pipelines anlegen. Eine Pipeline ist
// eine feste Liste von Schritten, die ein Ticket statt Notizen bekommt – sobald
// sein Titel eines der Wörter enthält, oder von Hand per Rechtsklick in der Liste.
// Bearbeitet wird ein Entwurf; gespeichert wird er erst mit „Speichern“ (settings.js).

import { state } from './state.js'
import { $, el, ICONS } from './util.js'
import { card, hint, field, editRow, textInput, smallButton, addButton } from './settings-parts.js'

const newId = (prefix) => `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`

/** Leere Pipeline mit einem ersten Schritt. */
export const newPipeline = () => ({ id: newId('p'), name: '', match: '', steps: [{ id: newId('s'), label: '' }] })

/** Tickets, die gerade in dieser Pipeline stehen. */
function ticketsIn (id) {
  return Object.values(state.ticketStatus).filter((e) => e?.checklist && (e.pipeline || 'notebook') === id).length
}

/** Seite aufbauen: Liste der Pipelines und „Pipeline hinzufügen“. */
export function buildPipelinePage (page, draft) {
  const list = el('div', 'pipe-list')
  list.id = 'pipeline-editor'
  page.append(
    list,
    card(addButton('Pipeline hinzufügen', () => {
      draft.push(newPipeline())
      renderPipelineEditor(draft)
      $('pipeline-editor').querySelector('.pipe-card:last-child .pipe-name input')?.focus()
    })),
    hint('Ein Ticket bekommt die erste Pipeline, deren Wort in seinem Titel steht – oder du wählst sie per Rechtsklick in der Ticketliste. ' +
      'Tickets mit Pipeline haben statt Notizen die Schritte zum Abhaken. Schritte umbenennen oder umsortieren behält die Häkchen.'))
}

export function renderPipelineEditor (draft) {
  const box = $('pipeline-editor')
  if (!box) return
  const rerender = () => renderPipelineEditor(draft)
  box.replaceChildren()

  if (!draft.length) {
    box.appendChild(card(el('p', 'pipe-empty', 'Noch keine Pipeline. Lege eine an, z. B. für Notebook-Anträge oder Eintritte: die Schritte, die du bei solchen Tickets immer abarbeitest.')))
  }

  draft.forEach((p, i) => {
    const name = textInput(p.name, 'z. B. Notebook-Antrag', '', (v) => { p.name = v })
    const match = textInput(p.match, 'z. B. new notebook request, neues notebook', '', (v) => { p.match = v })
    const nameField = field('Name', name)
    nameField.classList.add('pipe-name')
    const matchField = field('Titel enthält (mehrere durch Komma getrennt – leer = nur von Hand)', match)

    const head = el('div', 'pipe-head')
    head.append(nameField)
    if (p.kind === 'notebook') {
      const badge = el('span', 'role-badge', 'auto')
      badge.title = 'Bisherige Notebook-Checkliste: erkennt Freigabe, Bestellung und Lieferung selbst, die KI findet weitere Anträge, Bestell-Mail beim Schritt „bestellt“'
      head.appendChild(badge)
    }
    head.appendChild(smallButton(ICONS.x, 'Pipeline entfernen', () => {
      const used = ticketsIn(p.id)
      if (used && !confirm(`${used} Ticket(s) stehen in der Pipeline „${p.name || 'ohne Namen'}“.\n` +
        'Sie zeigen danach wieder Notizen; die Häkchen bleiben gespeichert, solange es die Pipeline nicht mehr gibt.\n\nTrotzdem entfernen?')) return
      draft.splice(i, 1)
      rerender()
    }, { danger: true }))

    const steps = el('div', 'edit-list pipe-steps')
    const renderSteps = () => {
      steps.replaceChildren()
      p.steps.forEach((s, j) => {
        const row = editRow(p.steps, j, steps, renderSteps)
        row.appendChild(el('span', 'pipe-step-no', String(j + 1)))
        row.appendChild(textInput(s.label, 'Schritt', 'grow', (v) => { s.label = v }))
        row.appendChild(smallButton(ICONS.x, 'Schritt entfernen', () => {
          p.steps.splice(j, 1)
          renderSteps()
        }, { danger: true }))
        steps.appendChild(row)
      })
      steps.dataset.rendered = '1'
    }
    renderSteps()

    const add = addButton('Schritt hinzufügen', () => {
      p.steps.push({ id: newId('s'), label: '' })
      renderSteps()
      steps.querySelector('.edit-row:last-child input')?.focus()
    })

    const node = card(head, matchField, el('div', 'look-label pipe-steps-label', 'Schritte'), steps, add)
    node.classList.add('pipe-card')
    box.appendChild(node)
  })
}

/** Entwurf → Config: Leeres weg, Namen ergänzt. IDs bleiben – daran hängen die Häkchen. */
export function cleanPipelines (draft) {
  return draft
    .map((p) => ({
      ...p,
      name: (p.name || '').trim(),
      match: (p.match || '').trim(),
      steps: (p.steps || []).map((s) => ({ ...s, label: (s.label || '').trim() })).filter((s) => s.label)
    }))
    .filter((p) => p.name || p.steps.length)
    .map((p) => ({ ...p, name: p.name || 'Pipeline' }))
}
