import { useEffect, useRef, useState } from 'react'
import { Animated, PanResponder, Pressable, StyleSheet, Text, View } from 'react-native'
import { colors, radius, space } from '../lib/theme'
import { duration, ease, isReduceMotion, spring, useReducedMotion } from '../lib/motion'
import { haptic } from '../lib/haptics'

const AnimatedPressable = Animated.createAnimatedComponent(Pressable)
const timing = (value, toValue, ms, easing = ease.out, native = true) =>
  Animated.timing(value, { toValue, duration: ms, easing, useNativeDriver: native })

// A Pressable that sinks a little under the finger and eases back on release.
// `style` must be a style (not a function); pressed feedback comes from the spring.
export function PressScale({ style, children, disabled, onPressIn, onPressOut, scaleTo = 0.97, dimTo = 0.86, restingOpacity = 1, ...rest }) {
  const scale = useRef(new Animated.Value(1)).current
  const dim = useRef(new Animated.Value(1)).current
  const to = (toValue, opacity, config) => {
    if (isReduceMotion()) {
      scale.setValue(1)
      timing(dim, opacity, 90).start()
      return
    }
    // Settle back to exactly full size on release: no overshoot, so a wide
    // button never looks like it grows past its own edges.
    Animated.parallel([
      toValue === 1 ? timing(scale, 1, 220, ease.out) : Animated.spring(scale, { toValue, useNativeDriver: true, ...config }),
      timing(dim, opacity, toValue === 1 ? 200 : 90)
    ]).start()
  }
  return (
    <AnimatedPressable
      {...rest}
      disabled={disabled}
      onPressIn={e => {
        to(scaleTo, dimTo, spring.press)
        onPressIn?.(e)
      }}
      onPressOut={e => {
        to(1, 1, spring.release)
        onPressOut?.(e)
      }}
      style={[style, { opacity: restingOpacity === 1 ? dim : Animated.multiply(dim, restingOpacity), transform: [{ scale }] }]}
    >
      {children}
    </AnimatedPressable>
  )
}

// A selectable chip whose gold fill fades in rather than snapping. Used for
// segments, pills and poker flags.
export function Choice({ selected, style, fillStyle, label, textStyle, selectedTextStyle, numberOfLines, adjustsFontSizeToFit, ...rest }) {
  const fill = useRef(new Animated.Value(selected ? 1 : 0)).current
  const [textOn, setTextOn] = useState(Boolean(selected))
  useEffect(() => {
    if (isReduceMotion()) {
      fill.setValue(selected ? 1 : 0)
      setTextOn(Boolean(selected))
      return
    }
    // Swap the text colour halfway through, when the fill is half there.
    const t = setTimeout(() => setTextOn(Boolean(selected)), duration.tap / 2)
    timing(fill, selected ? 1 : 0, duration.tap).start()
    return () => clearTimeout(t)
  }, [selected, fill])
  return (
    <PressScale {...rest} style={[style, styles.clip]}>
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.fill, fillStyle, { opacity: fill }]} />
      <Text style={[textStyle, textOn && selectedTextStyle]} numberOfLines={numberOfLines} adjustsFontSizeToFit={adjustsFontSizeToFit}>
        {label}
      </Text>
    </PressScale>
  )
}

// Fades and lifts its content in when it first appears (e.g. after loading).
export function FadeIn({ children, style, delay = 0, from = 10 }) {
  const t = useRef(new Animated.Value(0)).current
  useEffect(() => {
    timing(t, 1, duration.base).start()
  }, [t, delay])
  const lift = isReduceMotion() ? 0 : from
  return (
    <Animated.View style={[style, { opacity: t, transform: [{ translateY: t.interpolate({ inputRange: [0, 1], outputRange: [lift, 0] }) }] }]}>
      {children}
    </Animated.View>
  )
}

