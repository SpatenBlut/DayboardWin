// Einstellungen → Pipeline → Parameter: was der HUB für diese Pipeline über die eigene Firma wissen
// muss (pipeline-params.js). Anlegen, ausfüllen, entfernen; bearbeitet wird der Entwurf der Pipeline.

import { api } from './api.js'
import { PARAM_TYPES, paramType, addableParams } from './pipeline-params.js'
import { TABLE_FIELDS } from './onboarding-table.js'
import { textInput, smallButton, addButton, select } from './settings-parts.js'
import { openPopover, menuItem } from './popover.js'
import { tabler } from './icons.js'
import { el, icon, ICONS } from './util.js'
import { t, tn } from './i18n.js'

let count = 0
const newId = () => `p-${Date.now().toString(36)}${(count++).toString(36)}`

/** Neuer Parameter mit leeren Werten. */
export function newParam (type) {
  return { id: newId(), type, ...(type === 'table' ? { value: '', columns: {}, gap: 2 } : type === 'sites' ? { rows: [] } : type === 'custom' ? { label: '', value: '' } : { value: '' }) }
}

/** Abschnitt „Parameter“ im Entwurf p. changed: nach jeder Änderung, die andere Teile der Seite betrifft. */
export function paramSection (p, changed) {
  p.params ??= []
  const box = el('div', 'pipe-params')
  const render = (focus) => {
    const rows = p.params.map((param) => paramRow(param, () => {
      p.params = p.params.filter((x) => x !== param)
      render()
      changed()
    }, changed))
    const add = addButton(t('Parameter hinzufügen'), () => {
      const menu = el('div', 'param-menu')
      for (const type of addableParams(p)) {
        menu.appendChild(menuItem(type.label, () => {
          const param = newParam(type.type)
          p.params.push(param)
          render(param.id)
          changed()
        }))
      }
      openPopover(menu, { anchor: add })
    })
    box.replaceChildren(
      ...(rows.length ? rows : [el('p', 'pipe-empty', t('Keine Parameter. Hier gibst du dem HUB, was er über deine Firma wissen muss, z. B. wo die Tabelle liegt.'))]),
      add)
    if (focus) box.querySelector(`[data-param="${focus}"] input`)?.focus()
  }
  render()
  return box
}

function paramRow (param, remove, changed) {
  const type = paramType(param.type) || PARAM_TYPES.at(-1)
  const row = el('div', 'pipe-param')
  row.dataset.param = param.id
  const head = el('div', 'param-head')
  head.appendChild(icon(tabler(type.icon, 16, 'param-icon')))
  if (param.type === 'custom') {
    head.append(textInput(param.label, t('Name, z. B. Teamleitung'), 'param-name', (v) => { param.label = v }),
      textInput(param.value, t('Wert'), 'param-value', (v) => { param.value = v }))
  } else {
    const label = el('span', 'param-label', type.label)
    label.title = type.hint
    head.appendChild(label)
    if (type.input) {
      const input = textInput(param.value, type.placeholder, 'param-value', (v) => { param.value = v })
      input.setAttribute('aria-label', type.label)
      head.appendChild(input)
    } else head.appendChild(el('span', 'param-hint', type.hint))
  }
  head.appendChild(smallButton(ICONS.x, t('Parameter entfernen'), remove, { danger: true }))
  row.appendChild(head)
  if (type.input) row.appendChild(el('p', 'param-hint below', type.hint))
  const extra = { table: tableExtra, sites: sitesExtra, order: orderExtra }[param.type]
  if (extra) row.appendChild(extra(param, changed))
  return row
}

