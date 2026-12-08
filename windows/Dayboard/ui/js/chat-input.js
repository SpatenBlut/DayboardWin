// Eingabe der beiden KI-Chats über das Textfeld hinaus: Bilder an einer Nachricht,
// Befehle mit „/“ und die Warteschlange für Nachrichten, die während einer Antwort entstehen.

import { el, icon } from './util.js'
import { api } from './api.js'
import { t, tn, locale } from './i18n.js'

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

const CLIP_ICON = '<svg width="18" height="18" viewBox="0 0 20 20" aria-hidden="true"><path d="M15.5 9.2l-5.6 5.6a3.6 3.6 0 0 1-5.1-5.1l6-6a2.4 2.4 0 0 1 3.4 3.4l-6 6a1.2 1.2 0 0 1-1.7-1.7l5.4-5.4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>'
const MAX_PATHS = 20
const FOLDER_ICON = '<svg class="ac-path-icon" width="15" height="15" viewBox="0 0 20 20" aria-hidden="true"><path d="M2.5 5.5a1.5 1.5 0 0 1 1.5-1.5h3.6l1.8 2h6.6a1.5 1.5 0 0 1 1.5 1.5v7a1.5 1.5 0 0 1-1.5 1.5H4a1.5 1.5 0 0 1-1.5-1.5z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>'
const FILE_ICON = '<svg class="ac-path-icon" width="15" height="15" viewBox="0 0 20 20" aria-hidden="true"><path d="M5.5 2.5h6l4 4v10a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-13a1 1 0 0 1 1-1z M11.5 2.5v4h4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>'

/** „12 KB“, „3,4 MB“: Grösse einer angehängten Datei. */
const fileSize = (n) => n >= 1_000_000 ? `${(n / 1_000_000).toLocaleString(locale(), { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(n / 1000))} KB`

/** Kleines Kärtchen für eine angehängte Datei oder einen Ordner. */
export function pathChip (p) {
  const chip = el('div', `ac-path ${p.kind === 'folder' ? 'folder' : 'file'}`)
  chip.title = p.path
  chip.append(icon(p.kind === 'folder' ? FOLDER_ICON : FILE_ICON), el('span', 'ac-path-name', p.name))
  if (p.kind !== 'folder' && p.size != null) chip.appendChild(el('span', 'ac-path-size', fileSize(p.size)))
  return chip
}

/**
 * Bilder an eine Nachricht hängen: Knopf links vom Textfeld, Einfügen aus der Zwischenablage
 * und Hineinziehen. Die Vorschau steht über dem Textfeld, × entfernt ein Bild wieder.
 * Mit { paths: true } (KI-Chat) auch Dateien und Ordner: Es gehen nur ihre Pfade mit,
 * lesen tut sie das Modell (Claude mit seinen Lese-Werkzeugen, siehe ChatPaths.cs).
 */