// Content that slides in from the side whenever `slideKey` changes: from the
// right when moving forward, from the left going back. Optional horizontal
// swipe calls onSwipe('next' | 'previous'); the card follows the finger.
export function SlideIn({ slideKey, direction = 1, onSwipe, canSwipe = () => true, children, style }) {
  const x = useRef(new Animated.Value(0)).current
  const fade = useRef(new Animated.Value(1)).current
  const first = useRef(true)
  const reduce = useReducedMotion()

  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    if (reduce) {
      x.setValue(0)
      fade.setValue(0.2)
      timing(fade, 1, duration.exit).start()
      return
    }
    x.setValue(56 * (direction >= 0 ? 1 : -1))
    fade.setValue(0)
    Animated.parallel([
      Animated.spring(x, { toValue: 0, useNativeDriver: true, ...spring.settle }),
      timing(fade, 1, duration.base)
    ]).start()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slideKey])

  const pan = useRef(null)
  const latest = useRef({ onSwipe, canSwipe })
  latest.current = { onSwipe, canSwipe }
  if (!pan.current) {
    pan.current = PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) => Boolean(latest.current.onSwipe) && Math.abs(g.dx) > 18 && Math.abs(g.dx) > Math.abs(g.dy) * 2,
      onPanResponderMove: (_, g) => {
        const way = g.dx < 0 ? 'next' : 'previous'
        // Rubber-band when there is no hole that way.
        const factor = latest.current.canSwipe(way) ? 0.55 : 0.15
        x.setValue(g.dx * factor)
      },
      onPanResponderRelease: (_, g) => {
        const way = g.dx < 0 ? 'next' : 'previous'
        const far = Math.abs(g.dx) > 70 || Math.abs(g.vx) > 0.6
        if (far && latest.current.canSwipe(way)) {
          latest.current.onSwipe?.(way)
        } else {
          Animated.spring(x, { toValue: 0, useNativeDriver: true, ...spring.release }).start()
        }
      },
      onPanResponderTerminate: () => Animated.spring(x, { toValue: 0, useNativeDriver: true, ...spring.release }).start()
    })
  }

  return (
    <Animated.View {...pan.current.panHandlers} style={[style, { opacity: fade, transform: [{ translateX: x }] }]}>
      {children}
    </Animated.View>
  )
}

// The short confirmation under the back bar. Slides down and fades in, fades
// up and out, and a tap sends it away early.
export function Toast({ text }) {
  const [shown, setShown] = useState('')
  const [dismissed, setDismissed] = useState(false)
  const t = useRef(new Animated.Value(0)).current

  useEffect(() => {
    if (text && !dismissed) {
      setShown(text)
      timing(t, 1, duration.base).start()
    } else {
      timing(t, 0, duration.exit, ease.in).start(({ finished }) => finished && setShown(''))
    }
  }, [text, dismissed, t])
  useEffect(() => setDismissed(false), [text])

  if (!shown) return null
  const reduce = isReduceMotion()
  return (
    <View style={styles.toastWrap} pointerEvents="box-none">
      <Animated.View
        style={{
          opacity: t,
          transform: reduce
            ? []
            : [
                { translateY: t.interpolate({ inputRange: [0, 1], outputRange: [-14, 0] }) },
                { scale: t.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1] }) }
              ]
        }}
      >
        <Pressable onPress={() => setDismissed(true)} accessibilityRole="button" accessibilityHint="Dismisses this message" style={styles.toast}>
          <Text style={styles.toastText}>{shown}</Text>
        </Pressable>
      </Animated.View>
    </View>
  )
}

// Placeholder card shapes that gently pulse while a screen loads.
export function Loading({ label = 'Loading', rows = 3 }) {
  const pulse = useRef(new Animated.Value(0.55)).current
  useEffect(() => {
    if (isReduceMotion()) return
    const loop = Animated.loop(
      Animated.sequence([timing(pulse, 1, 700, ease.inOut), timing(pulse, 0.55, 700, ease.inOut)])
    )
    loop.start()
    return () => loop.stop()
  }, [pulse])
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={label} style={{ gap: space.md }}>
      <Animated.View style={[styles.skelTitle, { opacity: pulse }]} />
      {Array.from({ length: rows }, (_, i) => (
        <Animated.View key={i} style={[styles.skelCard, i === 0 && styles.skelCardTall, { opacity: pulse }]} />
      ))}
    </View>
  )
}

