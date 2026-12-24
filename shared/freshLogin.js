// THE POT — loading again after the login ran out mid-request.
//
// The phone's login lasts an hour and renews itself while the app is open. If
// the phone sleeps with a request on its way out, that request can reach the
// server after the login has run out, and the server refuses it ("JWT
// expired"). The renewal often fails at the same moment, because the signal is
// only just coming back, and Supabase then won't try another for a minute.

export const isExpiredLogin = err => err?.code === 'PGRST303' || /jwt expired/i.test(err?.message || '')

// Adds up to just over that minute.
const RENEW_DELAYS = [0, 3000, 10000, 20000, 30000]
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

// Runs a load. If the login had run out, renews it and runs the load once more.
// Waits for the renewal rather than loading without a login.
export async function withFreshLogin(auth, load, wait = sleep) {
  try {
    return await load()
  } catch (err) {
    if (!isExpiredLogin(err)) throw err
    for (const delay of RENEW_DELAYS) {
      await wait(delay)
      const { data } = await auth.refreshSession()
      if (data?.session) return load()
    }
    throw err
  }
}

// For that minute after a failed renewal, Supabase sends requests with no login
// at all. Reads still work, but the server refuses saves, or quietly changes
// nothing. This holds saves back instead: they fail with the renewal's own
// error, which the app treats as lost signal and tries again.
export function holdSavesWithoutLogin(getAuth, send) {
  return async (url, init) => {
    const isSave = String(url).includes('/rest/v1/') && !['GET', 'HEAD'].includes(init?.method || 'GET')
    if (isSave) {
      const { error } = await getAuth().getSession()
      if (error) throw error
    }
    return send(url, init)
  }
}
