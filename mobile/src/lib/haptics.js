import * as Haptics from 'expo-haptics'

// One place for the app's haptic vocabulary so every screen feels the same.
const safe = fn => () => fn().catch(() => {})

export const haptic = {
  tap: safe(() => Haptics.selectionAsync()),
  press: safe(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)),
  confirm: safe(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)),
  win: safe(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)),
  warn: safe(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)),
  error: safe(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)),
  flip: safe(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy))
}
