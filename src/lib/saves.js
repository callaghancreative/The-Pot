// The login lasts an hour. If it runs out while the phone is asleep, and
// renewing it on waking loses signal, Supabase won't try again for a minute.
// Until then it sends requests with no login at all: reads still work, but the
// server refuses saves, or quietly changes nothing. This holds saves back
// instead, so they fail with the renewal's own error.
// (Same as shared/freshLogin.js in the iPhone app.)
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

// A hole save that fails because the phone lost signal shows the browser's
// raw fetch error ("Failed to fetch", or "Load failed" on iPhone). Say what
// happened instead. Saving again is always safe: rows are upserted.
export function describeHoleSaveError(err) {
  const message = err?.message || ''
  if (/AuthRetryableFetchError/.test(message)) {
    return 'The app is still reconnecting, so this hole didn’t save. Your scores are still here. Wait a minute, then tap the button again.'
  }
  if (/failed to fetch|load failed|networkerror|network request failed/i.test(message)) {
    return 'No signal, so this hole didn’t save. Your scores are still here. Tap the button again once you have signal.'
  }
  return message || 'Could not save the hole.'
}
