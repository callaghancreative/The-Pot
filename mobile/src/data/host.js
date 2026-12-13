import AsyncStorage from '@react-native-async-storage/async-storage'
import { supabase } from '../lib/supabase'
import { ensureAnonymousUser } from './rounds'
import { buildHoleWrite, buildSeasonRows, pairingOrders, replayFromHole } from '../../../shared/hole.js'
import { buildHoleSequence, getPokerRevealTotalSteps, makeRoundCode } from '../../../shared/scoring.js'

const HOSTED_KEY = 'thePotHostedRound'

// The round this phone is scoring, so it can be picked up again after the app
// is closed (the web app does the same with browser storage).
export async function getHostedRound() {
  try {
    const raw = await AsyncStorage.getItem(HOSTED_KEY)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}
export const setHostedRound = value => AsyncStorage.setItem(HOSTED_KEY, JSON.stringify(value))
export const clearHostedRound = () => AsyncStorage.removeItem(HOSTED_KEY)

async function generateUniqueRoundCode() {
  for (let attempt = 0; attempt < 10; attempt++) {
    const code = makeRoundCode()
    const { data, error } = await supabase.from('rounds').select('id').eq('round_code', code).maybeSingle()
    if (error) throw error
    if (!data) return code
  }
  throw new Error('Could not generate a unique round code.')
}

export function validateRoundSetup(setup) {
  const names = setup.players.map(p => p.name.trim())
  const { games } = setup
  if (names.some(name => !name)) return 'Please enter a name for every player.'
  if (!games.wolf && !games.skins && !games.poker && !games.matchplay) return 'Please select at least one game.'
  if (games.wolf && names.length === 2) return 'Wolf needs 3 or 4 players.'
  if (games.skins && setup.skins.mode === 'team' && names.length !== 4) return 'Team Skins requires exactly 4 players.'
  if (games.matchplay && names.length !== 4) return 'Team Matchplay requires exactly 4 players.'
  return ''
}

// Same rows as the web app's createRound().
export async function createRound(setup) {
  const problem = validateRoundSetup(setup)
  if (problem) throw new Error(problem)

  const host = await ensureAnonymousUser()
  const roundCode = await generateUniqueRoundCode()

  const { data: round, error: roundError } = await supabase
    .from('rounds')
    .insert({
      round_code: roundCode,
      starting_hole: Number(setup.startingHole),
      current_hole: Number(setup.startingHole),
      status: 'active',
      host_user_id: host.id
    })
    .select()
    .single()
  if (roundError) throw roundError

  const { error: playersError } = await supabase.from('players').insert(
    setup.players.map((player, index) => ({
      round_id: round.id,
      name: player.name.trim(),
      player_order: index + 1,
      profile_id: player.profileId || null
    }))
  )
  if (playersError) throw playersError

  const gameRows = []
  const { games } = setup
  if (games.wolf) {
    gameRows.push({
      round_id: round.id,
      game_type: 'wolf',
      settings: {
        dollarsPerPoint: Number(setup.wolf.dollarsPerPoint),
        birdieMultiplier: Number(setup.wolf.birdieMultiplier),
        eagleMultiplier: Number(setup.wolf.eagleMultiplier)
      }
    })
  }
  if (games.skins) {
    gameRows.push({
      round_id: round.id,
      game_type: 'skins',
      settings: {
        mode: setup.skins.mode,
        dollarsPerSkin: Number(setup.skins.dollarsPerSkin),
        carryovers: Boolean(setup.skins.carryovers),
        ...(setup.skins.mode === 'team' ? pairingOrders(setup.skins.pairing) : {})
      }
    })
  }
  if (games.poker) {
    gameRows.push({
      round_id: round.id,
      game_type: 'poker',
      settings: {
        fineValue: Number(setup.poker.fineValue),
        buyIn: Number(setup.poker.buyIn),
        revealMode: setup.poker.revealMode
      }
    })
  }
  if (games.matchplay) {
    // Team Skins and Matchplay share one pairing when both are on.
    const pairing = games.skins && setup.skins.mode === 'team' ? setup.skins.pairing : setup.matchplay.pairing
    gameRows.push({
      round_id: round.id,
      game_type: 'matchplay',
      settings: { decides: 'lunch', ...pairingOrders(pairing) }
    })
  }

  const { error: gamesError } = await supabase.from('round_games').insert(gameRows)
  if (gamesError) throw gamesError

  await setHostedRound({ roundId: round.id, roundCode: round.round_code, hostToken: round.host_token })
  return round
}

// Writes one game's rows for a hole. Rows are upserted on the table's unique
// key (one row per hole, or per player per hole for poker), so saving the same
// hole twice (a retry after lost signal, a double tap, the offline queue
// replaying a save that had in fact gone through) replaces the rows instead
// of failing with a duplicate error. No rows means the hole has no result for
// that game, so any older row is cleared.
export const CONFLICT_KEYS = {
  wolf_results: 'round_id,hole',
  skins_results: 'round_id,hole',
  poker_results: 'round_id,player_id,hole',
  matchplay_results: 'round_id,hole'
}

export async function writeHoleRows(table, roundId, hole, rows, { select = false } = {}) {
  const list = rows == null ? [] : Array.isArray(rows) ? rows : [rows]
  if (!list.length) {
    const { error } = await supabase.from(table).delete().eq('round_id', roundId).eq('hole', hole)
    if (error) throw error
    return []
  }
  let query = supabase.from(table).upsert(list, { onConflict: CONFLICT_KEYS[table] })
  if (select) query = query.select()
  const { data, error } = await query
  if (error) throw error
  return data || []
}

// Saves one hole. Mirrors the web app's saveHole(): scores, then each game's
// result row, then moves the round on (or finishes it and records season
// points). `results` is what has been saved so far for the round.
export async function saveHole({ round, results, holeIndex, inputs }) {
  const sequence = buildHoleSequence(round.starting_hole)
  const hole = sequence[holeIndex]
  const write = buildHoleWrite({ round, hole, prior: results, ...inputs })
  if (write.error) throw new Error(write.error)

  const { error: scoresError } = await supabase
    .from('round_hole_scores')
    .upsert(write.scoreRows, { onConflict: 'player_id,hole' })
  if (scoresError) throw scoresError

  const inserted = { wolf: null, skins: null, poker: [] }

  if (write.wolfRow) {
    inserted.wolf = (await writeHoleRows('wolf_results', round.id, hole, write.wolfRow, { select: true }))[0] || null
  }
  if (write.skinsRow) {
    inserted.skins = (await writeHoleRows('skins_results', round.id, hole, write.skinsRow, { select: true }))[0] || null
  }
  if (write.pokerRows.length) {
    inserted.poker = await writeHoleRows('poker_results', round.id, hole, write.pokerRows, { select: true })
  }
  if (write.matchplayRow) {
    await writeHoleRows('matchplay_results', round.id, hole, write.matchplayRow)
  }

  const nextIndex = holeIndex + 1
  if (nextIndex >= 18) {
    const others = rows => rows.filter(row => Number(row.hole) !== Number(hole))
    const seasonRows = buildSeasonRows(
      round,
      inserted.wolf ? [...others(results.wolf), inserted.wolf] : others(results.wolf),
      inserted.skins ? [...others(results.skins), inserted.skins] : others(results.skins),
      [...others(results.poker), ...inserted.poker]
    )
    if (seasonRows.length) {
      const { error } = await supabase.from('season_results').upsert(seasonRows, { onConflict: 'round_id,profile_id' })
      if (error) throw error
    }
    const { error } = await supabase
      .from('rounds')
      .update({ status: 'completed', completed_at: new Date().toISOString() })
      .eq('id', round.id)
    if (error) throw error
    return { finished: true, hole, write }
  }

  const { error } = await supabase.from('rounds').update({ current_hole: sequence[nextIndex] }).eq('id', round.id)
  if (error) throw error
  return { finished: false, hole, nextHole: sequence[nextIndex], write }
}

// Re-saves an earlier hole and re-scores every hole after it, so carryovers,
// wolf stakes, poker cards and the matchplay state stay right. `playedCount`
// is how many holes have been scored (18 once the round is finished).
export async function editHole({ round, results, editIndex, playedCount, inputs }) {
  const sequence = buildHoleSequence(round.starting_hole)
  const replay = replayFromHole({ round, results, sequence, editIndex, playedCount, inputs })
  if (replay.error) throw new Error(replay.error)
  const edited = replay.writes[0]

  const { error: scoresError } = await supabase
    .from('round_hole_scores')
    .upsert(edited.write.scoreRows, { onConflict: 'player_id,hole' })
  if (scoresError) throw scoresError

  const types = new Set(round.games.map(game => game.game_type))
  for (const { hole, write } of replay.writes) {
    for (const [type, table, rows] of [
      ['wolf', 'wolf_results', write.wolfRow],
      ['skins', 'skins_results', write.skinsRow],
      ['poker', 'poker_results', write.pokerRows],
      ['matchplay', 'matchplay_results', write.matchplayRow]
    ]) {
      if (!types.has(type)) continue
      await writeHoleRows(table, round.id, hole, rows)
    }
  }

  if (round.status === 'completed') {
    const seasonRows = buildSeasonRows(round, replay.final.wolf, replay.final.skins, replay.final.poker, round.completed_at ? new Date(round.completed_at) : new Date())
    if (seasonRows.length) {
      const { error } = await supabase.from('season_results').upsert(seasonRows, { onConflict: 'round_id,profile_id' })
      if (error) throw error
    }
  }
  return { hole: edited.hole, write: edited.write }
}

// Removes the last scored hole's game results so it can be scored again.
export async function undoLastHole({ round, holeIndex }) {
  const played = holeIndex >= 18 ? 18 : holeIndex
  if (played <= 0) throw new Error('There is no completed hole to undo yet.')
  const sequence = buildHoleSequence(round.starting_hole)
  const undoHole = sequence[played - 1]
  const types = new Set(round.games.map(game => game.game_type))

  for (const [type, table] of [['wolf', 'wolf_results'], ['skins', 'skins_results'], ['poker', 'poker_results'], ['matchplay', 'matchplay_results']]) {
    if (!types.has(type)) continue
    const { error } = await supabase.from(table).delete().eq('round_id', round.id).eq('hole', undoHole)
    if (error) throw error
  }

  const { error } = await supabase
    .from('rounds')
    .update({ current_hole: undoHole, status: 'active', completed_at: null, poker_reveal_step: 0 })
    .eq('id', round.id)
  if (error) throw error
  return undoHole
}

export async function revealNextPokerHand(round) {
  const next = Math.min((Number(round.poker_reveal_step) || 0) + 1, getPokerRevealTotalSteps(round.players.length))
  const { error } = await supabase.from('rounds').update({ poker_reveal_step: next }).eq('id', round.id)
  if (error) throw error
  return next
}
