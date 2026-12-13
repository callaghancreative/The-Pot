import { useEffect, useRef, useState } from 'react'
import NetInfo from '@react-native-community/netinfo'
import { StyleSheet, Text, View } from 'react-native'
import { colors, fonts, radius, space } from './theme'

export function useOnline() {
  const [online, setOnline] = useState(true)
  useEffect(() => NetInfo.addEventListener(state => setOnline(state.isConnected !== false && state.isInternetReachable !== false)), [])
  return online
}

// Holds a save that failed for lack of signal and replays it once the phone
// is back online, so the scorer can keep playing instead of waiting.
export function useRetryWhenOnline(online) {
  const pending = useRef(null)
  const [waiting, setWaiting] = useState(false)
  useEffect(() => {
    if (online && pending.current) {
      const fn = pending.current
      pending.current = null
      setWaiting(false)
      fn()
    }
  }, [online])
  return {
    waiting,
    queue(fn) {
      pending.current = fn
      setWaiting(true)
    }
  }
}

export function OfflineBanner({ online, waiting }) {
  if (online && !waiting) return null
  return (
    <View style={styles.banner} accessibilityRole="alert" accessibilityLiveRegion="polite">
      <Text style={styles.text}>
        {waiting
          ? 'No signal. This hole is kept on your phone and will save as soon as you’re back in range.'
          : 'No signal. Scores will save when you’re back in range.'}
      </Text>
    </View>
  )
}

const styles = StyleSheet.create({
  banner: { backgroundColor: colors.gold, borderRadius: radius.lg, padding: space.md },
  text: { color: colors.forest, fontFamily: fonts.bodyBold, fontSize: 14 }
})

// A save that loses signal part-way shows React Native's raw "Network request
// failed". Say what happened instead. Saving again is always safe: hole rows
// are upserted, so a repeat replaces them.
export function describeSaveError(err) {
  const message = err?.message || ''
  if (/network request failed|failed to fetch|load failed|networkerror/i.test(message)) {
    return 'No signal, so this hole didn’t save. Your scores are still here. Tap save again once you have signal.'
  }
  return message || 'Could not save the hole.'
}
