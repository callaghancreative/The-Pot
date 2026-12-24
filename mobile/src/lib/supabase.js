import 'react-native-url-polyfill/auto'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { createClient } from '@supabase/supabase-js'
import { AppState } from 'react-native'
import { holdSavesWithoutLogin } from '../../../shared/freshLogin.js'

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL
const supabaseKey = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY

export const isDemo = process.env.EXPO_PUBLIC_DEMO === '1'
export const isConfigured = isDemo || Boolean(supabaseUrl && supabaseKey)

// The session (the anonymous profile's identity) is kept on the device so it
// survives restarts and app updates, the same way the web app keeps it in
// browser storage.
const realClient = createClient(
  supabaseUrl || 'https://not-configured.supabase.co',
  supabaseKey || 'missing-key',
  {
    auth: {
      storage: AsyncStorage,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false
    },
    global: {
      fetch: holdSavesWithoutLogin(() => realClient.auth, (url, init) => fetch(url, init))
    }
  }
)

// Demo mode (EXPO_PUBLIC_DEMO=1) runs on an in-memory database instead.
export const supabase = isDemo ? require('./fakeSupabase').fakeSupabase : realClient

// Only refresh the auth token while the app is in the foreground.
AppState.addEventListener('change', state => {
  if (state === 'active') supabase.auth.startAutoRefresh()
  else supabase.auth.stopAutoRefresh()
})
