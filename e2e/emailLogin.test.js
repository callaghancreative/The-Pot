import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fakeSupabase } from '../src/lib/fakeSupabase.js'
import { createLogin, describeLoginError } from '../src/lib/login.js'

const storage = () => {
  const kept = new Map()
  return {
    kept,
    getItem: key => kept.get(key) ?? null,
    setItem: (key, value) => kept.set(key, value),
    removeItem: key => kept.delete(key)
  }
}
const userNow = async () => (await fakeSupabase.auth.getSession()).data.session?.user
async function newDevice(name) {
  const { data } = await fakeSupabase.auth.signInAnonymously()
  if (name) await fakeSupabase.from('profiles').insert({ id: data.user.id, display_name: name })
  const store = storage()
  return { id: data.user.id, store, login: createLogin(fakeSupabase, store) }
}

test('a new email is added to the profile already on the device', async () => {
  const { id, login } = await newDevice('Rhys')
  const sent = await login.sendCode('  Rhys@Example.com ')
  assert.deepEqual(sent, { email: 'rhys@example.com', type: 'email_change' })
  assert.equal(await login.verifyCode(sent, '123 456', 'Rhys'), null)
  const user = await userNow()
  assert.equal(user.id, id)
  assert.equal(user.is_anonymous, false)
})

test('an email from another device asks about this device’s profile, and survives a restart', async () => {
  const { id, login, store } = await newDevice('Joe')
  const sent = await login.sendCode('taken@example.com')
  assert.equal(sent.type, 'email')
  assert.equal(await login.verifyCode(sent, '123456', 'Joe'), 'Joe')
  assert.notEqual((await userNow()).id, id)

  const reopened = createLogin(fakeSupabase, store)
  assert.equal(await reopened.pendingMove(), 'Joe')
  await reopened.joinProfile()
  assert.equal(await reopened.pendingMove(), null)
})

test('"not me" goes back to the profile this device had', async () => {
  const { id, login } = await newDevice('Mate')
  await login.verifyCode(await login.sendCode('taken@example.com'), '123456', 'Mate')
  await login.undoLogin()
  assert.equal((await userNow()).id, id)
  assert.equal(await login.pendingMove(), null)
})

test('a wrong code changes nothing', async () => {
  const { id, login } = await newDevice('Slip')
  const sent = await login.sendCode('taken@example.com')
  await assert.rejects(login.verifyCode(sent, '999999', 'Slip'), /wrong or has run out/)
  assert.equal((await userNow()).id, id)
  assert.equal(await login.pendingMove(), null)
})

test('error messages never repeat the email address', () => {
  const shown = describeLoginError(Object.assign(new Error('Error sending to joe@example.com'), { name: 'AuthApiError', code: 'unexpected_failure' }))
  assert.doesNotMatch(shown.message, /@/)
  assert.equal(shown.code, 'unexpected_failure')
})

test('opens on the login screen until someone logs in or skips it', async () => {
  const { login } = await newDevice('Fresh')
  assert.equal(await login.opensOnLogin(), true)
  await login.skipLogin()
  assert.equal(await login.opensOnLogin(), false)
  await login.logOut()
  assert.equal(await login.opensOnLogin(), true)

  const other = await newDevice('Known')
  await other.login.verifyCode(await other.login.sendCode('known@example.com'), '123456', 'Known')
  assert.equal(await other.login.opensOnLogin(), false)
})

test('never holds the app up when the login can’t be checked', async () => {
  const stuck = getSession => createLogin({ auth: { getSession } }, storage())
  assert.equal(await stuck(() => new Promise(() => {})).opensOnLogin(20), false)
  assert.equal(await stuck(async () => ({ data: { session: null }, error: new Error('Failed to fetch') })).opensOnLogin(), false)
})
