import { Share } from 'react-native'

export async function shareViewAsImage(_ref, { fallbackText }) {
  await Share.share({ message: fallbackText })
}