// Splits "+$12.50" or "3 skins" into its number and the text around it.
function parseNumber(text) {
  if (typeof text !== 'string') return null
  const m = text.match(/^(.*?)([+-]?)(\$?)(\d+(?:\.\d+)?)(.*)$/)
  if (!m) return null
  const [, before, sign, dollar, digits, after] = m
  const n = Number(digits) * (sign === '-' ? -1 : 1)
  return {
    n,
    template: `${before}${dollar}#${after.replace(/\d/g, '#')}`,
    render: v => {
      const decimals = digits.includes('.') ? digits.split('.')[1].length : 0
      const abs = Math.abs(v).toFixed(decimals)
      const s = v < 0 && Number(abs) !== 0 ? '-' : sign === '+' && v > 0 ? '+' : ''
      return `${before}${s}${dollar}${abs}${after}`
    }
  }
}

// Text whose number counts up or down to its new value instead of jumping.
export function RollingText({ value, style, ...rest }) {
  const [shown, setShown] = useState(value)
  const prev = useRef(value)
  useEffect(() => {
    const from = parseNumber(prev.current)
    const to = parseNumber(value)
    prev.current = value
    if (!from || !to || from.template !== to.template || from.n === to.n || isReduceMotion()) {
      setShown(value)
      return
    }
    const anim = new Animated.Value(from.n)
    const id = anim.addListener(({ value: v }) => setShown(to.render(v)))
    timing(anim, to.n, duration.roll, ease.out, false).start(({ finished }) => finished && setShown(value))
    return () => {
      anim.stopAnimation()
      anim.removeListener(id)
    }
  }, [value])
  return (
    <Text style={style} {...rest}>
      {shown}
    </Text>
  )
}

// A soft gold glow behind a row whose value just changed.
export function useChangeGlow(value) {
  const glow = useRef(new Animated.Value(0)).current
  const prev = useRef(value)
  useEffect(() => {
    if (prev.current === value) return
    prev.current = value
    glow.setValue(1)
    timing(glow, 0, 1100, ease.inOut).start()
  }, [value, glow])
  return glow
}

// A one-off scale-up for a big moment, such as the poker winner.
export function Pop({ children, style, onShow }) {
  const t = useRef(new Animated.Value(0)).current
  useEffect(() => {
    onShow?.()
    if (isReduceMotion()) {
      t.setValue(1)
      return
    }
    Animated.spring(t, { toValue: 1, useNativeDriver: true, speed: 10, bounciness: 10 }).start()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return (
    <Animated.View style={[style, { opacity: t.interpolate({ inputRange: [0, 0.4, 1], outputRange: [0, 1, 1] }), transform: [{ scale: t.interpolate({ inputRange: [0, 1], outputRange: [0.9, 1] }) }] }]}>
      {children}
    </Animated.View>
  )
}

// The red "live" dot breathes slowly; it holds still with Reduce Motion on.
export function LiveDot({ style }) {
  const t = useRef(new Animated.Value(1)).current
  useEffect(() => {
    if (isReduceMotion()) return
    const loop = Animated.loop(Animated.sequence([timing(t, 0.35, 800, ease.inOut), timing(t, 1, 800, ease.inOut)]))
    loop.start()
    return () => loop.stop()
  }, [t])
  return <Animated.View style={[style, { opacity: t }]} />
}

export { haptic }

const styles = StyleSheet.create({
  clip: { overflow: 'hidden' },
  fill: { backgroundColor: colors.gold },
  toastWrap: { position: 'absolute', left: 0, right: 0, top: 56, alignItems: 'center', paddingHorizontal: space.lg },
  toast: {
    backgroundColor: colors.cream,
    borderRadius: radius.lg,
    paddingHorizontal: space.md,
    paddingVertical: 12,
    maxWidth: 420,
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6
  },
  toastText: { color: colors.forest, fontFamily: 'Inter_600SemiBold', fontSize: 15, textAlign: 'center' },
  skelTitle: { height: 34, width: '55%', borderRadius: radius.md, backgroundColor: colors.creamTint, alignSelf: 'center' },
  skelCard: { height: 72, borderRadius: radius.lg, backgroundColor: colors.creamTint },
  skelCardTall: { height: 150 }
})
