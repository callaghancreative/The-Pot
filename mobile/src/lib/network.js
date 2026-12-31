import { useEffect, useRef, useState } from 'react'
import NetInfo from '@react-native-community/netinfo'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { colors, fonts, radius, space } from './theme'
import { isNetworkError } from '../../../shared/holeSync.js'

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

const listHoles = holes => {
  if (holes.length === 1) return `Hole ${holes[0]} is`
  return `Holes ${holes.slice(0, -1).join(', ')} and ${holes.at(-1)} are`
}

// Shown only while there's no signal. With holes waiting, says they're safe.
export function OfflineBanner({ online, waiting, holes = [] }) {
  if (online) return null
  return (
    <View style={styles.banner} accessibilityRole="alert" accessibilityLiveRegion="polite">
      <Text style={styles.text}>
        {waiting && holes.length
          ? `No signal. ${listHoles(holes)} kept on this phone and will save as soon as you’re back in range. Keep scoring.`
          : waiting
            ? 'No signal. This hole is kept on your phone and will save as soon as you’re back in range.'
            : 'No signal. Keep scoring: holes will save when you’re back in range.'}
      </Text>
    </View>
  )
}

// One quiet line under the hole number about background saves: "Saving
// hole 5…", then "All holes saved" for a moment. Only a refusal from the
// server (not lost signal, which the banner covers) asks for a tap.
export function SyncStatus({ status, online, holes = [], onRetry }) {
  let text = ''
  let tone = styles.statusMuted
  if (status.state === 'saving') text = status.hole != null ? `Saving hole ${status.hole}…` : 'Saving…'
  else if (status.state === 'saved') text = '✓ All holes saved'
  else if (status.state === 'offline' && online) {
    text = holes.length > 1 ? `Weak signal. ${holes.length} holes waiting to save…` : 'Weak signal. Still trying to save…'
  }
  else if (status.state === 'error') {
    text = `Hole ${status.hole ?? ''} hasn’t saved yet. Tap to try again.`
    tone = styles.statusError
  }
  return (
    <Pressable
      onPress={status.state === 'error' || status.state === 'offline' ? onRetry : undefined}
      accessibilityRole={status.state === 'error' ? 'button' : 'text'}
      accessibilityLiveRegion="polite"
      accessibilityLabel={text || undefined}
      accessibilityHint={status.state === 'error' ? status.message : undefined}
      style={styles.status}
    >
      <Text style={[styles.statusText, tone]} numberOfLines={1}>{text}</Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  banner: { backgroundColor: colors.gold, borderRadius: radius.lg, padding: space.md },
  text: { color: colors.forest, fontFamily: fonts.bodyBold, fontSize: 14 },
  // Fixed height so the line coming and going never moves the screen.
  status: { minHeight: 18, justifyContent: 'center' },
  statusText: { fontFamily: fonts.body, fontSize: 12, textAlign: 'center' },
  statusMuted: { color: colors.creamMuted },
  statusError: { color: colors.gold, fontFamily: fonts.bodyBold }
})

// A save that loses signal part-way shows the phone's raw "fetch failed"
// message. Say what happened instead. Saving again is always safe: hole rows
// are upserted, so a repeat replaces them.
export function describeSaveError(err) {
  if (isNetworkError(err)) {
    return 'No signal, so this hole didn’t save. Your scores are still here. Tap save again once you have signal.'
  }
  return err?.message || 'Could not save the hole.'
}

export function describeLoadError(err, fallback) {
  if (isNetworkError(err)) return 'No signal. Try again when you’re back in range.'
  return err?.message || fallback
}
