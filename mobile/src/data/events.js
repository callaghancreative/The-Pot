import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'
import { supabase } from '../lib/supabase'
import { describeLoadError } from '../lib/network'
import { ensureAnonymousUser } from './rounds'
import { writeHoleRows } from './host'
import { pairingOrders, replayFromHole } from '../../../shared/hole.js'
import { makeEventCode, makeRandomWolfOrder, makeRoundCode } from '../../../shared/scoring.js'
import { reportError } from '../lib/monitor'
import { withFreshLogin } from '../../../shared/freshLogin.js'

// Multi-group events: an organiser creates the event and shares a 5-letter
// code; each group's scorer enters their own fourball, which builds the field.
// Each group can also run its own side games (Wolf, Skins, Poker) on a linked
// round, separate from the event leaderboard. Same tables as the web app.

async function uniqueCode(table, column, make) {
  for (let attempt = 0; attempt < 10; attempt++) {
    const code = make()
    const { data, error } = await supabase.from(table).select('id').eq(column, code).maybeSingle()
    if (error) throw error
    if (!data) return code
  }
  throw new Error('Could not generate a unique code.')
}

async function fetchEventChildren(eventId) {
  const [groupsRes, playersRes, holesRes, scoresRes] = await Promise.all([
    supabase.from('event_groups').select('*').eq('event_id', eventId).order('group_number'),
    supabase.from('event_players').select('*').eq('event_id', eventId).order('player_order'),
    supabase.from('event_holes').select('*').eq('event_id', eventId).order('hole_number'),
    supabase.from('event_hole_scores').select('*').eq('event_id', eventId).order('hole_number')
  ])
  for (const res of [groupsRes, playersRes, holesRes, scoresRes]) if (res.error) throw res.error
  const players = playersRes.data || []
  return {
    groups: (groupsRes.data || []).map(group => ({
      ...group,
      players: players.filter(p => p.group_id === group.id).sort((a, b) => Number(a.player_order) - Number(b.player_order))
    })),
    holes: holesRes.data || [],
    scores: scoresRes.data || []
  }
}

export async function fetchEventByCode(code) {
  const { data: event, error } = await supabase.from('events').select('*').eq('event_code', code).maybeSingle()
  if (error) throw error
  if (!event) return null
  return { ...event, ...(await fetchEventChildren(event.id)) }
}

export async function createEvent({ name, scoringBasis }) {
  const clean = name.trim()
  if (!clean) throw new Error('Enter an event name.')
  const organiser = await ensureAnonymousUser()
  const code = await uniqueCode('events', 'event_code', makeEventCode)
  const { data, error } = await supabase
    .from('events')
    .insert({ event_code: code, name: clean, scoring_basis: scoringBasis, organiser_user_id: organiser.id, status: 'setup' })
    .select()
    .single()
  if (error) throw error
  return data
}

export function validateGroupEntry(entry) {
  const names = entry.players.map(p => p.name.trim())
  if (names.length < 2 || names.some(n => !n)) return 'Enter each golfer in your group.'
  if (entry.games.wolf && names.length === 2) return 'Wolf requires 3 or 4 golfers.'
  if (entry.games.skins && entry.skins.mode === 'team' && names.length !== 4) return 'Team Skins requires exactly 4 golfers.'
  return ''
}

