import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'
import { supabase } from '../lib/supabase'
import { describeLoadError } from '../lib/network'
import { reportError } from '../lib/monitor'
import { withFreshLogin } from '../../../shared/freshLogin.js'

export async function ensureAnonymousUser() {
  const { data: { session }, error: sessionError } = await supabase.auth.getSession()
  if (sessionError) throw sessionError
  if (session?.user) return session.user

  const { data, error } = await supabase.auth.signInAnonymously()
  if (error) throw error
  if (!data?.user) throw new Error('Could not start your session.')
  return data.user
}

export async function fetchRoundByCode(code) {
  const { data: round, error } = await supabase
    .from('rounds')
    .select('*')
    .eq('round_code', code)
    .maybeSingle()
  if (error) throw error
  if (!round) return null
  return hydrateRound(round)
}

export async function fetchRoundById(id) {
  const { data: round, error } = await supabase.from('rounds').select('*').eq('id', id).single()
  if (error) throw error
  return hydrateRound(round)
}

async function hydrateRound(round) {
  const [{ data: players, error: playersError }, { data: games, error: gamesError }] = await Promise.all([
    supabase.from('players').select('*').eq('round_id', round.id).order('player_order'),
    supabase.from('round_games').select('*').eq('round_id', round.id)
  ])
  if (playersError) throw playersError
  if (gamesError) throw gamesError
  return { ...round, players: players || [], games: games || [] }
}

const RESULT_TABLES = {
  wolf: { table: 'wolf_results', order: 'created_at' },
  skins: { table: 'skins_results', order: 'created_at' },
  poker: { table: 'poker_results', order: 'created_at' },
  matchplay: { table: 'matchplay_results', order: 'hole' }
}

export async function fetchRoundResults(round) {
  const out = { wolf: [], skins: [], poker: [], matchplay: [], scores: [] }
  const gameTypes = new Set(round.games.map(game => game.game_type))

  await Promise.all([
    ...Object.entries(RESULT_TABLES)
      .filter(([type]) => gameTypes.has(type))
      .map(async ([type, { table, order }]) => {
        const { data, error } = await supabase
          .from(table)
          .select('*')
          .eq('round_id', round.id)
          .order(order, { ascending: true })
        if (error) throw error
        out[type] = data || []
      }),
    (async () => {
      const { data, error } = await supabase
        .from('round_hole_scores')
        .select('*')
        .eq('round_id', round.id)
      if (error) throw error
      out.scores = data || []
    })()
  ])

  return out
}

// Follows one round live: loads it, then reloads whenever the host saves a
// hole (or undoes one), reveals a poker hand, or the phone comes back to the
// foreground. Reloading the whole round on each change is simple and also
// heals any update missed while the phone was asleep or out of signal.
export function useLiveRound(roundCode) {
  const [round, setRound] = useState(null)
  const [results, setResults] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  // When the fetch behind the data on screen started, so the host screen
  // knows which background saves that data already includes.
  const [fetchedAt, setFetchedAt] = useState(0)
  const latestStart = useRef(0)
  const reloadTimer = useRef(null)
  const knownIds = useRef(new Set())

  const load = useCallback(async ({ quiet } = {}) => {
    if (!quiet) setRefreshing(true)
    const startedAt = Date.now()
    try {
      const { fresh, freshResults } = await withFreshLogin(supabase.auth, async () => {
        const fresh = await fetchRoundByCode(roundCode)
        return { fresh, freshResults: fresh && await fetchRoundResults(fresh) }
      })
      if (!fresh) {
        setError('Round not found.')
        return
      }
      // A slower, older fetch must not replace newer data.
      if (startedAt < latestStart.current) return
      latestStart.current = startedAt
      knownIds.current = new Set(
        ['wolf', 'skins', 'poker', 'matchplay'].flatMap(type => freshResults[type].map(row => row.id))
      )
      setRound(fresh)
      setResults(freshResults)
      setFetchedAt(startedAt)
      setError('')
    } catch (err) {
      reportError(err)
      setError(describeLoadError(err, 'Could not load the round.'))
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [roundCode])

  const scheduleReload = useCallback(() => {
    clearTimeout(reloadTimer.current)
    reloadTimer.current = setTimeout(() => load({ quiet: true }), 250)
  }, [load])

  useEffect(() => {
    load({ quiet: true })
  }, [load])

  // DELETE events can't be filtered by round, so only react to rows we hold.
  const onDelete = useCallback(payload => {
    if (knownIds.current.has(payload.old?.id)) scheduleReload()
  }, [scheduleReload])

  useEffect(() => {
    if (!round?.id) return undefined
    const roundId = round.id
    const filter = `round_id=eq.${roundId}`
    const channel = supabase
      .channel(`live-round-${roundId}-${Date.now()}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'rounds', filter: `id=eq.${roundId}` }, scheduleReload)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'wolf_results', filter }, scheduleReload)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'wolf_results', filter }, scheduleReload)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'skins_results', filter }, scheduleReload)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'skins_results', filter }, scheduleReload)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'poker_results', filter }, scheduleReload)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'poker_results', filter }, scheduleReload)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'matchplay_results', filter }, scheduleReload)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'matchplay_results', filter }, scheduleReload)
      // Re-saving a hole updates its rows in place (UPDATE above).
      // Undo Last Hole deletes rows; DELETE events can't be filtered by column.
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'wolf_results' }, onDelete)
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'skins_results' }, onDelete)
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'poker_results' }, onDelete)
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'matchplay_results' }, onDelete)
      .subscribe()

    const appStateSub = AppState.addEventListener('change', state => {
      if (state === 'active') scheduleReload()
    })

    return () => {
      clearTimeout(reloadTimer.current)
      appStateSub.remove()
      supabase.removeChannel(channel)
    }
  }, [round?.id, scheduleReload, onDelete])

  return { round, results, fetchedAt, error, loading, refreshing, refresh: () => load(), reload: () => load({ quiet: true }) }
}
