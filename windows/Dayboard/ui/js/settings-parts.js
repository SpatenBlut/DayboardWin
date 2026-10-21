// Bausteine der Einstellungen: Felder, Schalter, Knöpfe, ziehbare Zeilen.

import { el, icon, ICONS, validColor, startRowDrag } from './util.js'

export const hint = (text) => el('p', 'hint', text)

export function card (...children) {
  const node = el('div', 'set-card')
  node.append(...children)
  return node
}

export function field (label, control) {
  const wrap = el('label', 'field')
  wrap.append(el('span', 'field-label', label), control)
  return wrap
}

export function input (id, value, { type = 'text', placeholder = '' } = {}) {
  const node = el('input')
  node.id = id
  node.type = type
  node.value = value ?? ''
  node.placeholder = placeholder
  return node
}

export function select (id, options, value) {
  const node = el('select')
  node.id = id
  for (const [v, label] of options) {
    const option = el('option', null, label)
    option.value = String(v)
    node.appendChild(option)
  }
  node.value = String(value)
  return node
}

/** Zeile mit Text links und Schalter rechts. */
export function switchRow (id, label, description, checked) {
  const wrap = el('label', 'switch-row')
  const text = el('span', 'switch-text')
  text.appendChild(el('span', 'switch-label', label))
  if (description) text.appendChild(el('span', 'switch-desc', description))
  const box = el('input', 'switch')
  box.type = 'checkbox'
  box.id = id
  box.checked = !!checked
  wrap.append(text, box)
  return wrap
}

export function smallButton (svgMarkup, title, onClick, { danger = false } = {}) {
  const btn = el('button', `edit-btn${danger ? ' danger' : ''}`)
  btn.type = 'button'
  btn.title = title
  btn.appendChild(icon(svgMarkup))
  btn.addEventListener('click', onClick)
  return btn
}

export function addButton (label, onClick) {
  const btn = el('button', 'add-btn')
  btn.type = 'button'
  btn.append(icon(ICONS.plus), document.createTextNode(label))
  btn.addEventListener('click', onClick)
  return btn
}

export function colorInput (value, onChange) {
  const node = el('input', 'edit-color')
  node.type = 'color'
  node.value = validColor(value)
  node.title = 'Farbe'
  node.addEventListener('input', () => onChange(node.value))
  return node
}

export function textInput (value, placeholder, className, onChange) {
  const node = el('input', className)
  node.type = 'text'
  node.value = value || ''
  node.placeholder = placeholder
  node.addEventListener('input', () => onChange(node.value))
  return node
}

/** Bearbeitbare Zeile, am Griff (oder freier Fläche) in die neue Reihenfolge ziehbar. */
export function editRow (list, index, box, rerender) {
  const row = el('div', 'edit-row')
  row.dataset.index = String(index)
  // Nach dem ersten Aufbau nicht erneut einblenden (Ziehen, Hinzufügen, Entfernen).
  if (box.dataset.rendered) row.style.animation = 'none'
  const grip = el('span', 'edit-grip')
  grip.title = 'Ziehen zum Sortieren'
  grip.appendChild(icon(ICONS.grip))
  row.appendChild(grip)
  row.addEventListener('pointerdown', (e) => startRowDrag(e, row, box, (order) => {
    const moved = order.map((r) => list[Number(r.dataset.index)])
    list.splice(0, list.length, ...moved)
    rerender()
  }))
  return row
}

/** Name und Beschreibung des festen Standards – nur die Farbe lässt sich ändern. */
export function fixedLabel (label, description) {
  const wrap = el('span', 'edit-fixed')
  wrap.append(el('strong', 'edit-fixed-label', label), el('span', 'edit-fixed-desc', description))
  return wrap
}
