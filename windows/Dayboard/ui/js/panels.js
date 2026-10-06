// Gemeinsame Zustände der Panels: Laden, Fehler, leer.

import { el } from './util.js'

export function renderState (container, kind, message, onRetry) {
  container.replaceChildren()

  if (kind === 'loading') {
    for (let i = 0; i < 3; i++) {
      const row = el('div', 'skeleton')
      row.style.opacity = String(1 - i * 0.25)
      container.appendChild(row)
    }
    return
  }

  if (kind === 'error') {
    const box = el('div', 'error', message)
    if (onRetry) {
      const btn = el('button', null, 'Erneut versuchen')
      btn.addEventListener('click', onRetry)
      box.appendChild(btn)
    }
    container.appendChild(box)
    return
  }

  container.appendChild(el('div', 'empty', message))
}
