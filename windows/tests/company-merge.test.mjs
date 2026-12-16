// node --test "windows/tests/*.mjs"
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { settingsFrom, joinSettings, updateSettings, keepTokenHome, addressWithoutToken, cleanProfile, same, personalFrom, joinPersonal, updatePersonal } from '../Dayboard/ui/js/company-merge.js'

const status = (id, label = id, more = {}) => ({ id, label, ...more })
const tab = (id, show = 'mine', value = '') => ({ id, name: id, show, value })
const auto = (id, code, enabled = true) => ({ id, name: id, enabled, mode: 'code', code })
const ids = (list) => list.map((x) => x.id)

const admin = () => ({
  userName: 'GEHEIM', ticketVaultPath: 'GEHEIM', calendar: { icsUrl: 'GEHEIM' }, aiEndpoints: { custom: ['GEHEIM'] },
  jira: { baseUrl: 'https://jira.example.com', token: 'GEHEIM', tokenEnc: 'GEHEIM', mode: 'queue', projectKey: 'SUP', queueId: '1', jql: '' },
  confluence: { baseUrl: 'https://wiki.example.com', token: 'GEHEIM', spaces: 'IT' },
  ownStatuses: [status('support', 'Dran', { role: 'support' }), status('none', 'Kein Status', { default: true }), status('s-1', 'Parkiert')],
  pipelines: [{ id: 'notebook', kind: 'notebook', name: 'Notebook', match: 'nb', steps: [{ id: 'a', label: 'A' }], params: [{ id: 'order', type: 'order', value: 'Muster Max' }], automations: [auto('x', 'hub.todo(1)')] }],
  ticketTabs: [tab('t1'), tab('t2', 'title', 'drucker')],
  theme: 'copper', language: 'de'
})

test('Zugänge und Persönliches gehen nie ins Firmenprofil', () => {
  assert.ok(!JSON.stringify(settingsFrom(admin())).includes('GEHEIM'))
  assert.deepEqual(Object.keys(settingsFrom(admin(), ['tabs', 'unbekannt'])), ['ticketTabs'])
})

test('Beitritt: Vorgaben gelten, Eigenes und Zugänge bleiben', () => {
  const mine = {
    jira: { baseUrl: '', token: 'mein', mode: 'jql', jql: 'x' },
    ownStatuses: [status('todo'), status('waiting'), status('none', 'Kein Status', { default: true }), status('s-9', 'Meiner')],
    pipelines: [{ id: 'notebook', name: 'Alt', steps: [], params: [{ id: 'p', type: 'custom', label: 'Lager', value: '3' }], automations: [auto('eigene', 'y')] }, { id: 'p-1', name: 'Privat', steps: [] }],
    ticketTabs: [tab('meiner', 'done'), tab('doppelt', 'title', 'drucker')], theme: 'mint'
  }
  const out = joinSettings(mine, settingsFrom(admin()), { used: new Set(['waiting']) })
  assert.equal(out.jira.token, 'mein')
  assert.deepEqual([out.jira.baseUrl, out.jira.mode, out.jira.projectKey], ['https://jira.example.com', 'queue', 'SUP'])
  // „waiting“ hängt an einem Ticket und bleibt, das unbenutzte „todo“ nicht.
  assert.deepEqual(ids(out.ownStatuses), ['support', 'none', 's-1', 'waiting', 's-9'])
  assert.deepEqual(ids(out.pipelines), ['notebook', 'p-1'])
  assert.equal(out.pipelines[0].name, 'Notebook')
  assert.deepEqual(out.pipelines[0].params.map((p) => p.type), ['order', 'custom'])
  assert.deepEqual(out.pipelines[0].automations.map((a) => [a.id, a.enabled]), [['x', false], ['eigene', true]])
  assert.deepEqual(ids(out.ticketTabs), ['t1', 't2', 'meiner'])
  assert.equal(out.theme, undefined)
  assert.equal(joinSettings(mine, settingsFrom(admin()), { fresh: true }).theme, 'copper')
})

test('wer selbst das Vorbild ist, behält alles, wie es ist', () => {
  const cfg = admin()
  assert.deepEqual(updateSettings(cfg, settingsFrom(cfg), settingsFrom(cfg)), {})
  assert.ok(same(joinSettings(cfg, settingsFrom(cfg)).pipelines, cfg.pipelines))
})

