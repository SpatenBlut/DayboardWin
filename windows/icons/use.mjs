// Übernimmt einzelne Icons aus dem Paket in die App. Das Paket selbst (icons/tabler, über 7000 Stück)
// wird nicht ausgeliefert, nur die Namen unten. Neues Icon: Namen auf https://tabler.io/icons suchen,
// unten eintragen, dann:  node windows/icons/use.mjs
import { readFileSync, writeFileSync } from 'node:fs'

const USED = [
  // Einstellungen
  'settings', 'palette', 'plug-connected', 'refresh', 'sparkles', 'code', 'device-desktop', 'info-circle', 'tag', 'list-check', 'ticket', 'calendar', 'users', 'books',
  // Pipeline-Parameter
  'table', 'server', 'map-pin', 'shopping-cart', 'address-book', 'forms',
  // Desktop: Widgets, Werkzeuge, Taskleiste
  'inbox', 'checkbox', 'checklist', 'clock', 'arrow-down', 'filter', 'maximize', 'message-circle', 'sort-descending', 'adjustments-horizontal', 'x',
  // Chat
  'paperclip', 'folder', 'file', 'photo'
]

const here = (path) => new URL(path, import.meta.url)
const paths = (name) => [...readFileSync(here(`tabler/outline/${name}.svg`), 'utf8').matchAll(/<path d="[^"]+"(?: fill="[^"]+")?(?: stroke="[^"]+")? \/>/g)].map((m) => m[0].replace(' />', '/>')).join('')

const lines = USED.map((name) => {
  const body = paths(name)
  if (!body) throw new Error(`${name}: keine Pfade gefunden`)
  return `  '${name}': '${body}'`
})
// Der Lizenztext gehört in jede Kopie, also auch in die ausgelieferte Datei.
const license = readFileSync(here('tabler/LICENSE'), 'utf8').trim().split(/\r?\n/).map((line) => `// ${line}`.trimEnd()).join('\n')

writeFileSync(here('../Dayboard/ui/js/icons.js'), `// Erzeugt von windows/icons/use.mjs – nicht von Hand ändern.
// Icons: Tabler Icons, https://tabler.io/icons
//
${license}

const PATHS = {
${lines.join(',\n')}
}

/** SVG-Text eines Icons, für icon() aus util.js. size in Pixeln. */
export function tabler (name, size = 16, className = '') {
  if (!PATHS[name]) throw new Error(\`Icon „\${name}“ fehlt – in windows/icons/use.mjs eintragen\`)
  return \`<svg\${className ? \` class="\${className}"\` : ''} width="\${size}" height="\${size}" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">\${PATHS[name]}</svg>\`
}
`)
console.log(`${USED.length} Icons übernommen`)
