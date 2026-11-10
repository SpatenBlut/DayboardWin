// Eingabe der beiden KI-Chats über das Textfeld hinaus: Bilder an einer Nachricht,
// Befehle mit „/“ und die Warteschlange für Nachrichten, die während einer Antwort entstehen.

import { el, icon } from './util.js'

/* ---------------------------------------------------------------- bilder */

const MAX_IMAGES = 6
const MAX_SIDE = 1568
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']
const ATTACH_ICON = '<svg width="18" height="18" viewBox="0 0 20 20" aria-hidden="true"><rect x="2.5" y="3.5" width="15" height="13" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="7" cy="8" r="1.4" fill="currentColor"/><path d="M3 14.5l4.2-4 3 2.8 2.6-2.3 4.2 3.8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>'

/** Bild auf höchstens 1568 Pixel verkleinern und als JPEG-Daten-URL liefern: So bleibt der Chat klein, und jedes Modell nimmt es an. */
async function shrink (file) {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#fff' // durchsichtige Stellen würden im JPEG schwarz
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close?.()
  return canvas.toDataURL('image/jpeg', 0.9)
}

/**
 * Bilder an eine Nachricht hängen: Knopf links vom Textfeld, Einfügen aus der Zwischenablage
 * und Hineinziehen. Die Vorschau steht über dem Textfeld, × entfernt ein Bild wieder.
 */
export function attachments (form, input) {
  let images = []
  const strip = el('div', 'ac-attachments')
  strip.hidden = true
  form.prepend(strip)

  const picker = el('input')
  picker.type = 'file'
  picker.accept = IMAGE_TYPES.join(',')
  picker.multiple = true
  picker.hidden = true
  const button = el('button', 'ac-attach-btn')
  button.type = 'button'
  button.title = 'Bild anhängen. Geht auch mit Einfügen (Strg+V) oder Hineinziehen.'
  button.setAttribute('aria-label', 'Bild anhängen')
  button.appendChild(icon(ATTACH_ICON))
  button.addEventListener('click', () => picker.click())
  form.insertBefore(button, input)
  form.appendChild(picker)

  const render = () => {
    strip.hidden = !images.length
    strip.replaceChildren(...images.map((url, i) => {
      const item = el('div', 'ac-attachment')
      const img = el('img')
      img.src = url
      img.alt = `Bild ${i + 1}`
      const remove = el('button', 'ac-attachment-remove', '×')
      remove.type = 'button'
      remove.title = 'Bild entfernen'
      remove.addEventListener('click', () => {
        images.splice(i, 1)
        render()
        input.focus()
      })
      item.append(img, remove)
      return item
    }))
  }

  const add = async (files) => {
    for (const file of files) {
      if (!IMAGE_TYPES.includes(file.type) || images.length >= MAX_IMAGES) continue
      try {
        images.push(await shrink(file))
      } catch { /* kein lesbares Bild */ }
    }
    render()
    input.focus()
  }

  picker.addEventListener('change', () => {
    add([...picker.files])
    picker.value = ''
  })
  input.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files || [])].filter((f) => IMAGE_TYPES.includes(f.type))
    if (!files.length) return
    e.preventDefault()
    add(files)
  })
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files')
  form.addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return
    e.preventDefault()
    form.classList.add('dropping')
  })
  form.addEventListener('dragleave', () => form.classList.remove('dropping'))
  form.addEventListener('drop', (e) => {
    form.classList.remove('dropping')
    if (!hasFiles(e)) return
    e.preventDefault()
    add([...e.dataTransfer.files])
  })

  return {
    count: () => images.length,
    /** Die angehängten Bilder herausnehmen (beim Senden). */
    take () {
      const taken = images
      images = []
      render()
      return taken
    },
    set (list) {
      images = list.slice(0, MAX_IMAGES)
      render()
    },
    pick: () => picker.click()
  }
}

/** Inhalt einer eigenen Nachricht im Verlauf: Bilder, darunter der Text. Ein Klick vergrössert ein Bild. */
export function userParts (msg) {
  const parts = []
  if (msg.images?.length) {
    const row = el('div', 'ac-images')
    for (const url of msg.images) {
      const img = el('img')
      img.src = url
      img.alt = 'Angehängtes Bild'
      img.title = 'Klicken zum Vergrössern'
      img.addEventListener('click', () => img.classList.toggle('large'))
      row.appendChild(img)
    }
    parts.push(row)
  }
  if (msg.content) parts.push(el('div', 'ac-bubble', msg.content))
  return parts
}

/** Nachricht für den Host: Rolle, Text und, falls vorhanden, die Bilder. */
export const withImages = (m, content = m.content) => m.images?.length ? { role: m.role, content, images: m.images } : { role: m.role, content }

/* --------------------------------------------------------------- befehle */

/**
 * Befehle mit „/“ am Anfang des Textfelds. commands() liefert [{ name, hint, arg?, run(rest) }].
 * Beim Tippen erscheint die passende Liste; Enter oder Tab wählt. Passt nichts aus der Liste,
 * bleibt der Text eine gewöhnliche Nachricht: parse() erkennt nur genau die Namen der Liste.
 */
