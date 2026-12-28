// THE POT — turning one hole's entered scores into the rows that get saved.
// Pure: given the round, what has been saved so far, and the scorer's inputs,
// returns exactly the rows the web app's saveHole() writes. The native app
// uses this; the web app can switch to it later.

import {
  calculateCombinedPositions,
  calculatePokerSelection,
  deriveMatchplayHole,
  deriveSkinsWinnerId,
  deriveWolfOutcome,
  getCurrentSkinsValue,
  getMatchplayTeams,
  getSkinsSettings,
  getSkinsTeams,
  inPlayOrder,
  makeEmptyPokerSelection,
  nettPokerFlagsFromScore,
  nextMatchplayState
} from './scoring.js'
import { dealPokerCards } from './pokerDeck.js'

const hasGame = (round, type) => round.games.some(game => game.game_type === type)

// Toggle a manual poker flag. A player takes one putt count per hole (1, 3 or
// 4 putts), and a chip-in means no putts at all, so those choices exclude
// each other.
const PUTT_FLAGS = ['onePutt', 'threePutt', 'fourPutt', 'chipIn']
export function togglePokerFlag(selection = makeEmptyPokerSelection(), field) {
  const next = { ...selection, [field]: !selection[field] }
  if (next[field] && PUTT_FLAGS.includes(field)) {
    PUTT_FLAGS.filter(f => f !== field).forEach(f => {
      next[f] = false
    })
  }
  return next
}

// Saved scores for one hole, so a reopened or undone hole pre-fills.
export function readRoundHole(scoreRows, hole) {
  const rows = (scoreRows || []).filter(row => Number(row.hole) === Number(hole))
  const scores = {}
  rows.forEach(row => {
    scores[row.player_id] = row.score == null ? '' : String(row.score)
  })
  const par = rows.find(row => row.par)?.par
  return { scores, par: par ? Number(par) : 4 }
}

// Wolf stake carries: each tied hole in a row adds 1 to the next hole's stake.
export function currentWolfStake(wolfResults) {
  let stake = 1
  for (let i = wolfResults.length - 1; i >= 0; i--) {
    if (wolfResults[i].result === 'tie') stake += 1
    else break
  }
  return stake
}