export function attachments (form, input, { paths: withPaths = false } = {}) {
  let images = []
  let paths = []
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
  button.title = withPaths
    ? t('Bild, Dateien oder Ordner anhängen. Geht auch mit Hineinziehen. Ganze Ordner liest nur Claude.')
    : t('Bild anhängen. Geht auch mit Einfügen (Strg+V) oder Hineinziehen.')
  button.setAttribute('aria-label', withPaths ? t('Anhängen') : t('Bild anhängen'))
  button.appendChild(icon(withPaths ? CLIP_ICON : ATTACH_ICON))
  form.insertBefore(button, input)
  form.appendChild(picker)

  const addPaths = (list) => {
    for (const p of list || []) {
      if (paths.length >= MAX_PATHS || paths.some((q) => q.path.toLowerCase() === p.path.toLowerCase())) continue
      paths.push(p)
    }
    render()
    input.focus()
  }
  const pickPaths = async (kind) => {
    try {
      addPaths(await api.aiPickPaths(kind))
    } catch (err) {
      api.log(`anhängen FEHLER: ${err.message}`)
    }
  }

  // Hineingezogenes: Lehnt WebView2 etwas ab (kein Pfad auf der Festplatte), einzeln versuchen,
  // und für den Rest den Ordner-Dialog öffnen.
  const dropPaths = async (files) => {
    try {
      addPaths(await api.aiDroppedPaths(files))
      return
    } catch (err) {
      api.log(`anhängen: zusammen abgelehnt (${err.message})`)
    }
    let missed = 0
    for (const file of files) {
      try {
        addPaths(await api.aiDroppedPaths([file]))
      } catch {
        missed++
      }
    }
    if (missed) pickPaths('folder')
  }

  // Mit Pfaden: kleines Menü am Knopf (Bild, Dateien, Ordner).
  let menu = null
  if (withPaths) {
    menu = el('div', 'ac-attach-menu')
    menu.hidden = true
    for (const [label, run] of [[t('Bild …'), () => picker.click()], [t('Dateien …'), () => pickPaths('file')], [t('Ordner …'), () => pickPaths('folder')]]) {
      const item = el('button', 'ac-attach-item', label)
      item.type = 'button'
      item.addEventListener('click', () => {
        menu.hidden = true
        run()
      })
      menu.appendChild(item)
    }
    form.appendChild(menu)
    document.addEventListener('mousedown', (e) => {
      if (!menu.hidden && !menu.contains(e.target) && !button.contains(e.target)) menu.hidden = true
    })
  }
  button.addEventListener('click', () => {
    if (menu) menu.hidden = !menu.hidden
    else picker.click()
  })

  const render = () => {
    strip.hidden = !images.length && !paths.length
    const chips = paths.map((p, i) => {
      const chip = pathChip(p)
      const remove = el('button', 'ac-path-remove', '×')
      remove.type = 'button'
      remove.title = p.kind === 'folder' ? t('Ordner entfernen') : t('Datei entfernen')
      remove.addEventListener('click', () => {
        paths.splice(i, 1)
        render()
        input.focus()
      })
      chip.appendChild(remove)
      return chip
    })
    strip.replaceChildren(...chips, ...images.map((url, i) => {
      const item = el('div', 'ac-attachment')
      const img = el('img')
      img.src = url
      img.alt = t('Bild {n}', { n: i + 1 })
      const remove = el('button', 'ac-attachment-remove', '×')
      remove.type = 'button'
      remove.title = t('Bild entfernen')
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
  // Ablegen geht auf der ganzen Chat-Spalte (Verlauf und Eingabe), nicht nur auf dem Textfeld.
  const zone = form.parentElement || form
  zone.classList.add('ac-drop-zone')
  const leave = () => zone.classList.remove('dropping')
  zone.addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
    zone.classList.add('dropping')
  })
  zone.addEventListener('dragleave', (e) => {
    if (!zone.contains(e.relatedTarget)) leave()
  })
  zone.addEventListener('drop', (e) => {
    leave()
    if (!hasFiles(e)) return
    e.preventDefault()
    const files = [...e.dataTransfer.files]
    if (!withPaths) return add(files)
    // Bilder wie bisher als Bild, alles andere (auch Ordner) als Pfad – den kennt nur der Host.
    add(files.filter((f) => IMAGE_TYPES.includes(f.type)))
    const others = files.filter((f) => !IMAGE_TYPES.includes(f.type))
    if (others.length) dropPaths(others)
  })

  return {
    count: () => images.length + paths.length,
    /** Die angehängten Dateien und Ordner herausnehmen (beim Senden). */
    takePaths () {
      const taken = paths
      paths = []
      render()
      return taken
    },
    setPaths (list) {
      paths = list.slice(0, MAX_PATHS)
      render()
    },
    pickPaths,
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
      img.alt = t('Angehängtes Bild')
      img.title = t('Klicken zum Vergrössern')
      img.addEventListener('click', () => img.classList.toggle('large'))
      row.appendChild(img)
    }
    parts.push(row)
  }
  if (msg.paths?.length) {
    const row = el('div', 'ac-paths')
    row.append(...msg.paths.map(pathChip))
    parts.push(row)
  }
  if (msg.content) parts.push(el('div', 'ac-bubble', msg.content))
  return parts
}

/** Nachricht für den Host: Rolle, Text und, falls vorhanden, die Bilder. */
export function withImages (m, content = m.content) {
  const out = { role: m.role, content }
  if (m.images?.length) out.images = m.images
  if (m.paths?.length) out.paths = m.paths
  return out
}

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
      const files = item.paths?.length || 0
      const label = [item.text.replace(/\s+/g, ' '), count ? tn(count, '({n} Bild)', '({n} Bilder)') : '', files ? tn(files, '({n} Anhang)', '({n} Anhänge)') : ''].filter(Boolean).join(' ')
      const remove = el('button', 'ac-queued-remove', '×')
      remove.type = 'button'
      remove.title = t('Nicht senden')
      remove.addEventListener('click', () => {
        items = items.filter((i) => i !== item)
        render()
      })
      row.append(el('span', 'ac-queued-mark', t('Wartet')), el('span', 'ac-queued-text', label), remove)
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
  const paths = waiting.flatMap((w) => w.paths || [])
  if (paths.length) attach.setPaths(paths)
}

/**
 * /verbessern <Text>: Der Text danach wird sprachlich verbessert (E-Mail, Teams …). Nichts mit Tickets;
 * es ist eine gewöhnliche Nachricht an das Modell, submit reiht sie wie jede andere ein.
 */
export const improveCommand = (submit) => ({
  name: t('/verbessern').slice(1), // /verbessern bzw. /improve
  arg: t('<Text>'),
  hint: t('Den Text danach verbessern (E-Mail, Teams …)'),
  run (rest) {
    if (!rest) return
    submit({
      text: `${t('Verbessere diesen Text: Rechtschreibung, Grammatik, Ausdruck und Ton, ohne den Inhalt zu ändern. Behalte die Sprache und die Anrede des Textes bei. Antworte nur mit dem verbesserten Text, ohne Erklärung.')}\n\n${rest}`,
      images: []
    })
  }
})
