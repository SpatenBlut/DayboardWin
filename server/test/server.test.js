import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openStore, createApp } from '../server.js'

const ID = 'a'.repeat(32)
const ID2 = 'b'.repeat(32)

async function start (t) {
  const clock = { now: Date.now() }
  const store = openStore(mkdtempSync(join(tmpdir(), 'hub-sync-')), () => clock.now)
  const server = createServer(createApp(store))
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.closeAllConnections(); server.close(); store.close() })
  const call = async (method, path, token, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method, headers: token ? { Authorization: `Bearer ${token}` } : {}, body: body && JSON.stringify(body)
    })
    return { status: res.status, ...(await res.json()) }
  }
  const join_ = (code) => call('POST', '/v1/join', null, { code })
  const sync = (who, since = 0, changes = []) => call('POST', '/v1/sync', who.token, { since, changes })
  const admin = await join_(store.createInvite('admin').code)
  const invite = (who, kind) => call('POST', '/v1/invites', who.token, { kind })
  return { store, clock, call, join: join_, sync, admin, invite }
}

test('without a valid token there is no access', async (t) => {
  const { call } = await start(t)
  assert.equal((await call('GET', '/v1/health')).status, 200)
  assert.equal((await call('POST', '/v1/sync', null, {})).status, 401)
  assert.equal((await call('POST', '/v1/sync', 'wrong', {})).status, 401)
  assert.equal((await call('DELETE', '/v1/users', null)).status, 404)
})

test('codes work once and expire', async (t) => {
  const { join, admin, invite, clock } = await start(t)
  const { code } = await invite(admin, 'member')
  assert.equal((await join(code)).role, 'member')
  assert.equal((await join(code)).status, 403)
  const late = await invite(admin, 'member')
  clock.now += 25 * 3_600_000
  assert.equal((await join(late.code)).status, 403)
})

test('everyone sees all records but writes only their own', async (t) => {
  const { join, admin, invite, sync } = await start(t)
  const member = await join((await invite(admin, 'member')).code)
  await sync(admin, 0, [{ id: ID, data: 'QQ==', base: 0 }])
  const seen = await sync(member, 0, [{ id: ID, data: 'Qg==', base: 0 }])
  assert.deepEqual(seen.conflicts, [])
  assert.deepEqual(seen.records.map((r) => [r.user, r.data]), [[admin.user, 'QQ=='], [member.user, 'Qg==']])
  assert.equal(seen.users.length, 2)
  assert.deepEqual((await sync(admin, seen.rev)).records, [])
})

test('a second PC of the same profile cannot overwrite unseen changes', async (t) => {
  const { join, admin, invite, sync } = await start(t)
  const laptop = await join((await invite(admin, 'device')).code)
  assert.equal(laptop.user, admin.user)
  const first = await sync(admin, 0, [{ id: ID, data: 'QQ==', base: 0 }])
  const second = await sync(laptop, 0, [{ id: ID, data: 'Qg==', base: 0 }])
  assert.deepEqual(second.conflicts, [ID])
  assert.equal(second.records[0].data, 'QQ==')
  const again = await sync(laptop, second.rev, [{ id: ID, data: 'Qg==', base: second.records[0].rev }])
  assert.deepEqual(again.conflicts, [])
  assert.equal((await sync(admin, first.rev)).records[0].data, 'Qg==')
})

test('deletions arrive, old markers are cleaned up', async (t) => {
  const { admin, sync, store, clock } = await start(t)
  const { rev } = await sync(admin, 0, [{ id: ID, data: 'QQ==', base: 0 }, { id: ID2, data: 'QQ==', base: 0 }])
  const gone = await sync(admin, rev, [{ id: ID, data: null, base: rev - 1 }])
  assert.deepEqual(gone.records.map((r) => [r.id, r.data]), [[ID, null]])
  clock.now += 200 * 24 * 3_600_000
  store.cleanUp()
  assert.deepEqual((await sync(admin)).records.map((r) => r.id), [ID2])
})

test('a conflict always delivers the stored version', async (t) => {
  const { admin, sync } = await start(t)
  const { rev } = await sync(admin, 0, [{ id: ID, data: 'QQ==', base: 0 }])
  const res = await sync(admin, rev, [{ id: ID, data: 'Qg==', base: 0 }])
  assert.deepEqual([res.conflicts, res.records.map((r) => r.data)], [[ID], ['QQ==']])
})

test('large amounts arrive in pages without gaps', async (t) => {
  const { admin, sync } = await start(t)
  const id = (n) => String(n).padStart(32, '0')
  for (let p = 0; p < 6; p++) await sync(admin, 1e6, Array.from({ length: 200 }, (_, i) => ({ id: id(p * 200 + i), data: 'QQ==', base: 0 })))
  const ids = new Set()
  let since = 0
  let pages = 0
  let page
  do {
    page = await sync(admin, since)
    for (const r of page.records) ids.add(r.id)
    since = page.rev
    pages++
  } while (page.more)
  assert.equal(ids.size, 1200)
  assert.equal(pages, 3)
})

test('after a restore the client loads everything again', async (t) => {
  const { admin, sync } = await start(t)
  await sync(admin, 0, [{ id: ID, data: 'QQ==', base: 0 }])
  const res = await sync(admin, 999)
  assert.equal(res.reset, true)
  assert.equal(res.records.length, 1)
})

test('only admins invite and remove members', async (t) => {
  const { join, admin, invite, sync, call } = await start(t)
  const member = await join((await invite(admin, 'member')).code)
  assert.equal((await invite(member, 'member')).status, 403)
  assert.equal((await invite(member, 'device')).status, 200)
  assert.equal((await call('DELETE', `/v1/users/${admin.user}`, member.token)).status, 403)
  assert.equal((await call('DELETE', `/v1/users/${admin.user}`, admin.token)).status, 400)
  await sync(member, 0, [{ id: ID, data: 'QQ==', base: 0 }])
  assert.equal((await call('DELETE', `/v1/users/${member.user}`, admin.token)).status, 200)
  assert.equal((await sync(member)).status, 401)
  const left = await sync(admin)
  assert.deepEqual([left.records.length, left.users.length], [0, 1])
})

test('a disconnected PC loses access, the profile stays', async (t) => {
  const { join, admin, invite, sync, call } = await start(t)
  const laptop = await join((await invite(admin, 'device')).code)
  assert.equal((await call('DELETE', '/v1/device', laptop.token)).status, 200)
  assert.equal((await sync(laptop)).status, 401)
  assert.equal((await sync(admin)).status, 200)
})

test('bad input is rejected', async (t) => {
  const { admin, sync, call } = await start(t)
  for (const change of [{ id: 'x', data: 'QQ==', base: 0 }, { id: ID, data: 'plain text!', base: 0 }, { id: ID, data: 5, base: 0 }, { id: ID, data: 'QQ==', base: -1 }, null]) {
    assert.equal((await sync(admin, 0, [change])).status, 400)
  }
  assert.equal((await sync(admin, 'x')).status, 400)
  assert.equal((await sync(admin, 0, [{ id: ID, data: 'A'.repeat(100_000), base: 0 }])).status, 413)
  assert.equal((await call('GET', '/constructor')).status, 404)
})