/** Excel: welche Spalte was ist. Die Überschriften liest der HUB aus der Tabelle, bekannte ordnet er selbst zu. */
function tableExtra (param) {
  param.columns ??= {}
  const box = el('div', 'param-extra')
  const own = () => Object.values(param.columns).filter(Boolean).length
  const info = el('span', 'param-hint')
  const grid = el('div', 'param-columns')
  grid.hidden = true
  const summary = () => { info.textContent = own() ? tn(own(), '{n} Spalte von Hand zugeordnet', '{n} Spalten von Hand zugeordnet') : t('Bekannte Spalten findet der HUB selbst.') }
  summary()

  const show = (res) => {
    grid.replaceChildren()
    for (const field of TABLE_FIELDS) {
      const found = res.matched[field.id]
      const chosen = param.columns[field.id] || ''
      const titles = chosen && chosen !== '-' && !res.titles.includes(chosen) ? [...res.titles, chosen] : res.titles
      const options = [['', found && !chosen ? t('automatisch: {title}', { title: found }) : chosen ? t('automatisch') : t('nicht gefunden')], ...(field.required ? [] : [['-', t('gibt es nicht')]]), ...titles.map((title) => [title, title])]
      const pick = select('', options, chosen) // ohne ID: Felder mit ID zählt settings.js als eigene Einstellung
      pick.classList.add('field') // gleiches Aussehen wie die übrigen Auswahlfelder
      pick.querySelector('select').addEventListener('change', (e) => {
        if (e.target.value) param.columns[field.id] = e.target.value
        else delete param.columns[field.id]
        summary()
      })
      const label = el('span', `param-column${field.required && !found && !chosen ? ' missing' : ''}`, field.label + (field.required ? ' *' : ''))
      grid.append(label, pick)
    }
    const gap = el('input', 'param-gap')
    gap.type = 'number'
    gap.min = '0'
    gap.max = '20'
    gap.value = String(param.gap ?? 2)
    gap.addEventListener('input', () => { param.gap = Number.parseInt(gap.value, 10) })
    grid.append(el('span', 'param-column', t('Leere Zeilen zwischen zwei Monaten')), gap)
    grid.hidden = false
  }

  const load = el('button', 'btn btn-ghost', t('Spalten zuordnen'))
  load.type = 'button'
  load.title = t('Liest nur die Überschriften der Tabelle. Spalten mit Passwörtern zeigt und liest der HUB nie.')
  load.addEventListener('click', async () => {
    load.disabled = true
    info.classList.remove('problem')
    info.textContent = t('Liest die Überschriften …')
    try {
      const res = await api.onboardingTableColumns(param)
      if (!res.ok) throw new Error(res.error)
      show(res)
      info.textContent = t('Blatt „{sheet}“. Felder mit * braucht es, der Rest ist freiwillig.', { sheet: res.sheet })
    } catch (err) {
      info.textContent = err.message
      info.classList.add('problem')
    }
    load.disabled = false
  })
  const row = el('div', 'param-line')
  row.append(load, info)
  box.append(row, grid)
  return box
}

/** Standorte: Name wie in der Tabelle, Gruppe im AD, und ob dort etwas vor Ort zu tun ist. */
function sitesExtra (param, changed) {
  param.rows ??= []
  const box = el('div', 'param-extra')
  const render = () => {
    box.replaceChildren()
    if (param.rows.length) {
      const head = el('div', 'param-site head')
      head.append(el('span', null, t('Name')), el('span', null, t('Gruppe im AD (freiwillig)')), el('span', null, t('Vor Ort')), el('span'))
      box.appendChild(head)
    }
    for (const site of param.rows) {
      const row = el('div', 'param-site')
      const onsite = el('input', 'switch')
      onsite.type = 'checkbox'
      onsite.checked = !site.remote
      onsite.title = t('Aus: An diesem Standort machst du nichts vor Ort. Schritte „nur vor Ort“ fallen dort weg, Schritte „nur remote“ kommen dazu.')
      onsite.addEventListener('change', () => { site.remote = !onsite.checked; changed() })
      row.append(
        textInput(site.name, t('z. B. Bern'), '', (v) => { site.name = v }),
        textInput(site.group, t('z. B. firma-bern'), '', (v) => { site.group = v }),
        onsite,
        smallButton(ICONS.x, t('Standort entfernen'), () => { param.rows = param.rows.filter((x) => x !== site); render(); changed() }, { danger: true }))
      box.appendChild(row)
    }
    box.appendChild(addButton(t('Standort hinzufügen'), () => {
      param.rows.push({ name: '', group: '', remote: false })
      render()
      changed()
      box.querySelector('.param-site:last-of-type input')?.focus()
    }))
  }
  render()
  return box
}

function orderExtra (param) {
  const box = el('div', 'param-extra')
  const row = el('label', 'param-line')
  row.append(el('span', 'param-hint', t('Anrede in der Mail')), textInput(param.greeting, 'Hallo', 'param-greeting', (v) => { param.greeting = v }))
  box.appendChild(row)
  return box
}
