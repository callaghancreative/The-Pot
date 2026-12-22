const { withSentry } = require('@sentry/react-native/expo')

// Expo Go previews need the "sdkVersion" runtime; real App Store builds
// (APP_VARIANT=store, set in eas.json) use the app version instead.
module.exports = ({ config }) =>
  withSentry(
    {
      ...config,
      runtimeVersion:
        process.env.APP_VARIANT === 'store' ? { policy: 'appVersion' } : config.runtimeVersion
    },
    {
      organization: 'callaghan-creative',
      project: 'the-pot-iphone',
      url: 'https://de.sentry.io/',
      // Uploading readable line numbers needs SENTRY_AUTH_TOKEN. Without it the
      // build still works and crashes still arrive, just harder to read.
      disableAutoUpload: !process.env.SENTRY_AUTH_TOKEN
    }
  )
