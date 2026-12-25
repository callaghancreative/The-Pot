import { mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { createClient } from '@supabase/supabase-js'
import { holdSavesWithoutLogin, withFreshLogin } from './freshLogin.js'
import { isNetworkError, runHoleOp } from './holeSync.js'

const START = Date.parse('2026-12-23T00:00:00Z')
const HOUR = 3600
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const seconds = () => Math.floor(Date.now() / 1000)
const fakeJwt = exp => [{ alg: 'HS256' }, { exp, sub: 'u1' }, 'x'].map(part => Buffer.from(JSON.stringify(part)).toString('base64url')).join('.')
const session = () => ({
  access_token: fakeJwt(seconds() + HOUR),
  refresh_token: `r${seconds()}`,
  token_type: 'bearer',
  expires_in: HOUR,
  expires_at: seconds() + HOUR,
  user: { id: 'u1' }
})

// The real Supabase client against a pretend server. The phone falls asleep
// with the first request on its way out, and wakes after the login ran out.
function sleepyPhone() {
  mock.timers.enable({ apis: ['Date'], now: START })
  const server = { loads: 0, signal: false }
  const stored = new Map([['login', JSON.stringify(session())]])
  const client = createClient('https://example.test', 'sb_publishable_test', {
    auth: {
      storageKey: 'login',
      autoRefreshToken: false,
      storage: { getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value), removeItem: key => stored.delete(key) }
    },
    global: {
      fetch: async (url, init) => {
        if (String(url).includes('/token')) {
          if (server.signal) return json(session())
          // Long enough that Supabase gives up instead of trying again.
          mock.timers.tick(31_000)
          server.signal = true
          throw new TypeError('Network request failed')
        }
        server.loads += 1
        if (server.loads === 1) {
          mock.timers.tick((HOUR + 60) * 1000)
          await client.auth.getSession()
        }
        const token = new Headers(init.headers).get('Authorization').replace('Bearer ', '')
        if (!token.includes('.')) return json([])
        const { exp } = JSON.parse(Buffer.from(token.split('.')[1], 'base64url'))
        return exp < seconds() ? json({ code: 'PGRST303', message: 'JWT expired' }, 401) : json([{ round_code: 'ABCD' }])
      }
    }
  })
  const load = async () => {
    const { data, error } = await client.from('rounds').select('*')
    if (error) throw error
    return data
  }
  return { client, server, load }
}

test('a load sent before the phone slept is refused once the login runs out', async t => {
  t.after(() => mock.timers.reset())
  const { load } = sleepyPhone()
  await assert.rejects(load, { code: 'PGRST303' })
})

test('the login is renewed and the round loads, even when the first renewal lost signal', async t => {
  t.after(() => mock.timers.reset())
  const { client, server, load } = sleepyPhone()
  const rows = await withFreshLogin(client.auth, load, async ms => mock.timers.tick(ms))
  assert.deepEqual(rows, [{ round_code: 'ABCD' }])
  assert.equal(server.loads, 2) // refused once, then loaded
})

test('other errors are passed on without a second try', async () => {
  let loads = 0
  const refused = { code: '42501', message: 'new row violates row-level security policy' }
  await assert.rejects(
    withFreshLogin({ refreshSession: () => assert.fail('renewed the login') }, async () => {
      loads += 1
      throw refused
    }),
    err => err === refused
  )
  assert.equal(loads, 1)
})

test('gives up with the original error when the login cannot be renewed', async () => {
  const expired = { code: 'PGRST303', message: 'JWT expired' }
  await assert.rejects(
    withFreshLogin({ refreshSession: async () => ({ data: { session: null } }) }, async () => { throw expired }, async () => {}),
    err => err === expired
  )
})

// The phone wakes after the login ran out, and the renewal loses signal. The
// host locks a hole 20 seconds later, then the queue tries again.
function hostWakesUp({ held }) {
  mock.timers.enable({ apis: ['Date'], now: START })
  const server = { signal: false, saves: [] }
  const stored = new Map([['login', JSON.stringify(session())]])
  const send = async (url, init) => {
    if (String(url).includes('/token')) {
      if (server.signal) return json(session())
      mock.timers.tick(31_000)
      server.signal = true
      throw new TypeError('Network request failed')
    }
    const loggedIn = new Headers(init.headers).get('Authorization').includes('.')
    server.saves.push(loggedIn)
    return loggedIn
      ? new Response(null, { status: 201 })
      : json({ code: '42501', message: 'new row violates row-level security policy for table "skins_results"' }, 401)
  }
  const client = createClient('https://example.test', 'sb_publishable_test', {
    auth: {
      storageKey: 'login',
      autoRefreshToken: false,
      storage: { getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value), removeItem: key => stored.delete(key) }
    },
    global: { fetch: held ? holdSavesWithoutLogin(() => client.auth, send) : send }
  })
  const op = { roundId: 'r1', games: ['skins'], holes: [{ hole: 5, skins: { round_id: 'r1', hole: 5 } }] }
  mock.timers.tick((HOUR + 60) * 1000)
  return { client, server, save: () => runHoleOp(client, op) }
}

test('without holding, a save after a failed renewal goes out with no login and is refused', async t => {
  t.after(() => mock.timers.reset())
  const { client, server, save } = hostWakesUp({ held: false })
  await client.auth.getSession()
  mock.timers.tick(20_000)
  await assert.rejects(save, { code: '42501' })
  assert.deepEqual(server.saves, [false])
})

test('a save after a failed renewal counts as lost signal, then goes through', async t => {
  t.after(() => mock.timers.reset())
  const { client, server, save } = hostWakesUp({ held: true })
  await client.auth.getSession()
  mock.timers.tick(20_000)
  await assert.rejects(save, err => isNetworkError(err))
  assert.deepEqual(server.saves, [])
  mock.timers.tick(41_000)
  await save()
  assert.deepEqual(server.saves, [true])
})
