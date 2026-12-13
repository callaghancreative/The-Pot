// Expo Go previews need the "sdkVersion" runtime; real App Store builds
// (APP_VARIANT=store, set in eas.json) use the app version instead.
module.exports = ({ config }) => ({
  ...config,
  runtimeVersion:
    process.env.APP_VARIANT === 'store' ? { policy: 'appVersion' } : config.runtimeVersion,
});