// Enters this phone's group in the event: a linked round for the side games,
// the event group, and its players. Rolls back if any step fails.
export async function enterEventGroup(eventCode, entry) {
  const problem = validateGroupEntry(entry)
  if (problem) throw new Error(problem)

  const scorer = await ensureAnonymousUser()
  const event = await fetchEventByCode(eventCode)
  if (!event) throw new Error('Event not found.')
  const existing = event.groups.find(g => g.scorer_user_id === scorer.id)
  if (existing) return existing

  let roundId = null
  let groupId = null
  try {
    const { data: round, error: roundError } = await supabase
      .from('rounds')
      .insert({ round_code: await uniqueCode('rounds', 'round_code', makeRoundCode), starting_hole: 1, current_hole: 1, status: 'active', host_user_id: scorer.id })
      .select()
      .single()
    if (roundError) throw roundError
    roundId = round.id

    const { data: roundPlayers, error: rpError } = await supabase
      .from('players')
      .insert(entry.players.map((p, i) => ({ round_id: round.id, name: p.name.trim(), player_order: i + 1, profile_id: p.profileId || null })))
      .select()
    if (rpError) throw rpError

    const games = []
    if (entry.games.wolf) {
      games.push({ round_id: round.id, game_type: 'wolf', settings: { dollarsPerPoint: Number(entry.wolf.dollarsPerPoint), birdieMultiplier: Number(entry.wolf.birdieMultiplier), eagleMultiplier: Number(entry.wolf.eagleMultiplier), wolfOrder: makeRandomWolfOrder(entry.players.length) } })
    }
    if (entry.games.skins) {
      games.push({
        round_id: round.id,
        game_type: 'skins',
        settings: { mode: entry.skins.mode, dollarsPerSkin: Number(entry.skins.dollarsPerSkin), carryovers: Boolean(entry.skins.carryovers), ...(entry.skins.mode === 'team' ? pairingOrders(entry.skins.pairing) : {}) }
      })
    }
    if (entry.games.poker) {
      games.push({ round_id: round.id, game_type: 'poker', settings: { fineValue: Number(entry.poker.fineValue), buyIn: Number(entry.poker.buyIn) } })
    }
    if (games.length) {
      const { error } = await supabase.from('round_games').insert(games)
      if (error) throw error
    }

    const groupNumber = event.groups.reduce((max, g) => Math.max(max, Number(g.group_number) || 0), 0) + 1
    const { data: group, error: groupError } = await supabase
      .from('event_groups')
      .insert({ event_id: event.id, group_number: groupNumber, scorer_user_id: scorer.id, round_id: round.id, status: 'ready' })
      .select()
      .single()
    if (groupError) throw groupError
    groupId = group.id

    const { error: playersError } = await supabase.from('event_players').insert(
      entry.players.map((p, i) => ({
        event_id: event.id,
        group_id: group.id,
        display_name: p.name.trim(),
        player_order: i + 1,
        profile_id: p.profileId || null,
        round_player_id: (roundPlayers || []).find(rp => Number(rp.player_order) === i + 1)?.id || null
      }))
    )
    if (playersError) throw playersError
    return group
  } catch (err) {
    if (groupId) await supabase.from('event_groups').delete().eq('id', groupId)
    if (roundId) await supabase.from('rounds').delete().eq('id', roundId)
    throw err
  }
}

export async function fetchSideRound(roundId) {
  if (!roundId) return null
  const [roundRes, playersRes, gamesRes, wolfRes, skinsRes, pokerRes] = await Promise.all([
    supabase.from('rounds').select('*').eq('id', roundId).single(),
    supabase.from('players').select('*').eq('round_id', roundId).order('player_order'),
    supabase.from('round_games').select('*').eq('round_id', roundId),
    supabase.from('wolf_results').select('*').eq('round_id', roundId).order('hole'),
    supabase.from('skins_results').select('*').eq('round_id', roundId).order('hole'),
    supabase.from('poker_results').select('*').eq('round_id', roundId).order('hole')
  ])
  for (const res of [roundRes, playersRes, gamesRes, wolfRes, skinsRes, pokerRes]) if (res.error) throw res.error
  return {
    round: { ...roundRes.data, players: playersRes.data || [], games: gamesRes.data || [] },
    results: { wolf: wolfRes.data || [], skins: skinsRes.data || [], poker: pokerRes.data || [], matchplay: [] }
  }
}

export const holePar = (event, hole) => Number((event?.holes || []).find(h => Number(h.hole_number) === Number(hole))?.par || 4)

export function savedEventScores(event, group, hole) {
  const out = {}
  ;(group?.players || []).forEach(player => {
    const row = (event?.scores || []).find(s => s.event_player_id === player.id && Number(s.hole_number) === Number(hole))
    out[player.id] = row ? String(row.score) : ''
  })
  return out
}