test('neues Firmenprofil: Unverändertes zieht nach, Eigenes bleibt', () => {
  const base = settingsFrom(admin())
  const mine = admin()
  mine.pipelines[0].automations[0].enabled = false
  mine.ownStatuses[0].label = 'Ich bin dran' // umbenannt
  mine.ticketTabs = [tab('t2', 'title', 'drucker'), tab('meiner', 'done')] // t1 entfernt, einer dazu
  const next = settingsFrom(admin())
  next.ownStatuses[0].color = '#ff0000'
  next.ownStatuses.push(status('neu'))
  next.ticketTabs = [tab('t3', 'unassigned'), tab('t1'), tab('t2', 'title', 'drucker, scanner')]
  next.pipelines[0].steps.push({ id: 'b', label: 'B' })
  next.jira.queueId = '2'
  const out = updateSettings(mine, base, next)
  assert.deepEqual([out.ownStatuses[0].label, out.ownStatuses[0].color], ['Ich bin dran', '#ff0000'])
  assert.ok(ids(out.ownStatuses).includes('neu'))
  assert.deepEqual(ids(out.ticketTabs), ['t3', 't2', 'meiner'])
  assert.equal(out.ticketTabs[1].value, 'drucker, scanner')
  assert.deepEqual(ids(out.pipelines[0].steps), ['a', 'b'])
  assert.equal(out.pipelines[0].automations[0].enabled, false)
  assert.deepEqual([out.jira.queueId, out.jira.token], ['2', 'GEHEIM'])
  assert.equal(out.confluence, undefined)
})

test('entfernt die Firma etwas, geht es – ausser man hat es selbst geändert', () => {
  const base = settingsFrom(admin())
  const next = { ...base, ticketTabs: [] }
  assert.deepEqual(updateSettings(admin(), base, next).ticketTabs, [])
  const mine = admin()
  mine.ticketTabs[0].name = 'Meins'
  assert.deepEqual(ids(updateSettings(mine, base, next).ticketTabs), ['t1'])
  // Bereich nicht mehr freigegeben: Es bleibt alles stehen.
  const { ticketTabs: _t, ...without } = base
  assert.equal(updateSettings(admin(), base, without).ticketTabs, undefined)
})

test('geänderter Code einer eingeschalteten Automation ist wieder aus', () => {
  const base = settingsFrom(admin())
  const next = settingsFrom(admin())
  next.pipelines[0].automations[0].code = 'hub.todo(2)'
  const [a] = updateSettings(admin(), base, next).pipelines[0].automations
  assert.deepEqual([a.code, a.enabled], ['hub.todo(2)', false])
  const renamed = settingsFrom(admin())
  renamed.pipelines[0].automations[0].name = 'Neuer Name'
  assert.equal(updateSettings(admin(), base, renamed).pipelines[0].automations[0].enabled, true)
})

test('an oder aus ist Sache jedes PCs', () => {
  const off = admin()
  off.pipelines[0].automations[0].enabled = false
  assert.ok(same(settingsFrom(off), settingsFrom(admin())))
  assert.ok(!('enabled' in settingsFrom(admin()).pipelines[0].automations[0]))
  // Entfernt die Firma die Pipeline, geht sie auch bei dem, der nur die Automation eingeschaltet hat.
  const base = settingsFrom(admin())
  assert.deepEqual(updateSettings(admin(), base, { ...base, pipelines: [] }).pipelines, [])
})

test('eigene Reihenfolge bleibt', () => {
  const base = settingsFrom(admin())
  const mine = admin()
  mine.ticketTabs.reverse()
  const next = { ...base, ticketTabs: [...base.ticketTabs, tab('t3', 'done')] }
  assert.deepEqual(ids(updateSettings(mine, base, next).ticketTabs), ['t2', 't1', 't3'])
})

test('ein Token geht nie an einen fremden Server', () => {
  const mine = { jira: { baseUrl: 'https://jira.alt.example', token: 'mein' }, confluence: { baseUrl: '', token: '' } }
  const changes = keepTokenHome(mine, joinSettings(mine, settingsFrom(admin())))
  assert.equal(changes.jira.baseUrl, 'https://jira.alt.example')
  assert.equal(changes.confluence.baseUrl, 'https://wiki.example.com')
  assert.equal(addressWithoutToken(mine, settingsFrom(admin()), 'jira'), 'https://jira.example.com')
  assert.equal(addressWithoutToken(admin(), settingsFrom(admin()), 'jira'), '')
  const samePlace = { jira: { baseUrl: 'https://jira.example.com/', token: 'mein' } }
  assert.equal(keepTokenHome(samePlace, joinSettings(samePlace, settingsFrom(admin()))).jira.baseUrl, 'https://jira.example.com')
})

test('Unsinn im Profil fällt weg', () => {
  assert.equal(cleanProfile(null), null)
  const p = cleanProfile({ name: ' Muster AG ', logo: 'data:image/svg+xml;base64,AAAA', ask: [{ id: 'k', label: ' Kürzel ' }, { id: 'x', label: '' }], sections: ['tabs', 'constructor'], settings: { ticketTabs: 'x', jira: { token: 'x' } } })
  assert.deepEqual(p, { name: 'Muster AG', logo: '', icon: '', ask: [{ id: 'k', label: 'Kürzel', required: false }], sections: ['tabs'], settings: {} })
})

