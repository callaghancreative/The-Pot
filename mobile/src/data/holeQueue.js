import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AppState } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { supabase } from '../lib/supabase'
import { applyHoleOps, isNetworkError, runHoleOp } from '../../../shared/holeSync.js'
import { reportError } from '../lib/monitor'

// Holes the host has locked but the server doesn't have yet. They are shown
// on screen straight away, kept on the phone (so closing the app loses
// nothing), and sent one op at a time, in order, in the background.
const storageKey = roundId => `thePotPendingHoles:${roundId}`
const RETRY_DELAYS = [1500, 3000, 6000, 12000, 20000, 30000]

export function useHoleQueue({ round, results, fetchedAt, online, onSynced }) {
  const roundId = round?.id
  // Every op not yet sent, plus sent ones until a fresh load includes them
  // (so the screen never flicks back to an older hole in between).
  const [ops, setOps] = useState([])
  const opsRef = useRef([])
  const [ready, setReady] = useState(false)
  const [status, setStatus] = useState({ state: 'idle' })
  const running = useRef(false)
  const again = useRef(false)
  const attempt = useRef(0)
  const retryTimer = useRef(null)
  const onlineRef = useRef(online)
  const onSyncedRef = useRef(onSynced)
  onlineRef.current = online
  onSyncedRef.current = onSynced

  const commit = useCallback(next => {
    opsRef.current = next
    setOps(next)
    if (roundId) {
      const unsent = next.filter(op => !op.sentAt)
      ;(unsent.length ? AsyncStorage.setItem(storageKey(roundId), JSON.stringify(unsent)) : AsyncStorage.removeItem(storageKey(roundId))).catch(() => {})
    }
  }, [roundId])

  // Pick up anything left from before the app was closed.
  useEffect(() => {
    if (!roundId) return
    let cancelled = false
    setReady(false)
    AsyncStorage.getItem(storageKey(roundId))
      .then(raw => {
        if (cancelled) return
        const saved = raw ? JSON.parse(raw) : []
        opsRef.current = Array.isArray(saved) ? saved : []
        setOps(opsRef.current)
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setReady(true)
      })
    return () => {
      cancelled = true
    }
  }, [roundId])

  const pump = useCallback(async () => {
    if (!ready) return
    if (running.current) {
      // A hole was queued while another was sending: go round once more.
      again.current = true
      return
    }
    running.current = true
    again.current = false
    clearTimeout(retryTimer.current)
    let sentAny = false
    try {
      for (;;) {
        const next = opsRef.current.find(op => !op.sentAt)
        if (!next) {
          setStatus(sentAny ? { state: 'saved', at: Date.now() } : current => (current.state === 'saved' ? current : { state: 'idle' }))
          break
        }
        if (!onlineRef.current) {
          setStatus({ state: 'offline' })
          again.current = false
          break
        }
        setStatus({ state: 'saving', hole: next.hole })
        try {
          await runHoleOp(supabase, next)
          attempt.current = 0
          sentAny = true
          const sentAt = Date.now()
          commit(opsRef.current.map(op => (op.id === next.id ? { ...op, sentAt } : op)))
        } catch (err) {
          reportError(err)
          const network = isNetworkError(err)
          setStatus(network ? { state: 'offline' } : { state: 'error', hole: next.hole, message: err?.message || 'The server didn’t accept it.' })
          const delay = RETRY_DELAYS[Math.min(attempt.current, RETRY_DELAYS.length - 1)]
          attempt.current += 1
          retryTimer.current = setTimeout(() => pump(), delay)
          again.current = false
          break
        }
      }
    } finally {
      running.current = false
    }
    if (sentAny) onSyncedRef.current?.()
    if (again.current) {
      again.current = false
      pump()
    }
  }, [ready, commit])

  // Send when a hole is queued, when signal comes back, and when the app
  // comes back to the front.
  useEffect(() => {
    if (ready && online && ops.some(op => !op.sentAt)) pump()
  }, [ready, online, ops, pump])
  useEffect(() => {
    if (!online && opsRef.current.some(op => !op.sentAt)) setStatus({ state: 'offline' })
  }, [online])
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') pump()
    })
    return () => {
      sub.remove()
      clearTimeout(retryTimer.current)
    }
  }, [pump])

  // Once a load that started after an op was sent has landed, the server
  // data has it, so stop laying it over.
  useEffect(() => {
    if (opsRef.current.some(op => op.sentAt && op.sentAt < fetchedAt)) {
      commit(opsRef.current.filter(op => !(op.sentAt && op.sentAt < fetchedAt)))
    }
  }, [fetchedAt, commit])

  // Hide "Saved" after a moment.
  useEffect(() => {
    if (status.state !== 'saved') return undefined
    const timer = setTimeout(() => setStatus(current => (current.state === 'saved' ? { state: 'idle' } : current)), 2500)
    return () => clearTimeout(timer)
  }, [status])

  const enqueue = useCallback(op => {
    commit([...opsRef.current, op])
  }, [commit])

  const view = useMemo(() => applyHoleOps(round, results, ops), [round, results, ops])
  const unsent = ops.filter(op => !op.sentAt)

  return {
    ready,
    round: view.round,
    results: view.results,
    enqueue,
    retryNow: () => {
      attempt.current = 0
      pump()
    },
    status,
    unsentHoles: [...new Set(unsent.map(op => op.hole).filter(hole => hole != null))],
    pendingCount: unsent.length
  }
}
