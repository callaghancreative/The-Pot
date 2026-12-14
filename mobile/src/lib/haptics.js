import * as Haptics from 'expo-haptics'

// One place for the app's haptic vocabulary so every screen feels the same.
// Haptics mark changes of state (a score, a choice, a save, a win), never
// moving between screens. They fire the moment the finger lifts, never after
// a network call: `press` on the tap, then `confirm` or `win` when it lands.
const safe = fn => () => fn().catch(() => {})

export const haptic = {
  none: () => {},
  tap: safe(() => Haptics.selectionAsync()),
  press: safe(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)),
  // A stepper hitting its end: one firm tick, not the three-pulse warning.
  limit: safe(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Rigid)),
  // A poker card landing face up.
  tick: safe(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft)),
  confirm: safe(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)),
  win: safe(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)),
  warn: safe(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)),
  error: safe(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)),
  flip: safe(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy))
}
