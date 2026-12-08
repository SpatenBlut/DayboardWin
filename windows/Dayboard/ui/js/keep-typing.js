// Tippen überlebt das Neuzeichnen – an einer Stelle für die ganze Oberfläche.
//
// Holt der HUB neue Daten (Abruf im Hintergrund, Takt, Speichern), bauen Listen, Tickets und
// Fenster ihre Bereiche neu auf. Ein Feld, in dem gerade getippt wird, verlöre dabei Fokus,
// Cursor und – wo es keinen eigenen Entwurf führt – den Text.
//
// Darum: Wird ein Textfeld mit Inhalt oder Fokus entfernt und im selben Zug unter demselben
// Elternteil ein gleichartiges eingefügt, ist es dasselbe Feld. Das neue bekommt den Text
// (nur wenn es leer ist), den Fokus und die Cursorposition. Ein Wechsel zu einem anderen
// Ticket fügt das Feld erst später ein (nach dem Laden) – dorthin wird nichts übertragen.

const TEXT = 'textarea, input:not([type]), input[type=text], input[type=search], input[type=url], input[type=email], input[type=number]'

/** Zuletzt fokussiertes Textfeld – bleibt gesetzt, wenn es beim Neuzeichnen verschwindet. */
let focused = null

/**
 * Neuzeichnen als Folge einer Taste oder eines Klicks (Enter speichert, „Senden“ …):
 * Dann hat das Werkzeug den Text verarbeitet – nicht zurückholen. Abrufe im Hintergrund
 * kommen nie aus einem solchen Ereignis.
 */
let userAction = false

const isText = (node) => node instanceof Element && node.matches(TEXT)

/** Woran man „dasselbe Feld“ im neu gebauten Bereich erkennt. */
function signature (field) {
  const data = Object.entries(field.dataset).map(([k, v]) => `${k}=${v}`).join(',')
  return [field.tagName, field.type, field.name, field.id, field.getAttribute('aria-label'), field.placeholder, field.className, data].join('|')
}

function fieldsIn (node) {
  if (!(node instanceof Element)) return []
  return isText(node) ? [node] : [...node.querySelectorAll(TEXT)]
}

function onMutations (records) {
  const gone = []
  for (const record of records) {
    for (const node of record.removedNodes) {
      for (const field of fieldsIn(node)) {
        const wasFocused = focused === field
        if (!field.value && !wasFocused) continue
        let start = null
        let end = null
        let dir = 'none'
        try {
          start = field.selectionStart
          end = field.selectionEnd
          dir = field.selectionDirection
        } catch {
          // type=number/email kennt keine Auswahl
        }
        gone.push({ parent: record.target, sig: signature(field), value: field.value, wasFocused, start, end, dir })
      }
    }
  }
  if (!gone.length) return

  const added = []
  for (const record of records) {
    for (const node of record.addedNodes) {
      for (const field of fieldsIn(node)) added.push({ parent: record.target, sig: signature(field), field, used: false })
    }
  }

  for (const old of gone) {
    const match = added.find((a) => !a.used && a.parent === old.parent && a.sig === old.sig && a.field.isConnected)
    if (!match) continue
    match.used = true
    const field = match.field
    if (!field.value && old.value && !userAction) {
      field.value = old.value
      // Damit das Werkzeug seinen eigenen Stand nachzieht (Entwurf, Knopf „Hinzufügen“ …).
      field.dispatchEvent(new Event('input', { bubbles: true }))
    }
    const lost = !document.activeElement || document.activeElement === document.body
    if (old.wasFocused && lost) {
      field.focus({ preventScroll: true })
      if (old.start !== null) {
        try {
          field.setSelectionRange(old.start, old.end, old.dir)
        } catch {
          // ohne Auswahl
        }
      }
      focused = field
    }
  }
}

export function initKeepTyping () {
  for (const type of ['keydown', 'click', 'submit', 'change']) {
    document.addEventListener(type, () => {
      userAction = true
      // Erst nach den Mikrotasks des Ereignisses (dort läuft onMutations) zurücksetzen.
      setTimeout(() => { userAction = false })
    }, true)
  }
  document.addEventListener('focusin', (e) => { focused = isText(e.target) ? e.target : null }, true)
  // Echtes Verlassen (Klick daneben): vergessen. Verschwindet das Feld beim Neuzeichnen,
  // ist es danach nicht mehr im Dokument – dann bleibt es gemerkt.
  document.addEventListener('focusout', (e) => {
    const field = e.target
    if (field !== focused) return
    setTimeout(() => {
      if (focused === field && field.isConnected && document.activeElement !== field) focused = null
    })
  }, true)
  new MutationObserver(onMutations).observe(document.documentElement, { childList: true, subtree: true })
}
