// In-memory stand-in for Supabase, used only when VITE_DEMO=1 (web) or EXPO_PUBLIC_DEMO=1 (native).
// Lets the app be tried (and screenshotted) with no backend. Supports just the
// query shapes the app uses.
const db = {}
const listeners = new Set()
let idCounter = 1
const uid = () => `demo-${idCounter++}`
let user = { id: 'demo-user', is_anonymous: true }

// Demo logins take the code 123456. taken@example.com is an account that
// already exists on "another device".
const taken = { id: 'demo-account', email: 'taken@example.com', is_anonymous: false }
let pendingEmail = null
const authError = code => ({ data: {}, error: Object.assign(new Error(code), { code }) })

function table(name) {
  if (!db[name]) db[name] = []
  return db[name]
}

function notify(tableName, event, row) {
  listeners.forEach(l => l(tableName, event, row))
}

class Query {
  constructor(name) {
    this.name = name
    this.filters = []
    this.op = 'select'
    this.payload = null
    this.orderBy = null
    this.mode = 'many'
    this.returning = false
  }
  select() {
    this.returning = true
    return this
  }
  insert(rows) {
    this.op = 'insert'
    this.payload = rows
    return this
  }
  upsert(rows, opts) {
    this.op = 'upsert'
    this.payload = rows
    this.conflict = (opts?.onConflict || 'id').split(',')
    return this
  }
  update(values) {
    this.op = 'update'
    this.payload = values
    return this
  }
  delete() {
    this.op = 'delete'
    return this
  }
  eq(col, value) {
    this.filters.push(row => String(row[col]) === String(value))
    return this
  }
  in(col, values) {
    this.filters.push(row => values.map(String).includes(String(row[col])))
    return this
  }
  or() {
    return this
  }
  order(col, opts) {
    this.orderBy = { col, asc: opts?.ascending !== false }
    return this
  }
  maybeSingle() {
    this.mode = 'maybe'
    return this
  }
  single() {
    this.mode = 'single'
    return this
  }
  run() {
    const rows = table(this.name)
    const match = row => this.filters.every(f => f(row))
    let out = []
    const now = new Date().toISOString()
    if (this.op === 'select') out = rows.filter(match)
    if (this.op === 'insert') {
      const list = Array.isArray(this.payload) ? this.payload : [this.payload]
      out = list.map(r => ({ id: uid(), created_at: now, ...(this.name === 'rounds' ? { poker_reveal_step: 0 } : {}), ...r }))
      rows.push(...out)
      out.forEach(r => notify(this.name, 'INSERT', r))
    }
    if (this.op === 'upsert') {
      const list = Array.isArray(this.payload) ? this.payload : [this.payload]
      out = list.map(r => {
        const existing = rows.find(x => this.conflict.every(c => String(x[c]) === String(r[c])))
        if (existing) {
          Object.assign(existing, r)
          notify(this.name, 'UPDATE', existing)
          return existing
        }
        const created = { id: uid(), created_at: now, ...(this.name === 'profiles' ? { golfer_code: 'DEMO42' } : {}), ...r }
        rows.push(created)
        notify(this.name, 'INSERT', created)
        return created
      })
    }
    if (this.op === 'update') {
      out = rows.filter(match)
      out.forEach(r => {
        Object.assign(r, this.payload)
        notify(this.name, 'UPDATE', r)
      })
    }
    if (this.op === 'delete') {
      out = rows.filter(match)
      db[this.name] = rows.filter(r => !match(r))
      out.forEach(r => notify(this.name, 'DELETE', r))
    }
    if (this.orderBy) {
      const { col, asc } = this.orderBy
      out = [...out].sort((a, b) => (a[col] > b[col] ? 1 : a[col] < b[col] ? -1 : 0) * (asc ? 1 : -1))
    }
    out = out.map(r => ({ ...r }))
    if (this.mode === 'single') return out[0] ? { data: out[0], error: null } : { data: null, error: new Error('Not found') }
    if (this.mode === 'maybe') return { data: out[0] || null, error: null }
    return { data: out, error: null }
  }
  then(resolve, reject) {
    return Promise.resolve()
      .then(() => this.run())
      .then(resolve, reject)
  }
}

export const fakeSupabase = {
  from: name => new Query(name),
  rpc: async (name, args) => {
    if (name === 'start_profile_move') return { data: user.id, error: null }
    if (name === 'finish_profile_move') {
      const moving = table('profiles').find(row => row.id === args.ticket)
      if (moving && !table('profiles').some(row => row.id === user.id)) moving.id = user.id
      else db.profiles = table('profiles').filter(row => row !== moving)
    }
    if (name === 'delete_my_account') db.profiles = table('profiles').filter(row => row.id !== user.id)
    return { data: null, error: null }
  },
  auth: {
    getSession: async () => ({ data: { session: user && { user, access_token: user.id, refresh_token: user.id } }, error: null }),
    signOut: async () => {
      user = null
      return { error: null }
    },
    signInAnonymously: async () => {
      user = { id: uid(), is_anonymous: true }
      return { data: { user }, error: null }
    },
    updateUser: async ({ email }) => {
      if (email === taken.email) return authError('email_exists')
      pendingEmail = email
      return { data: { user }, error: null }
    },
    signInWithOtp: async ({ email }) => {
      pendingEmail = email
      return { data: {}, error: null }
    },
    verifyOtp: async ({ token }) => {
      if (token !== '123456') return authError('otp_expired')
      user = pendingEmail === taken.email ? taken : { id: user?.id || uid(), email: pendingEmail, is_anonymous: false }
      return { data: { user }, error: null }
    },
    setSession: async ({ access_token }) => {
      user = { id: access_token, is_anonymous: true }
      return { data: { user }, error: null }
    },
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    startAutoRefresh() {},
    stopAutoRefresh() {}
  },
  channel() {
    const handlers = []
    let listener = null
    const ch = {
      on(_type, filter, cb) {
        handlers.push({ filter, cb })
        return ch
      },
      subscribe() {
        listener = (tableName, event, row) => {
          handlers.forEach(({ filter, cb }) => {
            if (filter.table === tableName && (filter.event === '*' || filter.event === event)) {
              setTimeout(() => cb({ new: row, old: row }), 0)
            }
          })
        }
        listeners.add(listener)
        return ch
      },
      _remove() {
        listeners.delete(listener)
      }
    }
    return ch
  },
  removeChannel(ch) {
    ch?._remove?.()
  }
}
