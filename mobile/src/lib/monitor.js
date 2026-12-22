// Crash and error reports (Sentry), matching src/lib/monitor.js in the web app.
// Reports only: no usage tracking, screenshots or recordings. It sends as
// little as it can, because round codes open a round's live view and golfers'
// names are personal: no names, scores, profile or round codes are attached.
import * as Sentry from '@sentry/react-native'
import Constants from 'expo-constants'
import { isNetworkError } from '../../../shared/holeSync.js'
import { isDemo } from './supabase'

// Not a secret: it only allows sending reports, and ships in every app.
const DSN = 'https://f47c19fe5afd6be3053540fe0fa8bfcf@o4512644238934016.ingest.de.sentry.io/4512644246863952'

const withoutQuery = url => String(url || '').split(/[?#]/)[0]

export function cleanEvent(event) {
  delete event.user
  delete event.extra
  if (event.request) event.request = { url: withoutQuery(event.request.url) }
  if (event.contexts?.device) delete event.contexts.device.name
  return event
}

// Keep only which server requests came before the error. Taps and screen
// changes are dropped: their labels hold golfers' names and round codes.
export function cleanBreadcrumb(crumb) {
  if (crumb.category !== 'fetch' && crumb.category !== 'xhr') return null
  const { method, status_code, url } = crumb.data || {}
  return { ...crumb, message: undefined, data: { method, status_code, url: withoutQuery(url) } }
}

const on = !__DEV__ && !isDemo
if (on) {
  Sentry.init({
    dsn: DSN,
    // Expo Go previews are "preview"; TestFlight and App Store are "production".
    environment: Constants.executionEnvironment === 'storeClient' ? 'preview' : 'production',
    sendDefaultPii: false,
    // Session counts are usage tracking.
    enableAutoSessionTracking: false,
    // The iPhone side records its own trail, which cleanBreadcrumb can't see.
    enableAutoBreadcrumbTracking: false,
    enableNetworkBreadcrumbs: false,
    beforeSend: cleanEvent,
    beforeBreadcrumb: cleanBreadcrumb
  })
}

// For errors the app catches and shows. Skips lost signal, which is normal on
// a golf course, and the app's own messages ("Round not found."), which are
// plain Errors with no code.
export function reportError(err) {
  if (!on || !err || isNetworkError(err) || (err.name === 'Error' && !err.code)) return
  if (err instanceof Error) {
    Sentry.captureException(err)
    return
  }
  // Database errors are plain objects. `details` can quote what the golfer
  // typed, so only the code and message are sent.
  const error = new Error(`${err.code}: ${err.message}`)
  error.name = 'DatabaseError'
  Sentry.captureException(error)
}

export const withCrashReports = on ? Sentry.wrap : component => component