test('Prompts: nur im Bereich „prompts“, Unsinn fällt weg', () => {
  const config = { ...admin(), prompts: { reply: 'Antworte kurz.', 'ticket-ai': '  ', note: 'x'.repeat(20_001), summary: 5, 'Bad_Id': 'Text', '': 'Text', maximal: 'y'.repeat(20_000) } }
  assert.deepEqual(settingsFrom(config, ['prompts']), { prompts: { reply: 'Antworte kurz.', maximal: 'y'.repeat(20_000) } })
  assert.equal('prompts' in settingsFrom(config, ['tabs', 'jira']), false)
  assert.equal(settingsFrom(admin(), ['prompts']).prompts, undefined)
  assert.deepEqual(settingsFrom({ prompts: ['reply'] }, ['prompts']), {})
})

test('Prompts gehen weder beim Beitritt noch beim Nachziehen in die Config', () => {
  const settings = { prompts: { reply: 'Antworte kurz.' }, ticketTabs: [tab('t1')] }
  assert.equal('prompts' in joinSettings(admin(), settings, { fresh: true }), false)
  assert.equal('prompts' in updateSettings(admin(), {}, settings), false)
  assert.deepEqual(cleanProfile({ sections: ['prompts'], settings }).settings, { prompts: { reply: 'Antworte kurz.' } })
})

const mine = () => ({
  ...admin(), aiEndpoints: {}, userName: 'Muster Max', browser: 'edge', autostart: true, ticketVaultPath: 'D:/Notizen',
  calendar: { icsUrl: 'GEHEIM', source: 'ics', showWeek: true },
  jira: { baseUrl: 'https://jira.example.com', token: 'GEHEIM', tokenEnc: 'GEHEIM', mode: 'queue' }
})

test('eigenes Profil: keine Zugänge, kein Kalender-Link, nichts vom PC', () => {
  const p = personalFrom(mine(), { reply: 'Antworte kurz.' })
  assert.ok(!JSON.stringify(p).includes('GEHEIM'))
  assert.deepEqual(p.calendar, { showWeek: true })
  assert.equal(p.userName, 'Muster Max')
  assert.deepEqual(p.prompts, { reply: 'Antworte kurz.' })
  for (const key of ['browser', 'autostart', 'ticketVaultPath', 'ticketVault', 'ticketVaultSync']) assert.equal(key in p, false)
})

test('eigenes Profil: notes nur, wenn Wissensdatenbank und Abgleich an sind', () => {
  const notes = (vault, sync) => personalFrom({ ...mine(), ticketVault: vault, ticketVaultSync: sync }).notes
  assert.equal(notes(true, true), true)
  for (const [vault, sync] of [[true, null], [true, false], [false, true], [undefined, undefined]]) assert.equal(notes(vault, sync), undefined)
})

test('neuer PC: es gilt das Profil, Eigenes dahinter bleibt, Automationen sind aus', () => {
  const profile = personalFrom({ ...admin(), aiEndpoints: {}, userName: 'Muster Max' }, { reply: 'Antworte kurz.' })
  const local = { userName: '', ticketTabs: [tab('lokal', 'done')], pipelines: [] }
  const { changes, prompts } = joinPersonal(local, profile)
  assert.equal(changes.userName, 'Muster Max')
  assert.deepEqual(ids(changes.ticketTabs), ['t1', 't2', 'lokal'])
  assert.deepEqual(prompts, { reply: 'Antworte kurz.' })
  assert.deepEqual(changes.pipelines[0].automations.map((a) => a.enabled), [false])
  assert.ok(!JSON.stringify(changes).includes('GEHEIM'))
})

test('anderer PC hat etwas geändert: Unverändertes zieht nach, Eigenes bleibt', () => {
  const base = personalFrom(mine(), { reply: 'Antworte kurz.', note: 'Notiz.' })
  const next = personalFrom({ ...mine(), userName: 'Max M.', ticketTabs: [...mine().ticketTabs, tab('t3', 'done')] }, { note: 'Notiz.' })
  // Hier unverändert: alles zieht nach, auch der entfernte Prompt.
  let out = updatePersonal(mine(), { reply: 'Antworte kurz.', note: 'Notiz.' }, base, next)
  assert.equal(out.changes.userName, 'Max M.')
  assert.deepEqual(ids(out.changes.ticketTabs), ['t1', 't2', 't3'])
  assert.deepEqual(out.prompts, { reply: '' })
  // Hier selbst geändert: Name und Prompt bleiben.
  out = updatePersonal({ ...mine(), userName: 'Ich' }, { reply: 'Anders.', note: 'Notiz.' }, base, next)
  assert.equal('userName' in out.changes, false)
  assert.deepEqual(out.prompts, {})
  // Nichts Neues: nichts zu tun.
  assert.deepEqual(updatePersonal(mine(), { reply: 'Antworte kurz.', note: 'Notiz.' }, base, base), { changes: {}, prompts: {} })
})
