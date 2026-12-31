// THE POT — saving holes in the background.
//
// Locking a hole used to wait for six or more server round trips, one after
// another, before the next hole showed. On a golf course with one bar of
// signal that is several seconds of staring at a spinner. Instead, each save
// is turned into a "hole op": the exact rows to write, worked out on the
// phone. The op is applied to what's on screen straight away, queued, and
// sent in the background. Every write in an op goes out at once (one round
// trip), and every write is an upsert on the table's unique key, so sending
// the same op twice (a retry after lost signal) just writes the same rows
// again.
//
// Pure: no Supabase here. The app runs the requests from holeOpRequests().

import { buildHoleWrite, buildSeasonRows, replayFromHole } from './hole.js'
import { buildHoleSequence } from './scoring.js'

export const GAME_TABLES = {
  wolf: 'wolf_results',
  skins: 'skins_results',
  poker: 'poker_results',
  matchplay: 'matchplay_results'
}

export const HOLE_CONFLICT_KEYS = {
  wolf_results: 'round_id,hole',
  skins_results: 'round_id,hole',
  poker_results: 'round_id,player_id,hole',
  matchplay_results: 'round_id,hole',
  round_hole_scores: 'player_id,hole',
  season_results: 'round_id,profile_id'
}

const GAME_TYPES = Object.keys(GAME_TABLES)
const asList = value => (value == null ? [] : Array.isArray(value) ? value : [value])
const makeId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

function holeResults(write) {
  return {
    wolf: write.wolfRow,
    skins: write.skinsRow,
    poker: write.pokerRows,
    matchplay: write.matchplayRow
  }
}

// Locks the next hole to play. Returns { error } or { op, write, hole, finished, nextHole }.
export function planHoleSave({ round, results, holeIndex, inputs, now = new Date() }) {
  const sequence = buildHoleSequence(round.starting_hole)
  const hole = sequence[holeIndex]
  const write = buildHoleWrite({ round, hole, prior: results, ...inputs })
  if (write.error) return { error: write.error }

  const games = round.games.map(game => game.game_type).filter(type => GAME_TYPES.includes(type))
  const op = {
    id: makeId(),
    roundId: round.id,
    kind: 'save',
    hole,
    games,
    // A fresh save only writes the games that have a result; it doesn't clear
    // anything (matchplay has no row once the match is decided).
    clearEmpty: false,
    scoreRows: write.scoreRows,
    holes: [{ hole, ...holeResults(write) }],
    seasonRows: [],
    roundPatch: null
  }

  const nextIndex = holeIndex + 1
  if (nextIndex >= 18) {
    const others = rows => (rows || []).filter(row => Number(row.hole) !== Number(hole))
    op.seasonRows = buildSeasonRows(
      round,
      write.wolfRow ? [...others(results.wolf), write.wolfRow] : others(results.wolf),
      write.skinsRow ? [...others(results.skins), write.skinsRow] : others(results.skins),
      [...others(results.poker), ...write.pokerRows],
      now
    )
    op.roundPatch = { status: 'completed', completed_at: now.toISOString() }
    return { op, write, hole, finished: true }
  }
  op.roundPatch = { current_hole: sequence[nextIndex] }
  return { op, write, hole, finished: false, nextHole: sequence[nextIndex] }
}

// Re-saves an earlier hole and re-scores every hole after it.
export function planHoleEdit({ round, results, editIndex, playedCount, inputs }) {
  const sequence = buildHoleSequence(round.starting_hole)
  const replay = replayFromHole({ round, results, sequence, editIndex, playedCount, inputs })
  if (replay.error) return { error: replay.error }
  const edited = replay.writes[0]
  const games = round.games.map(game => game.game_type).filter(type => GAME_TYPES.includes(type))
  const op = {
    id: makeId(),
    roundId: round.id,
    kind: 'edit',
    hole: edited.hole,
    games,
    // A replayed hole with no result for a game (say the match was closed
    // out earlier now) must lose any older row.
    clearEmpty: true,
    scoreRows: edited.write.scoreRows,
    holes: replay.writes.map(({ hole, write }) => ({ hole, ...holeResults(write) })),
    seasonRows:
      round.status === 'completed'
        ? buildSeasonRows(round, replay.final.wolf, replay.final.skins, replay.final.poker, round.completed_at ? new Date(round.completed_at) : new Date())
        : [],
    roundPatch: null
  }
  return { op, write: edited.write, hole: edited.hole }
}

// Removes the last scored hole's game results so it can be scored again.
export function planUndo({ round, playedCount }) {
  if (playedCount <= 0) return { error: 'There is no completed hole to undo yet.' }
  const sequence = buildHoleSequence(round.starting_hole)
  const hole = sequence[playedCount - 1]
  const games = round.games.map(game => game.game_type).filter(type => GAME_TYPES.includes(type))
  const op = {
    id: makeId(),
    roundId: round.id,
    kind: 'undo',
    hole,
    games,
    clearEmpty: true,
    scoreRows: [],
    holes: [{ hole, wolf: null, skins: null, poker: [], matchplay: null }],
    seasonRows: [],
    roundPatch: { current_hole: hole, status: 'active', completed_at: null, poker_reveal_step: 0 }
  }
  return { op, hole }
}

