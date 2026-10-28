// Umschalter wie bei iOS: Unter den Knöpfen liegt eine Kapsel, die federnd
// zum aktiven Knopf gleitet, statt dass die Markierung springt. Die Knöpfe
// setzen weiter nur ihre Klasse „active“ – die Kapsel folgt von selbst
// (MutationObserver), auch bei geänderter Grösse (ResizeObserver).

import { el } from './util.js'

export function initSegmented (container) {
  if (container.classList.contains('segmented')) return
  container.classList.add('segmented')
  const pill = el('span', 'seg-pill')
  pill.setAttribute('aria-hidden', 'true')
  container.prepend(pill)

  let placed = false
  const place = () => {
    const active = container.querySelector(':scope > button.active')
    if (!active || !active.offsetWidth) {
      pill.style.opacity = '0'
      return
    }
    // Beim ersten Mal ohne Animation hinsetzen, danach gleiten.
    if (!placed) pill.style.transition = 'none'
    pill.style.opacity = '1'
    pill.style.width = `${active.offsetWidth}px`
    pill.style.transform = `translateX(${active.offsetLeft}px)`
    if (!placed) {
      void pill.offsetWidth
      pill.style.transition = ''
      placed = true
    }
  }

  new MutationObserver(place).observe(container, { subtree: true, attributes: true, attributeFilter: ['class'], childList: true })
  new ResizeObserver(place).observe(container)
  place()
}
