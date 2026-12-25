import { mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { createClient } from '@supabase/supabase-js'
import { describeHoleSaveError, holdSavesWithoutLogin } from '../src/lib/saves.js'

const START = Date.parse('2026-12-24T00:00:00Z')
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

// The real Supabase client against a pretend server. The phone wakes after the
// login ran out, the renewal loses signal, and 20 seconds later the host saves.
async function hostWakesUp({ held }) {
  mock.timers.enable({ apis: ['Date'], now: START })
  const server = { signal: false, saves: [], reads: 0 }
  const stored = new Map([['login', JSON.stringify(session())]])
  const send = async (url, init) => {
    if (String(url).includes('/token')) {
      if (server.signal) return json(session())
      // Long enough that Supabase gives up instead of trying again.
      mock.timers.tick(31_000)
      server.signal = true
      throw new TypeError('Failed to fetch')
    }
    if ((init.method || 'GET') === 'GET') {
      server.reads += 1
      return json([])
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
      persistSession: true,
      storage: { getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value), removeItem: key => stored.delete(key) }
    },
    global: { fetch: held ? holdSavesWithoutLogin(() => client.auth, send) : send }
  })
  mock.timers.tick((HOUR + 60) * 1000)
  await client.auth.getSession()
  mock.timers.tick(20_000)
  return { client, server, save: () => client.from('skins_results').upsert({ round_id: 'r1', hole: 5 }) }
}

test('without holding, a save after a failed renewal goes out with no login and is refused', async t => {
  t.after(() => mock.timers.reset())
  const { server, save } = await hostWakesUp({ held: false })
  const { error } = await save()
  assert.equal(error.code, '42501')
  assert.deepEqual(server.saves, [false])
})

test('a save after a failed renewal is held back, says to wait, then goes through', async t => {
  t.after(() => mock.timers.reset())
  const { client, server, save } = await hostWakesUp({ held: true })
  const { error } = await save()
  assert.match(describeHoleSaveError(error), /still reconnecting/)
  assert.deepEqual(server.saves, [])

  assert.equal((await client.from('rounds').select('*')).error, null)
  assert.equal(server.reads, 1)

  mock.timers.tick(41_000)
  assert.equal((await save()).error, null)
  assert.deepEqual(server.saves, [true])
})

test('lost signal during a save still says so', () => {
  assert.match(describeHoleSaveError(new TypeError('Load failed')), /^No signal/)
})
