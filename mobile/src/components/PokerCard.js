import { useEffect, useRef, useState } from 'react'
import { AccessibilityInfo, Animated, StyleSheet, Text, View } from 'react-native'
import { colors, fonts } from '../lib/theme'
import { haptic } from '../lib/haptics'
import { duration, ease } from '../lib/motion'

const SUITS = { S: '♠', H: '♥', D: '♦', C: '♣' }
const SUIT_NAMES = { S: 'spades', H: 'hearts', D: 'diamonds', C: 'clubs' }
const RANK_NAMES = { T: '10', J: 'jack', Q: 'queen', K: 'king', A: 'ace' }

export function spokenCard(card) {
  const rank = card.slice(0, -1)
  const suit = card.slice(-1)
  return `${RANK_NAMES[rank] || rank} of ${SUIT_NAMES[suit] || suit}`
}

// A playing card that flips face up on a 3D turn. Respects the phone's
// Reduce Motion setting by swapping instantly instead. `land` is the haptic
// felt the moment this card's face turns to you: 'tick' for most cards,
// 'thump' for the last card of a hand.
export function PokerCard({ card, flipped = true, delay = 0, size = 'md', land }) {
  const [turn] = useState(() => new Animated.Value(flipped ? 1 : 0))
  const wasFlipped = useRef(flipped)

  useEffect(() => {
    let cancelled = false
    let timer = null
    const turning = flipped && !wasFlipped.current
    wasFlipped.current = flipped
    AccessibilityInfo.isReduceMotionEnabled().then(reduce => {
      if (cancelled) return
      const feel = () => (land === 'thump' ? haptic.flip() : land === 'tick' ? haptic.tick() : null)
      if (reduce) {
        turn.setValue(flipped ? 1 : 0)
        if (turning && land === 'thump') feel()
        return
      }
      Animated.timing(turn, { toValue: flipped ? 1 : 0, duration: duration.flip, delay: delay * 1000, easing: ease.inOut, useNativeDriver: true }).start()
      // Halfway through the turn is when the face comes into view.
      if (turning && land) timer = setTimeout(feel, delay * 1000 + duration.flip / 2)
    })
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [flipped, delay, turn, land])

  const rank = card.slice(0, -1)
  const suit = card.slice(-1)
  const red = suit === 'H' || suit === 'D'
  const dims = size === 'xl' ? styles.xl : size === 'lg' ? styles.lg : size === 'sm' ? styles.sm : styles.md
  const big = size === 'lg' || size === 'xl'

  const frontRotate = turn.interpolate({ inputRange: [0, 1], outputRange: ['180deg', '360deg'] })
  const backRotate = turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '180deg'] })

  return (
    <View style={dims} accessible accessibilityLabel={flipped ? spokenCard(card) : 'Face-down card'}>
      <Animated.View style={[styles.face, styles.back, dims, { transform: [{ perspective: 800 }, { rotateY: backRotate }] }]}>
        <Text style={styles.backMark}>THE POT</Text>
      </Animated.View>
      <Animated.View style={[styles.face, styles.front, dims, { transform: [{ perspective: 800 }, { rotateY: frontRotate }] }]}>
        <Text style={[styles.rank, big && styles.rankLg, size === 'xl' && styles.rankXl, size === 'sm' && styles.rankSm, red && styles.red]}>{rank === 'T' ? '10' : rank}</Text>
        <Text style={[styles.suit, big && styles.suitLg, size === 'xl' && styles.suitXl, size === 'sm' && styles.suitSm, red && styles.red]}>{SUITS[suit] || suit}</Text>
      </Animated.View>
    </View>
  )
}

const styles = StyleSheet.create({
  sm: { width: 30, height: 42 },
  md: { width: 44, height: 62 },
  lg: { width: 52, height: 74 },
  xl: { width: 56, height: 80 },
  face: {
    position: 'absolute',
    top: 0,
    left: 0,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backfaceVisibility: 'hidden',
    borderWidth: 1
  },
  back: { backgroundColor: colors.forestDeep, borderColor: colors.gold },
  front: { backgroundColor: colors.cream, borderColor: colors.cream },
  backMark: { color: colors.gold, fontFamily: fonts.heading, fontSize: 9, transform: [{ rotate: '-30deg' }] },
  rank: { color: colors.charcoal, fontFamily: fonts.heading, fontSize: 18 },
  rankLg: { fontSize: 22 },
  rankXl: { fontSize: 26 },
  rankSm: { fontSize: 13 },
  suitSm: { fontSize: 11 },
  suit: { color: colors.charcoal, fontSize: 16 },
  suitLg: { fontSize: 20 },
  suitXl: { fontSize: 24 },
  red: { color: '#C2412D' }
})
