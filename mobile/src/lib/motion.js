import { useEffect, useState } from 'react'
import { AccessibilityInfo, Easing } from 'react-native'

// One place for how things move, so every screen feels the same.
// Rules: taps and colour changes 150 ms, arrivals 240-280 ms, card flips 520 ms.
// Springs for anything a finger moves, ease-out for arrivals, ease-in for exits.
// With Reduce Motion on, slides become quick fades.

export const duration = { tap: 150, exit: 180, base: 240, slide: 280, flip: 520, roll: 450 }

export const ease = {
  out: Easing.bezier(0.22, 1, 0.36, 1),
  in: Easing.bezier(0.55, 0, 1, 0.45),
  inOut: Easing.bezier(0.65, 0, 0.35, 1)
}

export const spring = {
  press: { speed: 50, bounciness: 0 },
  release: { speed: 18, bounciness: 9 },
  settle: { speed: 14, bounciness: 6 }
}

let reduceMotion = false
const listeners = new Set()
const set = value => {
  reduceMotion = Boolean(value)
  listeners.forEach(listener => listener(reduceMotion))
}
AccessibilityInfo.isReduceMotionEnabled?.().then(set).catch(() => {})
AccessibilityInfo.addEventListener?.('reduceMotionChanged', set)

export const isReduceMotion = () => reduceMotion

export function useReducedMotion() {
  const [value, setValue] = useState(reduceMotion)
  useEffect(() => {
    listeners.add(setValue)
    setValue(reduceMotion)
    return () => listeners.delete(setValue)
  }, [])
  return value
}
