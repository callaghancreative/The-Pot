import { Platform, Share } from 'react-native'

const SITE = 'https://the-pot-golf.netlify.app'

export const roundLink = code => `${SITE}/?round=${code}`
export const eventLink = code => `${SITE}/?event=${code}`
export const wrappedLink = `${SITE}/wrapped/`

// Shares just the link, so whoever gets it can tap straight into the live
// leaderboard (and "Copy" in the share sheet copies only the URL). iOS shows
// it as a link preview; Android needs it as the message text.
export function shareLink(url, title = 'THE POT') {
  return Share.share(Platform.OS === 'ios' ? { url, title } : { message: url, title })
}
