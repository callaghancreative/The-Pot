import { createClient } from '@supabase/supabase-js'
import { fakeSupabase } from './fakeSupabase'
import { holdSavesWithoutLogin } from './saves'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabaseKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY

// VITE_DEMO=1 runs the app on an in-memory database (for local previews and
// screenshots). It is never set on Netlify, so the live site is unaffected.
export const isDemo = import.meta.env.VITE_DEMO === '1'

export const supabase = isDemo
  ? fakeSupabase
  : createClient(supabaseUrl, supabaseKey, {
      global: { fetch: holdSavesWithoutLogin(() => supabase.auth, (url, init) => fetch(url, init)) }
    })