// A change to the round row only (the poker showdown's next reveal step).
export function planRoundPatch(round, roundPatch, kind = 'reveal') {
  return {
    op: {
      id: makeId(),
      roundId: round.id,
      kind,
      hole: null,
      games: [],
      clearEmpty: false,
      scoreRows: [],
      holes: [],
      seasonRows: [],
      roundPatch
    }
  }
}

// The writes for one op. They don't depend on each other, so the app sends
// them all at once.
export function holeOpRequests(op) {
  const requests = []
  if (op.scoreRows?.length) {
    requests.push({ action: 'upsert', table: 'round_hole_scores', rows: op.scoreRows, onConflict: HOLE_CONFLICT_KEYS.round_hole_scores })
  }
  for (const type of op.games || []) {
    const table = GAME_TABLES[type]
    const rows = []
    const emptyHoles = []
    for (const entry of op.holes || []) {
      const list = asList(entry[type])
      if (list.length) rows.push(...list)
      else emptyHoles.push(entry.hole)
    }
    if (rows.length) requests.push({ action: 'upsert', table, rows, onConflict: HOLE_CONFLICT_KEYS[table] })
    if (op.clearEmpty && emptyHoles.length) requests.push({ action: 'delete', table, roundId: op.roundId, holes: emptyHoles })
  }
  if (op.seasonRows?.length) {
    requests.push({ action: 'upsert', table: 'season_results', rows: op.seasonRows, onConflict: HOLE_CONFLICT_KEYS.season_results })
  }
  if (op.roundPatch) requests.push({ action: 'update', table: 'rounds', roundId: op.roundId, patch: op.roundPatch })
  return requests
}

// Runs one op's requests at once through a Supabase client. Throws the first
// error; running the op again is always safe.
export async function runHoleOp(supabase, op) {
  await Promise.all(
    holeOpRequests(op).map(async request => {
      let query
      if (request.action === 'upsert') {
        query = supabase.from(request.table).upsert(request.rows, { onConflict: request.onConflict })
      } else if (request.action === 'delete') {
        query = supabase.from(request.table).delete().eq('round_id', request.roundId).in('hole', request.holes)
      } else {
        query = supabase.from(request.table).update(request.patch).eq('id', request.roundId)
      }
      const { error } = await query
      if (error) throw error
    })
  )
}

// What's on screen: the saved round with every op that hasn't reached the
// server yet laid over it, in order.
export function applyHoleOps(round, results, ops) {
  if (!round || !results || !ops?.length) return { round, results }
  const sequence = buildHoleSequence(round.starting_hole)
  const position = hole => sequence.indexOf(Number(hole))
  let nextRound = round
  const next = {
    ...results,
    scores: [...(results.scores || [])],
    wolf: [...(results.wolf || [])],
    skins: [...(results.skins || [])],
    poker: [...(results.poker || [])],
    matchplay: [...(results.matchplay || [])]
  }

  for (const op of ops) {
    if (op.roundId !== round.id) continue
    if (op.scoreRows?.length) {
      const replaced = new Set(op.scoreRows.map(row => `${row.player_id}:${Number(row.hole)}`))
      next.scores = [...next.scores.filter(row => !replaced.has(`${row.player_id}:${Number(row.hole)}`)), ...op.scoreRows]
    }
    for (const type of op.games || []) {
      for (const entry of op.holes || []) {
        const list = asList(entry[type])
        if (!list.length && !op.clearEmpty) continue
        next[type] = [...next[type].filter(row => Number(row.hole) !== Number(entry.hole)), ...list]
      }
    }
    if (op.roundPatch) nextRound = { ...nextRound, ...op.roundPatch }
  }

  // Same order the server returns: play order (matchplay by hole number).
  for (const type of ['wolf', 'skins', 'poker']) {
    next[type] = next[type]
      .map((row, index) => ({ row, index }))
      .sort((a, b) => position(a.row.hole) - position(b.row.hole) || a.index - b.index)
      .map(item => item.row)
  }
  next.matchplay = [...next.matchplay].sort((a, b) => Number(a.hole) - Number(b.hole))
  return { round: nextRound, results: next }
}

// Network trouble (worth waiting for signal) as opposed to the server saying no.
export function isNetworkError(err) {
  const message = `${err?.message || ''} ${err?.details || ''} ${err?.name || ''}`
  return /network request failed|failed to fetch|fetch failed|load failed|networkerror|fetcherror|timed? ?out|aborted|offline|internet connection/i.test(message)
}
