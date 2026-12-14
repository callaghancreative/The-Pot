import { useEffect, useRef, useState } from 'react'

// Motion rules shared with the iPhone app (mobile/src/lib/motion.js):
// taps 150 ms, arrivals 240-280 ms, exits 180 ms. Forward slides in from the
// right, back from the left. Reduced motion turns slides into quick fades.

export const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

// Which way the last screen change went, read by <Screen> so the new screen
// slides in from the right (forward) or the left (back). `key` remounts the
// screen shell so its entrance animation plays once per change.
export const nav = { dir: 'none', key: 0 }

export function noteNavigation(dir) {
  nav.dir = dir
  nav.key += 1
}

// Keeps something mounted for `ms` after it closes so it can animate out.
// Returns [mounted, closing].
export function usePresence(open, ms = 180) {
  const [mounted, setMounted] = useState(open)
  const [closing, setClosing] = useState(false)
  const timer = useRef(null)
  useEffect(() => {
    clearTimeout(timer.current)
    if (open) {
      setMounted(true)
      setClosing(false)
    } else if (mounted) {
      setClosing(true)
      timer.current = setTimeout(() => {
        setMounted(false)
        setClosing(false)
      }, prefersReducedMotion() ? 0 : ms)
    }
    return () => clearTimeout(timer.current)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  return [mounted, closing]
}

// Splits "+$12.50" or "3 skins" into its number and the text around it.
function parseNumber(text) {
  if (typeof text !== 'string') return null
  const m = text.match(/^(.*?)([+-]?)(\$?)(\d+(?:\.\d+)?)(.*)$/)
  if (!m) return null
  const [, before, sign, dollar, digits, after] = m
  return {
    n: Number(digits) * (sign === '-' ? -1 : 1),
    template: `${before}${dollar}#${after.replace(/\d/g, '#')}`,
    render: v => {
      const decimals = digits.includes('.') ? digits.split('.')[1].length : 0
      const abs = Math.abs(v).toFixed(decimals)
      const s = v < 0 && Number(abs) !== 0 ? '-' : sign === '+' && v > 0 ? '+' : ''
      return `${before}${s}${dollar}${abs}${after}`
    }
  }
}

// A value that counts to its new number instead of jumping, and reports a
// change so the row can glow.
export function useRollingValue(value, ms = 450) {
  const [shown, setShown] = useState(value)
  const [changed, setChanged] = useState(0)
  const prev = useRef(value)
  useEffect(() => {
    const before = prev.current
    prev.current = value
    if (before === value) return undefined
    setChanged(c => c + 1)
    const from = parseNumber(before)
    const to = parseNumber(value)
    if (!from || !to || from.template !== to.template || from.n === to.n || prefersReducedMotion()) {
      setShown(value)
      return undefined
    }
    let frame
    const start = performance.now()
    const step = now => {
      const t = Math.min(1, (now - start) / ms)
      const eased = 1 - Math.pow(1 - t, 3)
      setShown(t >= 1 ? value : to.render(from.n + (to.n - from.n) * eased))
      if (t < 1) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [value, ms])
  return [typeof value === 'string' ? shown : value, changed]
}

// Horizontal swipe on a touch screen: calls onSwipe('next' | 'previous').
// Plain handlers (not a hook) so screens drawn inside conditionals can use it.
let swipeStart = null
export function swipeHandlers(onSwipe) {
  return {
    onTouchStart: event => {
      const t = event.touches[0]
      swipeStart = { x: t.clientX, y: t.clientY }
    },
    onTouchEnd: event => {
      if (!swipeStart) return
      const t = event.changedTouches[0]
      const dx = t.clientX - swipeStart.x
      const dy = t.clientY - swipeStart.y
      swipeStart = null
      if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 2) onSwipe(dx < 0 ? 'next' : 'previous')
    }
  }
}