// Map an event player to the matching player in the group's side round.
function roundPlayerFor(eventPlayer, sideRound) {
  return (sideRound?.players || []).find(
    p => p.id === eventPlayer.round_player_id || Number(p.player_order) === Number(eventPlayer.player_order)
  )
}

// Saves one hole for this phone's group: the event score for each golfer,
// then (re)writes the side-game results for that hole, then moves the group on.
// `scores` is keyed by event player id; blank means par.
export async function saveEventHole({ event, group, side, hole, par, scores, wolfPlayerId, partnerPlayerId, pokerSelections }) {
  const scorer = await ensureAnonymousUser()
  if (group.scorer_user_id !== scorer.id) throw new Error('Only this group’s scorer can save these scores.')

  const scoreRows = group.players.map(player => {
    const raw = scores[player.id]
    return { player, score: raw === '' || raw == null ? Number(par) : Number(raw) }
  })
  if (scoreRows.some(r => !Number.isInteger(r.score) || r.score < 1 || r.score > 20)) {
    throw new Error('Enter a score for every golfer before saving the hole.')
  }

  if (!(event.holes || []).some(h => Number(h.hole_number) === Number(hole))) {
    const { error } = await supabase.from('event_holes').insert({ event_id: event.id, hole_number: hole, par: Number(par) })
    if (error && error.code !== '23505') throw error
  }

  // Everything below is worked out on the phone first, then sent at once (one
  // round trip instead of one per table), so saving is quick on weak signal.
  const writes = []
  const send = async query => {
    const { error } = await query
    if (error) throw error
  }
  writes.push(send(supabase.from('event_hole_scores').upsert(
    scoreRows.map(({ player, score }) => ({ event_id: event.id, group_id: group.id, event_player_id: player.id, hole_number: hole, score })),
    { onConflict: 'event_player_id,hole_number' }
  )))

  if (side?.round && side.round.games.length) {
    const sideRound = side.round
    const holeScores = {}
    const savedScores = []
    scoreRows.forEach(({ player, score }) => {
      const rp = roundPlayerFor(player, sideRound)
      if (!rp) return
      holeScores[rp.id] = String(score)
      ;(event.scores || []).filter(row => row.event_player_id === player.id).forEach(row => {
        savedScores.push({ player_id: rp.id, hole: Number(row.hole_number), score: row.score, par: holePar(event, row.hole_number) })
      })
    })
    const sequence = [...new Set([...savedScores.map(row => row.hole), Number(hole)])].sort((a, b) => a - b)

    // Correcting an earlier hole re-scores the saved holes after it too,
    // because Wolf stakes, Skins carryovers and the poker deal follow on.
    const replay = replayFromHole({
      round: sideRound,
      results: { ...side.results, scores: savedScores },
      sequence,
      editIndex: sequence.indexOf(Number(hole)),
      playedCount: sequence.length,
      inputs: { holeScores, holePar: par, wolfPlayerId, partnerPlayerId, pokerSelections },
      applyNettPokerFlags: event.scoring_basis === 'nett'
    })
    if (replay.error) throw new Error(replay.error)

    // Upserted, so a retried or repeated save of this hole can't hit a duplicate error.
    const types = new Set(sideRound.games.map(game => game.game_type))
    const rowsFor = pick => replay.writes.flatMap(({ write }) => pick(write) || [])
    for (const [type, table, rows] of [
      ['wolf', 'wolf_results', rowsFor(write => write.wolfRow).filter(row => row.wolf_player_id)],
      ['skins', 'skins_results', rowsFor(write => write.skinsRow)],
      ['poker', 'poker_results', rowsFor(write => write.pokerRows)]
    ]) {
      if (!types.has(type)) continue
      writes.push(writeHoleRows(table, sideRound.id, hole, rows))
    }
  }

  const progress = Number(group.current_hole) || 1
  const next = hole >= 18 ? 18 : hole + 1
  const furthest = Math.max(progress, next)
  const completed = group.status === 'completed' || hole >= 18
  writes.push(send(supabase
    .from('event_groups')
    .update({ current_hole: furthest, status: completed ? 'completed' : 'active' })
    .eq('id', group.id)))
  if (side?.round) {
    writes.push(supabase.from('rounds').update({ current_hole: furthest, status: completed ? 'completed' : 'active' }).eq('id', side.round.id).then(() => {}, () => {}))
  }
  await Promise.all(writes)

  const editingEarlier = hole < progress
  return { finished: completed && !editingEarlier && hole >= 18, nextHole: editingEarlier ? progress : next }
}

