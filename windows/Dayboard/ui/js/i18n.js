// Sprache der Oberfläche (Einstellungen → Darstellung → Sprache): config.language = 'en' | 'de',
// Standard Englisch. Die Texte stehen im Code auf Deutsch (Quelle) und laufen durch t();
// die englischen stehen in i18n/en-*.js, je Bereich eine Datei, zusammengeführt in i18n/en.js.
// Was die KI schreibt, betrifft das nicht: Sie antwortet in der Sprache der Frage bzw. des Tickets.
//
// Die Sprache gilt ab dem Laden der Seite: Auch Listen, die beim Import entstehen (Seiten der
// Einstellungen, Menüs), sind schon übersetzt. Darum merkt sie sich localStorage („hub.lang“),
// und ein Wechsel lädt die Oberfläche neu (setLanguage).

import EN from './i18n/en.js'

export const LANGUAGES = [['en', 'English'], ['de', 'Deutsch']]
const KEY = 'hub.lang'

const valid = (lang) => (lang === 'de' ? 'de' : 'en')

let lang = 'en'
try {
  lang = valid(localStorage.getItem(KEY))
} catch {
  // ohne Zwischenspeicher: Englisch, bis die Config geladen ist
}
document.documentElement.lang = lang

export const language = () => lang

/** Gebietsschema für Zahlen und Daten in der Oberfläche. */
export const locale = () => (lang === 'de' ? 'de-CH' : 'en-GB')

/**
 * Text in der gewählten Sprache. vars ersetzt {name} im Text (nach dem Übersetzen):
 * t('Alle {n} Minuten', { n: 5 }) → „Every 5 minutes“.
 */
export function t (text, vars) {
  let out = lang === 'en' ? (EN[text] ?? text) : text
  if (vars) out = out.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m))
  return out
}

/** Einzahl oder Mehrzahl: tn(n, '{n} Schritt', '{n} Schritte'). */
export const tn = (n, one, many, vars = {}) => t(n === 1 ? one : many, { n, ...vars })

/**
 * Stimmt die gemerkte Sprache nicht mit der Config überein (anderer PC, erste Version mit
 * Sprachwahl), einmal neu laden. true = lädt neu, nichts weiter tun.
 */
export function syncLanguage (cfg) {
  const wanted = valid(cfg?.language)
  try {
    if (localStorage.getItem(KEY) === wanted && wanted === lang) return false
    localStorage.setItem(KEY, wanted)
  } catch {
    return false
  }
  if (wanted === lang) return false
  location.reload()
  return true
}

/** Sprache wechseln: merken und die Oberfläche neu laden (gespeichert wird vorher in der Config). */
export function reloadInLanguage (next) {
  try {
    localStorage.setItem(KEY, valid(next))
  } catch {}
  location.reload()
}

const ATTRS = ['title', 'placeholder', 'aria-label']

/** Feste Texte aus index.html übersetzen (Textknoten und title/placeholder/aria-label). */
export function translateStatic (root = document.body) {
  if (lang === 'de') return
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const raw = node.nodeValue
    const text = raw.trim()
    if (text && EN[text]) node.nodeValue = raw.replace(text, EN[text])
  }
  for (const el of root.querySelectorAll(ATTRS.map((a) => `[${a}]`).join(','))) {
    for (const a of ATTRS) {
      const v = el.getAttribute(a)
      if (v && EN[v]) el.setAttribute(a, EN[v])
    }
  }
}
