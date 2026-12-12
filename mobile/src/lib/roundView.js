// Everything a scoreboard shows for a round, worked out from the round and its
// saved results. Mirrors the web app's live-viewer calculations exactly, using
// the shared scoring module.
import {
  buildHoleSequence,
  buildSettlementPayments,
  calculateCombinedPositions,
  calculatePokerHands,
  calculatePokerSettlement,
  calculatePokerTotals,
  calculateSkinsTotals,
  calculateWolfPoints,
  getBestDisplayPokerHand,
  getPokerOutcome,
  getPokerRevealMode,
  getPokerRevealTotalSteps,
  getPokerSettings,
  getScheduledWolf,
  getSkinsSettings,
  getSkinsTeams,
  summariseMatchplay
} from '../../../shared/scoring.js'

export function buildRoundView(round, results) {
  const has = type => round.games.some(game => game.game_type === type)
  const hasWolf = has('wolf')
  const hasSkins = has('skins')
  const hasPoker = has('poker')
  const hasMatchplay = has('matchplay')
  const isComplete = round.status === 'completed'

  const wolfResults = results?.wolf || []
  const skinsResults = results?.skins || []
  const pokerResults = results?.poker || []
  const matchplayResults = results?.matchplay || []

  const pokerRevealMode = hasPoker ? getPokerRevealMode(round) : 'live'
  const pokerRevealTotalSteps = hasPoker ? getPokerRevealTotalSteps(round.players.length) : 0
  const pokerRevealStep = Math.min(Number(round.poker_reveal_step) || 0, pokerRevealTotalSteps)
  const pokerRevealComplete = pokerRevealMode !== 'end' || pokerRevealStep >= pokerRevealTotalSteps
  const pokerSpotlightIndex = hasPoker
    ? Math.min(Math.floor(pokerRevealStep / 2), Math.max(round.players.length - 1, 0))
    : 0
  const pokerResultsForSettlement = pokerRevealComplete ? pokerResults : []

  const holeSequence = buildHoleSequence(round.starting_hole)
  let holeIndex = holeSequence.findIndex(hole => Number(hole) === Number(round.current_hole))
  if (holeIndex < 0) holeIndex = 0

  const combinedPositions = calculateCombinedPositions(round, wolfResults, skinsResults, pokerResultsForSettlement)

  return {
    hasWolf,
    hasSkins,
    hasPoker,
    hasMatchplay,
    isComplete,
    holeIndex,
    holesScored: Math.max(wolfResults.length, skinsResults.length, matchplayResults.length),
    wolfResults,
    skinsResults,
    wolfTotals: hasWolf ? calculateWolfPoints(round, wolfResults) : {},
    currentWolf: hasWolf && !isComplete ? getScheduledWolf(round, holeIndex, wolfResults) : null,
    nextWolf: hasWolf && !isComplete && holeIndex + 1 < 18 ? getScheduledWolf(round, holeIndex + 1, wolfResults) : null,
    skinsSettings: hasSkins ? getSkinsSettings(round) : {},
    skinsTeams: hasSkins ? getSkinsTeams(round) : [],
    skinsTotals: hasSkins ? calculateSkinsTotals(round, skinsResults) : {},
    matchplay: hasMatchplay ? summariseMatchplay(round, matchplayResults) : null,
    pokerSettings: hasPoker ? getPokerSettings(round) : {},
    pokerRevealMode,
    pokerRevealStep,
    pokerRevealTotalSteps,
    pokerRevealComplete,
    pokerSpotlightIndex,
    pokerSpotlightFlipped: pokerRevealStep % 2 === 1,
    pokerTotals: hasPoker ? calculatePokerTotals(round, pokerResults) : {},
    pokerHands: hasPoker ? calculatePokerHands(round, pokerResults) : {},
    pokerOutcome: hasPoker ? getPokerOutcome(round, pokerResultsForSettlement) : null,
    pokerSettlement: hasPoker && isComplete ? calculatePokerSettlement(round, pokerResultsForSettlement) : null,
    isPokerHandRevealed: index => pokerRevealMode !== 'end' || pokerRevealStep >= index * 2 + 1,
    bestHandFor: cards => getBestDisplayPokerHand(cards),
    combinedPositions,
    settlementPayments: isComplete ? buildSettlementPayments(round, combinedPositions) : []
  }
}