export function buildEventLeaderboard(event) {
  if (!event) return []
  const parByHole = new Map((event.holes || []).map(h => [Number(h.hole_number), Number(h.par)]))
  const rows = (event.groups || [])
    .flatMap(group => (group.players || []).map(p => ({ ...p, group_number: Number(group.group_number) })))
    .map(player => {
      const mine = (event.scores || []).filter(s => s.event_player_id === player.id)
      let totalScore = 0
      let totalPar = 0
      mine.forEach(s => {
        totalScore += Number(s.score)
        totalPar += parByHole.get(Number(s.hole_number)) || 4
      })
      return { ...player, thru: mine.length, totalScore, totalPar, toPar: totalScore - totalPar }
    })
  rows.sort((a, b) => {
    if (a.thru === 0 && b.thru > 0) return 1
    if (b.thru === 0 && a.thru > 0) return -1
    if (a.toPar !== b.toPar) return a.toPar - b.toPar
    if (a.thru !== b.thru) return b.thru - a.thru
    if (a.totalScore !== b.totalScore) return a.totalScore - b.totalScore
    return a.display_name.localeCompare(b.display_name)
  })
  let prev = null
  let prevPos = 0
  return rows.map((row, index) => {
    const same = prev && row.thru === prev.thru && row.toPar === prev.toPar && row.totalScore === prev.totalScore
    const position = same ? prevPos : index + 1
    prev = row
    prevPos = position
    return { ...row, position }
  })
}

export function formatToPar(value, thru) {
  if (!thru) return '—'
  if (value === 0) return 'E'
  return value > 0 ? `+${value}` : `${value}`
}

// Follows an event live and works out which group (if any) this phone scores.
export function useLiveEvent(eventCode) {
  const [event, setEvent] = useState(null)
  const [myGroup, setMyGroup] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const timer = useRef(null)

  const load = useCallback(
    async ({ quiet } = {}) => {
      if (!quiet) setRefreshing(true)
      try {
        const [fresh, { data }] = await withFreshLogin(supabase.auth, () =>
          Promise.all([fetchEventByCode(eventCode), supabase.auth.getSession()])
        )
        if (!fresh) {
          setError('Event not found. Check the code and try again.')
          return null
        }
        const userId = data.session?.user?.id
        setEvent(fresh)
        setMyGroup(fresh.groups.find(g => userId && g.scorer_user_id === userId) || null)
        setError('')
        return fresh
      } catch (err) {
        reportError(err)
        setError(describeLoadError(err, 'Could not load the event.'))
        return null
      } finally {
        setLoading(false)
        setRefreshing(false)
      }
    },
    [eventCode]
  )

  useEffect(() => {
    load({ quiet: true })
  }, [load])

  useEffect(() => {
    if (!event?.id) return undefined
    const reload = () => {
      clearTimeout(timer.current)
      timer.current = setTimeout(() => load({ quiet: true }), 300)
    }
    const filter = `event_id=eq.${event.id}`
    const channel = supabase.channel(`event-live-${event.id}-${Date.now()}`)
    for (const table of ['event_groups', 'event_players', 'event_holes', 'event_hole_scores']) {
      channel.on('postgres_changes', { event: '*', schema: 'public', table, filter }, reload)
    }
    channel.subscribe()
    const sub = AppState.addEventListener('change', state => state === 'active' && reload())
    return () => {
      clearTimeout(timer.current)
      sub.remove()
      supabase.removeChannel(channel)
    }
  }, [event?.id, load])

  return { event, myGroup, error, loading, refreshing, refresh: () => load(), reload: () => load({ quiet: true }) }
}
