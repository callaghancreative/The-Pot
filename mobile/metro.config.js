// Lets the app import the game scoring shared with the web app from ../shared.
const path = require('path')
// Expo's default config, plus the IDs that match crash reports to this code.
const { getSentryExpoConfig } = require('@sentry/react-native/metro')

const config = getSentryExpoConfig(__dirname)
config.watchFolders = [...(config.watchFolders || []), path.resolve(__dirname, '../shared')]

module.exports = config