export function buildHoleWrite({
  round,
  hole,
  holeScores,
  holePar,
  wolfPlayerId,
  partnerPlayerId,
  pokerSelections,
  prior,
  // Events scored on gross don't award nett birdie/eagle cards or wipes.
  applyNettPokerFlags = true
}) {
  const par = Number(holePar) || 4
  // Rows already saved for this hole are replaced, not added to, so they
  // never count toward stakes, carryovers or cards already dealt.
  const otherHoles = rows => (rows || []).filter(row => Number(row.hole) !== Number(hole))
  const wolfResults = otherHoles(prior?.wolf)
  const skinsResults = otherHoles(prior?.skins)
  const pokerResults = otherHoles(prior?.poker)
  const matchplayResults = otherHoles(prior?.matchplay)

  // A blank score counts as par.
  const scoreByPlayerId = {}
  round.players.forEach(player => {
    const raw = holeScores?.[player.id]
    scoreByPlayerId[player.id] = raw === '' || raw == null ? par : Number(raw)
  })

  const bad = round.players.find(player => {
    const value = scoreByPlayerId[player.id]
    return !Number.isInteger(value) || value < 1 || value > 20
  })
  if (bad) {
    return { error: 'Enter a score between 1 and 20 for every golfer before locking the hole.' }
  }

  const write = {
    scoreByPlayerId,
    scoreRows: round.players.map(player => ({
      round_id: round.id,
      player_id: player.id,
      hole,
      score: scoreByPlayerId[player.id],
      par
    })),
    wolfRow: null,
    skinsRow: null,
    pokerRows: [],
    matchplayRow: null
  }

  if (hasGame(round, 'wolf')) {
    const derived = deriveWolfOutcome({
      players: round.players,
      wolfPlayerId,
      partnerPlayerId,
      scoreByPlayerId,
      par
    })
    const result = derived?.result ?? 'tie'
    const scoreType = derived?.scoreType ?? 'normal'
    const settings = round.games.find(game => game.game_type === 'wolf')?.settings || {}
    let multiplier = 1
    if (scoreType === 'birdie') multiplier = Number(settings.birdieMultiplier || 2)
    if (scoreType === 'eagle') multiplier = Number(settings.eagleMultiplier || 3)

    write.wolfRow = {
      round_id: round.id,
      hole,
      wolf_player_id: wolfPlayerId,
      partner_player_id: partnerPlayerId || null,
      result,
      stake: currentWolfStake(wolfResults),
      score_type: scoreType,
      multiplier: result === 'tie' ? 1 : multiplier
    }
  }

  if (hasGame(round, 'skins')) {
    const settings = getSkinsSettings(round)
    const winnerId = deriveSkinsWinnerId({
      players: round.players,
      mode: settings.mode,
      teams: getSkinsTeams(round),
      scoreByPlayerId
    }) ?? ''
    const isTeam = settings.mode === 'team'
    const isTie = winnerId === ''
    write.skinsRow = {
      round_id: round.id,
      hole,
      winner_player_id: !isTeam && winnerId ? winnerId : null,
      winner_team: isTeam && winnerId ? winnerId : null,
      skins_won: isTie ? 0 : settings.carryovers ? getCurrentSkinsValue(round, skinsResults) : 1
    }
  }

  if (hasGame(round, 'poker')) {
    const players = round.players.map(player => {
      const selection = {
        ...(pokerSelections?.[player.id] || makeEmptyPokerSelection()),
        ...(applyNettPokerFlags ? nettPokerFlagsFromScore(scoreByPlayerId[player.id], par) : {})
      }
      return { player, ...calculatePokerSelection(selection) }
    })
    const alreadyDealt = pokerResults.reduce((total, row) => total + Number(row.cards_earned || 0), 0)
    // Shuffles in a fresh deck if the 52 cards run out.
    const { hands } = dealPokerCards(`${round.id}-${round.round_code}`, alreadyDealt, players.map(p => p.cards))
    write.pokerRows = players.map(({ player, cards, fines, achievements }, index) => ({
      round_id: round.id,
      player_id: player.id,
      hole,
      cards_earned: cards,
      fines,
      achievements: { events: achievements, cards: hands[index] }
    }))
  }

  if (hasGame(round, 'matchplay') && !matchplayResults.some(row => row.decided)) {
    const outcome = deriveMatchplayHole(getMatchplayTeams(round), scoreByPlayerId)
    if (outcome) {
      const priorRow = inPlayOrder(round, matchplayResults).at(-1)
      const state = nextMatchplayState(priorRow, outcome.holeWinner, matchplayResults.length)
      write.matchplayRow = {
        round_id: round.id,
        hole,
        hole_winner: outcome.holeWinner,
        team_one_score: outcome.teamOneScore,
        team_two_score: outcome.teamTwoScore,
        lead_team: state.leadTeam,
        lead_amount: state.leadAmount,
        decided: state.decided
      }
    }
  }

  return write
}

// Season points for a finished round, for players linked to a profile.
export function getSeasonPointScale(playerCount) {
  if (playerCount === 4) return [100, 70, 50, 30]
  if (playerCount === 3) return [100, 65, 40]
  return [100, 50]
}

export function buildSeasonRows(round, wolfRows, skinsRows, pokerRows, now = new Date()) {
  const combined = calculateCombinedPositions(round, wolfRows, skinsRows, pokerRows)
  const sorted = [...round.players]
    .map(player => ({ player, total: Math.round(Number(combined[player.id]?.total || 0) * 100) / 100 }))
    .sort((a, b) => b.total - a.total)

  const scale = getSeasonPointScale(round.players.length)
  const completedAt = now.toISOString()
  const rows = []

  let index = 0
  while (index < sorted.length) {
    let end = index
    while (end + 1 < sorted.length && Math.abs(sorted[end + 1].total - sorted[index].total) < 0.005) end += 1

    const points = scale.slice(index, end + 1)
    const averaged = points.length ? points.reduce((sum, value) => sum + value, 0) / points.length : 0

    for (let i = index; i <= end; i += 1) {
      const entry = sorted[i]
      if (!entry.player.profile_id) continue
      rows.push({
        round_id: round.id,
        profile_id: entry.player.profile_id,
        season_year: now.getFullYear(),
        final_position: index + 1,
        is_tie: end > index,
        pot_total: entry.total,
        season_points: Math.round(averaged * 100) / 100,
        player_count: round.players.length,
        completed_at: completedAt,
        updated_at: completedAt
      })
    }
    index = end + 1
  }
  return rows
}

