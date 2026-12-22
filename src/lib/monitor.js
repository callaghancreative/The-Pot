// Crash and error reports (Sentry). Reports only: no usage tracking, no
// session recording. Everything here errs towards sending less, because round
// codes open a round's live view and golfers' names are personal:
// - no golfer names, scores, profile or account details are attached
// - web addresses lose everything after "?", where round codes live
// - demo and local builds send nothing
import {
  captureConsoleIntegration,
  init,
  reactErrorHandler
} from '@sentry/react'
import { isDemo } from './supabase'

// Not a secret: it only allows sending reports, and ships in every page.
const DSN = 'https://2b98b7c1b10bb8b4c0e2ad541fc87ef4@o4512644238934016.ingest.de.sentry.io/4512644246798416'
const LIVE_HOST = 'the-pot-golf.netlify.app'

const withoutQuery = url => String(url || '').split(/[?#]/)[0]

// Losing signal is normal on a golf course, and the app already says so.
const isSignalLoss = error =>
  /failed to fetch|load failed|networkerror|network request failed|fetch.*aborted/i.test(error?.message || '')

// Messages the app writes for the golfer ("Round not found.") are plain
// Errors with no code. Real faults are typed (TypeError) or carry a code.
const isOwnMessage = error => error?.name === 'Error' && !error.code

// Database errors reach console.error as plain objects. Report their code and
// message; `details` can quote what the golfer typed, so it is left out.
function databaseError(event) {
  return (event.extra?.arguments || []).find(item => item && typeof item === 'object' && item.message && item.code !== undefined)
}

export function cleanEvent(event, hint) {
  const plain = databaseError(event)
  const error = plain || hint?.originalException
  const crash = event.exception?.values?.at(-1)?.mechanism?.handled === false
  if (isSignalLoss(error) || (!crash && isOwnMessage(error))) return null

  if (plain && !(hint?.originalException instanceof Error)) {
    delete event.message
    event.exception = { values: [{ ...event.exception?.values?.at(-1), type: 'DatabaseError', value: `${plain.code}: ${plain.message}` }] }
  }
  delete event.user
  delete event.extra
  if (event.request) event.request = { url: withoutQuery(event.request.url) }
  return event
}

// Keep only which server requests came before the error. Taps and console
// lines are dropped because button labels include golfers' names.
export function cleanBreadcrumb(crumb) {
  if (crumb.category !== 'fetch' && crumb.category !== 'xhr') return null
  const { method, status_code, url } = crumb.data || {}
  return { ...crumb, message: undefined, data: { method, status_code, url: withoutQuery(url) } }
}

if (import.meta.env.PROD && !isDemo) {
  init({
    dsn: DSN,
    environment: window.location.hostname === LIVE_HOST ? 'production' : 'preview',
    // The SDK collects all of this unless told not to.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      databaseQueryData: false,
      stackFrameVariables: false
    },
    integrations: defaults => [
      // BrowserSession counts visits, which is usage tracking.
      ...defaults.filter(integration => integration.name !== 'BrowserSession'),
      // The app logs every error it catches with console.error.
      captureConsoleIntegration({ levels: ['error'] })
    ],
    beforeSend: cleanEvent,
    beforeBreadcrumb: cleanBreadcrumb
  })
}

export const onReactError = reactErrorHandler()
