import AsyncStorage from '@react-native-async-storage/async-storage'
import { supabase } from '../lib/supabase'
import { ensureAnonymousUser } from './rounds'
import { pairingOrders } from '../../../shared/hole.js'
import { getPokerRevealTotalSteps, makeRandomWolfOrder, makeRoundCode } from '../../../shared/scoring.js'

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
        eagleMultiplier: Number(setup.wolf.eagleMultiplier),
        wolfOrder: makeRandomWolfOrder(setup.players.length)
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

// Locking, editing and undoing holes are saved in the background: see
// shared/holeSync.js and data/holeQueue.js.

export async function revealNextPokerHand(round) {
  const next = Math.min((Number(round.poker_reveal_step) || 0) + 1, getPokerRevealTotalSteps(round.players.length))
  const { error } = await supabase.from('rounds').update({ poker_reveal_step: next }).eq('id', round.id)
  if (error) throw error
  return next
}
