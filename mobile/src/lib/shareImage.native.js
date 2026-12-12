import { captureRef } from 'react-native-view-shot'
import * as Sharing from 'expo-sharing'
import { Share } from 'react-native'

// Snapshot a view as a PNG and open the share sheet (Messages, WhatsApp...).
// Falls back to sharing the text if image sharing isn't available.
export async function shareViewAsImage(ref, { fallbackText, title }) {
  try {
    if (ref?.current && (await Sharing.isAvailableAsync())) {
      const uri = await captureRef(ref, { format: 'png', quality: 1, result: 'tmpfile' })
      await Sharing.shareAsync(uri, { mimeType: 'image/png', dialogTitle: title, UTI: 'public.png' })
      return
    }
  } catch {
    // fall through to text
  }
  await Share.share({ message: fallbackText })
}
