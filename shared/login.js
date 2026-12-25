// THE POT — logging in with an email code.
//
// Every device starts with its own anonymous login, and a profile belongs to
// one login. There are two ways an email gets attached:
//
// - New email: it is added to this device's own login. The user id doesn't
//   change, so the profile, rounds and standings simply stay.
// - Email already used on another device: this device switches to that login.
//   If it had a profile of its own, the golfer is asked whether it is theirs,
//   and the database moves it across (db/login.sql). "Not mine" puts this
//   device back exactly as it was.
//
// The move is written down on the device before the switch, so closing the app
// halfway through never loses the old profile.
// (The web app and the iPhone app each keep a copy of this file. Keep them the same.)

const MOVE_KEY = 'thePotProfileMove'
const SKIP_KEY = 'thePotLoginSkipped'

const MESSAGES = {
  email_address_invalid: 'That email doesn’t look right. Check it and try again.',
  validation_failed: 'That email doesn’t look right. Check it and try again.',
  otp_expired: 'That code is wrong or has run out. Check it, or send a new one.',
  over_email_send_rate_limit: 'We’ve just sent a code. Wait a minute before asking for another.',
  over_request_rate_limit: 'Too many tries. Wait a few minutes and try again.'
}

// Supabase's own messages can repeat the email address, and errors with a
// code go into crash reports, so its wording is never passed on.
export function describeLoginError(err) {
  if (MESSAGES[err?.code]) return new Error(MESSAGES[err.code])
  if (err?.name === 'AuthRetryableFetchError' || /failed to fetch|load failed|network request failed|networkerror/i.test(err?.message || '')) {
    return new Error('No signal. Try again when you’re back in range.')
  }
  if (err?.name === 'Error' && !err.code) return err
  return Object.assign(new Error('Something went wrong logging you in. Try again in a moment.'), { code: err?.code || err?.name || 'login' })
}

// `db` is the Supabase client. `store` is the device's storage, with getItem,
// setItem and removeItem.
export function createLogin(db, store) {
  const { auth } = db

  const check = ({ data, error }) => {
    if (error) throw error
    return data
  }
  const attempt = async fn => {
    try {
      return await fn()
    } catch (err) {
      throw describeLoginError(err)
    }
  }
  const session = async () => check(await auth.getSession()).session
  const savedMove = async () => {
    try {
      return JSON.parse(await store.getItem(MOVE_KEY))
    } catch {
      return null
    }
  }
  const finish = async move => {
    check(await db.rpc('finish_profile_move', { ticket: move.ticket }))
    await store.removeItem(MOVE_KEY)
  }

  return {
    // Whether the app should open on the login screen: nobody is logged in and
    // they haven't skipped it on this device. With no signal the check can hang
    // or fail, and then the app just opens as normal.
    opensOnLogin: async (patience = 3000) => {
      if (await store.getItem(SKIP_KEY)) return false
      let timer
      const tooSlow = new Promise(resolve => { timer = setTimeout(() => resolve(false), patience) })
      const loggedOut = session().then(now => !now || Boolean(now.user.is_anonymous), () => false)
      const answer = await Promise.race([loggedOut, tooSlow])
      clearTimeout(timer)
      return answer
    },

    skipLogin: async () => { await store.setItem(SKIP_KEY, 'yes') },

    // Emails a code. Hand what it returns to verifyCode.
    sendCode: typed => attempt(async () => {
      const email = typed.trim().toLowerCase()
      if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error(MESSAGES.email_address_invalid)
      if ((await session())?.user.is_anonymous) {
        const { error } = await auth.updateUser({ email })
        if (!error) return { email, type: 'email_change' }
        if (error.code !== 'email_exists') throw error
      }
      check(await auth.signInWithOtp({ email }))
      return { email, type: 'email' }
    }),

    // `profileName` is the name on this device's current profile, if any.
    // Returns the name to ask about when that profile isn't the account's own.
    verifyCode: ({ email, type }, code, profileName) => attempt(async () => {
      const token = code.replace(/\D/g, '')
      if (!token) throw new Error('Enter the code from the email.')
      let move = null
      const before = type === 'email' ? await session() : null
      if (before?.user.is_anonymous) {
        move = {
          ticket: check(await db.rpc('start_profile_move')),
          name: profileName || null,
          session: { access_token: before.access_token, refresh_token: before.refresh_token }
        }
        await store.setItem(MOVE_KEY, JSON.stringify(move))
      }
      check(await auth.verifyOtp({ email, token, type }))
      if (!move) return null
      if (move.name) return move.name
      // No profile to ask about, but a round may have been started here. If
      // this fails, pendingMove tries again next time the app opens.
      await finish(move).catch(() => {})
      return null
    }),

    // A move that was started and not answered. Returns the profile's name.
    pendingMove: async () => {
      const move = await savedMove()
      if (!move) return null
      const user = (await session())?.user
      if (!user) return null
      if (user.is_anonymous) {
        // The code was never entered, so nothing was switched.
        await store.removeItem(MOVE_KEY)
        return null
      }
      if (move.name) return move.name
      await finish(move).catch(() => {})
      return null
    },

    // "Yes, that's me": bring this device's old profile into the account.
    joinProfile: () => attempt(async () => {
      const move = await savedMove()
      if (move) await finish(move)
    }),

    // "Not me": go back to the profile this device had before.
    undoLogin: () => attempt(async () => {
      const move = await savedMove()
      if (!move) return
      check(await auth.setSession(move.session))
      await store.removeItem(MOVE_KEY)
    }),

    logOut: () => attempt(async () => {
      check(await auth.signOut({ scope: 'local' }))
      await store.removeItem(MOVE_KEY)
      await store.removeItem(SKIP_KEY)
    }),

    deleteAccount: () => attempt(async () => {
      check(await db.rpc('delete_my_account'))
      await auth.signOut({ scope: 'local' })
      await store.removeItem(MOVE_KEY)
      await store.removeItem(SKIP_KEY)
    })
  }
}