export function slashMenu (form, input, commands) {
  const menu = el('div', 'ac-slash')
  menu.hidden = true
  menu.setAttribute('role', 'listbox')
  form.appendChild(menu)
  let shown = []
  let active = 0

  const hide = () => {
    shown = []
    menu.hidden = true
  }

  const pick = (cmd) => {
    hide()
    input.value = cmd.arg ? `/${cmd.name} ` : ''
    input.dispatchEvent(new Event('input'))
    input.focus()
    if (!cmd.arg) cmd.run('')
  }

  const render = () => {
    menu.hidden = !shown.length
    menu.replaceChildren(...shown.map((cmd, i) => {
      const row = el('div', `ac-slash-item${i === active ? ' active' : ''}`)
      row.setAttribute('role', 'option')
      row.setAttribute('aria-selected', String(i === active))
      row.append(el('span', 'ac-slash-name', `/${cmd.name}${cmd.arg ? ` ${cmd.arg}` : ''}`), el('span', 'ac-slash-hint', cmd.hint))
      // mousedown statt click: Das Textfeld soll den Fokus nicht verlieren.
      row.addEventListener('mousedown', (e) => {
        e.preventDefault()
        pick(cmd)
      })
      return row
    }))
    menu.querySelector('.active')?.scrollIntoView({ block: 'nearest' })
  }

  const refresh = () => {
    // Nur solange erst der Befehl selbst getippt wird: „/“ plus Buchstaben, noch kein Leerzeichen.
    const typed = /^\/(\S*)$/.exec(input.value)
    if (!typed) return hide()
    const word = typed[1].toLowerCase()
    const all = commands()
    shown = [...all.filter((c) => c.name.startsWith(word)), ...all.filter((c) => !c.name.startsWith(word) && c.name.includes(word))]
    active = Math.min(active, Math.max(0, shown.length - 1))
    render()
  }

  input.addEventListener('input', () => {
    active = 0
    refresh()
  })
  input.addEventListener('blur', hide)

  return {
    /** Tasten für die offene Liste. true: verarbeitet, der Chat soll nichts weiter damit tun. */
    onKey (e) {
      if (menu.hidden || e.isComposing) return false
      // Die Liste gilt nur für das, was gerade im Feld steht.
      if (!/^\/(\S*)$/.test(input.value)) {
        hide()
        return false
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        active = (active + (e.key === 'ArrowDown' ? 1 : shown.length - 1)) % shown.length
        render()
      } else if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
        pick(shown[active])
      } else if (e.key === 'Escape') {
        hide()
      } else {
        return false
      }
      e.preventDefault()
      e.stopPropagation()
      return true
    },
    /** Ist der Text ein Befehl aus der Liste? Dann { cmd, rest }, sonst null. */
    parse (text) {
      const typed = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(text.trim())
      const cmd = typed && commands().find((c) => c.name === typed[1].toLowerCase())
      return cmd ? { cmd, rest: (typed[2] || '').trim() } : null
    }
  }
}

/* ------------------------------------------------------------ warteschlange */

/**
 * Nachrichten, die du schreibst, während die KI noch antwortet: Sie warten über dem Textfeld
 * und gehen der Reihe nach hinaus, sobald die laufende Antwort fertig ist. × nimmt eine zurück.
 */
export function sendQueue (form) {
  let items = []
  const box = el('div', 'ac-queue')
  box.hidden = true
  form.prepend(box)

  const render = () => {
    box.hidden = !items.length
    box.replaceChildren(...items.map((item) => {
      const row = el('div', 'ac-queued')
      const count = item.images.length
      const label = [item.text.replace(/\s+/g, ' '), count ? `(${count} ${count === 1 ? 'Bild' : 'Bilder'})` : ''].filter(Boolean).join(' ')
      const remove = el('button', 'ac-queued-remove', '×')
      remove.type = 'button'
      remove.title = 'Nicht senden'
      remove.addEventListener('click', () => {
        items = items.filter((i) => i !== item)
        render()
      })
      row.append(el('span', 'ac-queued-mark', 'Wartet'), el('span', 'ac-queued-text', label), remove)
      return row
    }))
  }

  return {
    size: () => items.length,
    push (item) {
      items.push(item)
      render()
    },
    shift () {
      const item = items.shift()
      render()
      return item
    },
    /** Alles herausnehmen, ohne zu senden (Stop, Chatwechsel). */
    drain () {
      const all = items
      items = []
      render()
      return all
    }
  }
}

/** Nach einem Stop: Was noch wartete, kommt zurück ins Textfeld statt von selbst hinauszugehen. */
export function restoreQueued (queue, attach, input) {
  const waiting = queue.drain()
  if (!waiting.length) return
  input.value = [...waiting.map((w) => w.text), input.value].filter(Boolean).join('\n')
  input.dispatchEvent(new Event('input'))
  const images = waiting.flatMap((w) => w.images)
  if (images.length) attach.set(images)
}

/**
 * /verbessern <Text>: Der Text danach wird sprachlich verbessert (E-Mail, Teams …). Nichts mit Tickets;
 * es ist eine gewöhnliche Nachricht an das Modell, submit reiht sie wie jede andere ein.
 */
export const improveCommand = (submit) => ({
  name: 'verbessern',
  arg: '<Text>',
  hint: 'Den Text danach verbessern (E-Mail, Teams …)',
  run (rest) {
    if (!rest) return
    submit({
      text: `Verbessere diesen Text: Rechtschreibung, Grammatik, Ausdruck und Ton, ohne den Inhalt zu ändern. Behalte die Sprache und die Anrede des Textes bei. Antworte nur mit dem verbesserten Text, ohne Erklärung.\n\n${rest}`,
      images: []
    })
  }
})
