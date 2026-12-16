// node --test "windows/tests/*.mjs"
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { shared, merge, applyShared } from '../Dayboard/ui/js/team-merge.js'

const at = (n) => `2026-01-0${n}T08:00:00.000Z`
const note = (id, text, n) => ({ id, text, by: 'me', at: at(n) })
const step = (done, by, n) => ({ done, by, at: at(n) })

test('nur Freigegebenes wird geteilt', () => {
  const entry = {
    status: 'todo', note: 'x', notes: [note('a', 'x', 1)], aiSummary: 'GEHEIM', onboardingPhone: 'GEHEIM', onboardingSite: 'GEHEIM',
    auto: { by: 'GEHEIM' }, checklist: { s: { ...step(true, 'auto', 1), why: 'Kommentar: GEHEIM' } }, unbekannt: 'GEHEIM'
  }
  assert.ok(!JSON.stringify(shared(entry)).includes('GEHEIM'))
  assert.deepEqual(Object.keys(shared(entry)), ['status', 'notes', 'checklist'])
})

test('Leeres und Unsinn ergibt nichts', () => {
  for (const x of [null, 'x', [], {}, { status: null, notes: [] }, { status: 5, notes: 'x', checklist: 7 }, { autoSeen: '1' }]) assert.equal(shared(x), null)
})

test('Änderungen an verschiedenen Stellen kommen zusammen', () => {
  const base = shared({ status: 'todo', notes: [note('a', 'alt', 1)] })
  const mine = shared({ status: 'waiting', notes: [note('a', 'alt', 1), note('b', 'mein', 2)] })
  const theirs = shared({ status: 'todo', notes: [note('a', 'neu', 3)] })
  const out = merge(base, mine, theirs)
  assert.equal(out.status, 'waiting')
  assert.deepEqual(out.notes.map((n) => n.text), ['mein', 'neu'])
})

test('Löschen gilt, ausser die Notiz wurde inzwischen geändert', () => {
  const base = shared({ notes: [note('a', 'a', 1), note('b', 'b', 1)] })
  const mine = shared({ status: 'todo', notes: [note('b', 'geändert', 2)] })
  const theirs = shared({ status: 'x', notes: [note('a', 'a', 1)] })
  assert.deepEqual(merge(base, mine, theirs).notes.map((n) => n.text), ['geändert'])
  assert.equal(merge(base, base, null), null)
  assert.deepEqual(merge(base, mine, null), mine)
  assert.equal(merge(base, null, base), null)
})

test('erste Verbindung: beide Seiten bleiben erhalten', () => {
  const mine = shared({ notes: [note('a', 'PC 1', 1)] })
  const theirs = shared({ notes: [note('b', 'PC 2', 2)] })
  assert.equal(merge(undefined, mine, theirs).notes.length, 2)
  assert.deepEqual(merge(undefined, null, theirs), theirs)
})

test('von Hand geht vor erkannt, auch wenn Erkanntes später kam', () => {
  const base = shared({ checklist: { s: step(false, 'auto', 1) } })
  const mine = shared({ checklist: { s: step(false, 'me', 2), t: step(true, 'me', 2) } })
  const theirs = shared({ checklist: { s: step(true, 'auto', 3) } })
  for (const out of [merge(base, mine, theirs), merge(base, theirs, mine)]) {
    assert.equal(out.checklist.s.by, 'me')
    assert.equal(out.checklist.t.done, true)
  }
})

test('zusammengeführt sind beide Seiten danach gleich', () => {
  const base = shared({ status: 'a', notes: [note('a', 'a', 1)], checklist: { s: step(false, 'me', 1) } })
  const mine = shared({ status: 'b', notes: [note('a', 'b', 2)], checklist: { s: step(true, 'me', 3), z: step(true, 'me', 1) } })
  const theirs = shared({ status: 'c', notes: [note('c', 'c', 1)], checklist: { b: step(true, 'me', 2), s: step(false, 'me', 2) } })
  // PC 1 führt zusammen und sendet, PC 2 übernimmt.
  const first = merge(base, mine, theirs)
  assert.deepEqual(merge(theirs, theirs, first), first)
  assert.deepEqual(shared(first), first)
})

test('Lokales übersteht das Übernehmen', () => {
  const entry = { status: 'a', notes: [], aiSummary: 'bleibt', auto: { ai: true }, checklist: { s: { ...step(true, 'auto', 1), why: 'Grund' } } }
  const same = applyShared(entry, shared(entry))
  assert.equal(same.aiSummary, 'bleibt')
  assert.equal(same.checklist.s.why, 'Grund')
  assert.deepEqual(same.auto, { ai: true })
  const other = applyShared(entry, shared({ status: 'b' }))
  assert.equal(other.auto, undefined)
  assert.equal(other.checklist, undefined)
  assert.equal(applyShared(entry, null), null)
})