// Team pairing choice ('12v34' etc.) to player orders, as stored in settings.
export function pairingOrders(pairing) {
  if (pairing === '13v24') return { teamOneOrders: [1, 3], teamTwoOrders: [2, 4] }
  if (pairing === '14v23') return { teamOneOrders: [1, 4], teamTwoOrders: [2, 3] }
  return { teamOneOrders: [1, 2], teamTwoOrders: [3, 4] }
}

const ACHIEVEMENT_FLAGS = { one_putt: 'onePutt', chip_in: 'chipIn', three_putt: 'threePutt', four_putt: 'fourPutt' }

// Everything the scorer entered for a hole that has already been saved, so it
// can be shown again for editing: scores, par, the wolf and partner, and the
// manual poker flags (score-based ones are worked out again from the score).
export function savedHoleInputs(round, results, hole) {
  const { scores, par } = readRoundHole(results?.scores, hole)
  const wolfRow = (results?.wolf || []).find(row => Number(row.hole) === Number(hole))
  const pokerSelections = {}
  round.players.forEach(player => {
    const selection = makeEmptyPokerSelection()
    const row = (results?.poker || []).find(r => Number(r.hole) === Number(hole) && r.player_id === player.id)
    ;(row?.achievements?.events || []).forEach(event => {
      if (ACHIEVEMENT_FLAGS[event]) selection[ACHIEVEMENT_FLAGS[event]] = true
    })
    pokerSelections[player.id] = selection
  })
  return {
    holeScores: scores,
    holePar: par,
    wolfPlayerId: wolfRow?.wolf_player_id || '',
    partnerPlayerId: wolfRow?.partner_player_id || '',
    pokerSelections
  }
}

// Re-scores a round from an edited hole onwards. Carryovers, wolf stakes, the
// poker deck and the matchplay state all depend on earlier holes, so every
// later hole is rebuilt in order from its saved inputs. Returns one write per
// hole from the edited one to the last one played, plus the final result rows.
export function replayFromHole({ round, results, sequence, editIndex, playedCount, inputs, applyNettPokerFlags = true }) {
  const byHole = rows => {
    const map = new Map()
    ;(rows || []).forEach(row => {
      const key = Number(row.hole)
      if (!map.has(key)) map.set(key, [])
      map.get(key).push(row)
    })
    return map
  }
  const saved = { wolf: byHole(results?.wolf), skins: byHole(results?.skins), poker: byHole(results?.poker), matchplay: byHole(results?.matchplay) }
  const acc = { wolf: [], skins: [], poker: [], matchplay: [] }
  for (let i = 0; i < editIndex; i++) {
    const hole = Number(sequence[i])
    for (const key of Object.keys(acc)) acc[key].push(...(saved[key].get(hole) || []))
  }
  const writes = []
  for (let i = editIndex; i < playedCount; i++) {
    const hole = Number(sequence[i])
    const holeInputs = i === editIndex ? inputs : savedHoleInputs(round, results, hole)
    const write = buildHoleWrite({ round, hole, prior: { ...acc }, applyNettPokerFlags, ...holeInputs })
    if (write.error) return { error: `Hole ${hole}: ${write.error}` }
    writes.push({ hole, write })
    if (write.wolfRow) acc.wolf.push(write.wolfRow)
    if (write.skinsRow) acc.skins.push(write.skinsRow)
    acc.poker.push(...write.pokerRows)
    if (write.matchplayRow) acc.matchplay.push(write.matchplayRow)
  }
  return { writes, final: acc }
}
