// THE POT — game scoring logic shared by the web app (src/) and the native
// app (mobile/). Pure functions only: no React, no Supabase, no storage.
// Keep it that way so both apps score every game identically.

import { createPokerDeck } from './pokerDeck.js'

function makeEventCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let code = ''

  for (let i = 0; i < 5; i++) {
    code += chars[Math.floor(Math.random() * chars.length)]
  }

  return code
}

function makeRoundCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let code = ''

  for (let i = 0; i < 4; i++) {
    code += chars[Math.floor(Math.random() * chars.length)]
  }

  return code
}

function getSkinsSettings(round) {
  return (
    round.games.find(
      game => game.game_type === 'skins'
    )?.settings || {}
  )
}

function buildTeamsFromOrders(round, teamOneOrders, teamTwoOrders) {
  const makeTeam = (id, orders) => {
    const players = (orders || [])
      .map(order => round.players.find(player => Number(player.player_order) === Number(order)))
      .filter(Boolean)

    return { id, players, label: players.map(player => player.name).join(' + ') }
  }

  return [
    makeTeam('team1', teamOneOrders || [1, 2]),
    makeTeam('team2', teamTwoOrders || [3, 4])
  ]
}

function getSkinsTeams(round) {
  const settings = getSkinsSettings(round)
  if (settings.mode !== 'team') return []

  return buildTeamsFromOrders(round, settings.teamOneOrders, settings.teamTwoOrders)
}

function getMatchplaySettings(round) {
  return (
    round.games.find(game => game.game_type === 'matchplay')?.settings || {}
  )
}

function getMatchplayTeams(round) {
  if (!round.games.some(game => game.game_type === 'matchplay')) return []

  const settings = getMatchplaySettings(round)
  return buildTeamsFromOrders(round, settings.teamOneOrders, settings.teamTwoOrders)
}

// Best-ball team matchplay for one hole from the nett scores.
function deriveMatchplayHole(teams, scoreByPlayerId) {
  if (!teams || teams.length !== 2) return null

  const teamBest = team => {
    const scores = team.players
      .map(player => parseHoleScore(scoreByPlayerId[player.id]))
      .filter(value => value != null)
    return scores.length ? Math.min(...scores) : null
  }

  const teamOneScore = teamBest(teams[0])
  const teamTwoScore = teamBest(teams[1])
  if (teamOneScore == null || teamTwoScore == null) return null

  const holeWinner =
    teamOneScore < teamTwoScore
      ? 'team1'
      : teamTwoScore < teamOneScore
        ? 'team2'
        : 'halved'

  return { holeWinner, teamOneScore, teamTwoScore }
}

// Signed lead: positive = team1 ahead, negative = team2 ahead.
function signedMatchplayLead(row) {
  if (!row || !row.lead_team) return 0
  return row.lead_team === 'team1' ? row.lead_amount : -row.lead_amount
}

// Roll a hole outcome into the running match state.
function nextMatchplayState(priorRow, holeWinner, matchplayRowCount) {
  const prev = signedMatchplayLead(priorRow)
  const delta = holeWinner === 'team1' ? 1 : holeWinner === 'team2' ? -1 : 0
  const signed = prev + delta

  const leadAmount = Math.abs(signed)
  const leadTeam = signed > 0 ? 'team1' : signed < 0 ? 'team2' : null

  const holesPlayed = matchplayRowCount + 1
  const holesRemaining = 18 - holesPlayed
  const decided = holesRemaining >= 0 && leadAmount > holesRemaining

  return { leadTeam, leadAmount, decided, holesPlayed, holesRemaining }
}

// Result rows in the order the holes were played. A round that tees off on hole
// 10 plays 10-18 then 1-9, so sorting by hole number would put them out of order.
function inPlayOrder(round, rows) {
  const start = Number(round?.starting_hole) || 1
  const position = row => (Number(row.hole) - start + 18) % 18
  return [...(rows || [])].sort((a, b) => position(a) - position(b))
}

// Turn the persisted rows into a headline + detail line for display.
// `teamLabel` (the team currently winning lunch, or '' when all square /
// not started) and `statusText` (the score itself) are rendered in different
// styles — team name in white, score in the gold heading font.
function summariseMatchplay(round, results) {
  const teams = getMatchplayTeams(round)
  if (teams.length !== 2) return null

  const label = teamId =>
    teamId === 'team1' ? teams[0].label : teams[1].label

  const sorted = inPlayOrder(round, results)
  const latest = sorted.at(-1) || null
  const holesPlayed = sorted.length
  const roundComplete = round.status === 'completed' || round.holeIndex >= 18

  if (!latest) {
    return { teamLabel: '', statusText: 'All square' }
  }

  if (latest.decided) {
    const closingHolesLeft = 18 - holesPlayed
    const margin =
      closingHolesLeft > 0
        ? `${latest.lead_amount}&${closingHolesLeft}`
        : `${latest.lead_amount} up`
    return {
      teamLabel: label(latest.lead_team),
      statusText: `Win lunch · ${margin}`,
      winnerTeam: latest.lead_team
    }
  }

  if (roundComplete) {
    if (!latest.lead_team || latest.lead_amount === 0) {
      return { teamLabel: '', statusText: 'Match halved — split lunch' }
    }
    return {
      teamLabel: label(latest.lead_team),
      statusText: `Win lunch · ${latest.lead_amount} up`,
      winnerTeam: latest.lead_team
    }
  }

  if (!latest.lead_team || latest.lead_amount === 0) {
    return { teamLabel: '', statusText: 'All square' }
  }

  return {
    teamLabel: label(latest.lead_team),
    statusText: `${latest.lead_amount} up`
  }
}

function getCurrentSkinsValue(round, results) {
  const settings = getSkinsSettings(round)

  if (!settings.carryovers) {
    return 1
  }

  let value = 1

  for (let i = results.length - 1; i >= 0; i--) {
    if (Number(results[i].skins_won) === 0) {
      value += 1
    } else {
      break
    }
  }

  return value
}

function calculateSkinsTotals(round, results) {
  const totals = {}
  const settings = getSkinsSettings(round)

  round.players.forEach(player => { totals[player.id] = 0 })

  if (settings.mode === 'team') {
    const teams = getSkinsTeams(round)
    results.forEach(result => {
      if (!result.winner_team || Number(result.skins_won) <= 0) return
      const winningTeam = teams.find(team => team.id === result.winner_team)
      winningTeam?.players.forEach(player => {
        totals[player.id] += Number(result.skins_won)
      })
    })
    return totals
  }

  results.forEach(result => {
    if (result.winner_player_id && Number(result.skins_won) > 0) {
      totals[result.winner_player_id] += Number(result.skins_won)
    }
  })
  return totals
}

function makeEmptyPokerSelection() {
  return {
    onePutt: false,
    nettBirdie: false,
    chipIn: false,
    nettEagle: false,
    nettAlbatross: false,
    threePutt: false,
    fourPutt: false,
    wipe: false
  }
}

function makePokerSelections(players) {
  const selections = {}

  players.forEach(player => {
    selections[player.id] = makeEmptyPokerSelection()
  })

  return selections
}

function calculatePokerSelection(selection = {}) {
  let cards = 0
  let fines = 0
  const achievements = []

  if (selection.onePutt) {
    cards += 1
    achievements.push('one_putt')
  }

  if (selection.nettBirdie) {
    cards += 1
    achievements.push('nett_birdie')
  }

  if (selection.chipIn) {
    cards += 2
    achievements.push('chip_in')
  }

  if (selection.nettEagle) {
    cards += 2
    achievements.push('nett_eagle')
  }

  if (selection.nettAlbatross) {
    cards += 3
    achievements.push('nett_albatross')
  }

  if (selection.threePutt) {
    fines += 1
    achievements.push('three_putt')
  }

  if (selection.fourPutt) {
    fines += 2
    achievements.push('four_putt')
  }

  if (selection.wipe) {
    fines += 1
    achievements.push('wipe')
  }

  return { cards, fines, achievements }
}

function pokerSelectionFromEvents(events = []) {
  const selection = makeEmptyPokerSelection()

  const eventMap = {
    one_putt: 'onePutt',
    nett_birdie: 'nettBirdie',
    chip_in: 'chipIn',
    nett_eagle: 'nettEagle',
    nett_albatross: 'nettAlbatross',
    three_putt: 'threePutt',
    four_putt: 'fourPutt',
    wipe: 'wipe'
  }

  events.forEach(eventName => {
    const field = eventMap[eventName]
    if (field) selection[field] = true
  })

  return selection
}

function getPokerEventsFromResult(result) {
  if (
    result?.achievements &&
    !Array.isArray(result.achievements) &&
    Array.isArray(result.achievements.events)
  ) {
    return result.achievements.events
  }

  if (Array.isArray(result?.achievements)) {
    return result.achievements
  }

  return []
}

function calculatePokerTotals(round, results) {
  const totals = {}

  round.players.forEach(player => {
    totals[player.id] = {
      cards: 0,
      fines: 0
    }
  })

  results.forEach(result => {
    if (!totals[result.player_id]) return

    totals[result.player_id].cards += Number(result.cards_earned || 0)
    totals[result.player_id].fines += Number(result.fines || 0)
  })

  return totals
}


function getPokerSettings(round) {
  return (
    round.games.find(
      game => game.game_type === 'poker'
    )?.settings || {}
  )
}

function getPokerCardsFromResult(result) {
  if (
    result?.achievements &&
    !Array.isArray(result.achievements) &&
    Array.isArray(result.achievements.cards)
  ) {
    return result.achievements.cards
  }

  return []
}

function calculatePokerHands(round, results) {
  const hands = {}

  round.players.forEach(player => {
    hands[player.id] = []
  })

  results.forEach(result => {
    if (!hands[result.player_id]) return

    hands[result.player_id].push(
      ...getPokerCardsFromResult(result)
    )
  })

  return hands
}

function cardRankValue(card) {
  const rank = card.slice(0, -1)

  const values = {
    '2': 2,
    '3': 3,
    '4': 4,
    '5': 5,
    '6': 6,
    '7': 7,
    '8': 8,
    '9': 9,
    T: 10,
    J: 11,
    Q: 12,
    K: 13,
    A: 14
  }

  return values[rank]
}

function compareNumberArrays(a, b) {
  const length = Math.max(a.length, b.length)

  for (let i = 0; i < length; i++) {
    const left = a[i] || 0
    const right = b[i] || 0

    if (left > right) return 1
    if (left < right) return -1
  }

  return 0
}

function evaluateFiveCardHand(cards) {
  const ranks = cards
    .map(cardRankValue)
    .sort((a, b) => b - a)

  const suits = cards.map(card =>
    card.slice(-1)
  )

  const rankCounts = {}

  ranks.forEach(rank => {
    rankCounts[rank] =
      (rankCounts[rank] || 0) + 1
  })

  const groups = Object.entries(rankCounts)
    .map(([rank, count]) => ({
      rank: Number(rank),
      count
    }))
    .sort((a, b) => {
      if (b.count !== a.count) {
        return b.count - a.count
      }

      return b.rank - a.rank
    })

  const uniqueRanks = [
    ...new Set(ranks)
  ].sort((a, b) => b - a)

  let straightHigh = null

  if (
    uniqueRanks.length === 5 &&
    uniqueRanks[0] - uniqueRanks[4] === 4
  ) {
    straightHigh = uniqueRanks[0]
  }

  if (
    uniqueRanks.join(',') === '14,5,4,3,2'
  ) {
    straightHigh = 5
  }

  const flush = suits.every(
    suit => suit === suits[0]
  )

  if (flush && straightHigh) {
    return {
      category: 8,
      name:
        straightHigh === 14
          ? 'Royal Flush'
          : 'Straight Flush',
      tiebreak: [straightHigh]
    }
  }

  // Five cards of one rank can only happen once a second deck has been
  // shuffled in (see pokerDeck.js). Standard hands only, so it counts
  // as Four of a Kind with the fifth card as the kicker.
  if (groups[0].count >= 4) {
    return {
      category: 7,
      name: 'Four of a Kind',
      tiebreak: [
        groups[0].rank,
        groups[1]?.rank ?? groups[0].rank
      ]
    }
  }

  if (
    groups[0].count === 3 &&
    groups[1].count === 2
  ) {
    return {
      category: 6,
      name: 'Full House',
      tiebreak: [
        groups[0].rank,
        groups[1].rank
      ]
    }
  }

  if (flush) {
    return {
      category: 5,
      name: 'Flush',
      tiebreak: ranks
    }
  }

  if (straightHigh) {
    return {
      category: 4,
      name: 'Straight',
      tiebreak: [straightHigh]
    }
  }

  if (groups[0].count === 3) {
    const kickers = groups
      .slice(1)
      .map(group => group.rank)
      .sort((a, b) => b - a)

    return {
      category: 3,
      name: 'Three of a Kind',
      tiebreak: [
        groups[0].rank,
        ...kickers
      ]
    }
  }

  if (
    groups[0].count === 2 &&
    groups[1].count === 2
  ) {
    const pairRanks = [
      groups[0].rank,
      groups[1].rank
    ].sort((a, b) => b - a)

    return {
      category: 2,
      name: 'Two Pair',
      tiebreak: [
        ...pairRanks,
        groups[2].rank
      ]
    }
  }

  if (groups[0].count === 2) {
    const kickers = groups
      .slice(1)
      .map(group => group.rank)
      .sort((a, b) => b - a)

    return {
      category: 1,
      name: 'One Pair',
      tiebreak: [
        groups[0].rank,
        ...kickers
      ]
    }
  }

  return {
    category: 0,
    name: 'High Card',
    tiebreak: ranks
  }
}

function getFiveCardCombinations(cards) {
  const combinations = []

  for (let a = 0; a < cards.length - 4; a++) {
    for (let b = a + 1; b < cards.length - 3; b++) {
      for (let c = b + 1; c < cards.length - 2; c++) {
        for (let d = c + 1; d < cards.length - 1; d++) {
          for (let e = d + 1; e < cards.length; e++) {
            combinations.push([
              cards[a],
              cards[b],
              cards[c],
              cards[d],
              cards[e]
            ])
          }
        }
      }
    }
  }

  return combinations
}

function comparePokerHands(a, b) {
  if (a.category > b.category) return 1
  if (a.category < b.category) return -1

  return compareNumberArrays(
    a.tiebreak,
    b.tiebreak
  )
}

function getBestPokerHand(cards) {
  if (cards.length < 5) {
    return null
  }

  const combinations =
    getFiveCardCombinations(cards)

  let best = null

  combinations.forEach(fiveCards => {
    const evaluated =
      evaluateFiveCardHand(fiveCards)

    const hand = {
      ...evaluated,
      cards: fiveCards
    }

    if (
      !best ||
      comparePokerHands(hand, best) > 0
    ) {
      best = hand
    }
  })

  return best
}


function getBestDisplayPokerHand(cards) {
  if (!cards.length) {
    return null
  }

  if (cards.length >= 5) {
    return getBestPokerHand(cards)
  }

  const ranks = cards
    .map(cardRankValue)
    .sort((a, b) => b - a)

  const rankCounts = {}

  ranks.forEach(rank => {
    rankCounts[rank] =
      (rankCounts[rank] || 0) + 1
  })

  const groups = Object.entries(rankCounts)
    .map(([rank, count]) => ({
      rank: Number(rank),
      count
    }))
    .sort((a, b) => {
      if (b.count !== a.count) {
        return b.count - a.count
      }

      return b.rank - a.rank
    })

  if (groups[0].count === 4) {
    return {
      category: 7,
      name: 'Four of a Kind',
      tiebreak: [groups[0].rank],
      cards
    }
  }

  if (groups[0].count === 3) {
    return {
      category: 3,
      name: 'Three of a Kind',
      tiebreak: [
        groups[0].rank,
        ...groups
          .slice(1)
          .map(group => group.rank)
          .sort((a, b) => b - a)
      ],
      cards
    }
  }

  if (
    groups[0].count === 2 &&
    groups[1]?.count === 2
  ) {
    const pairRanks = [
      groups[0].rank,
      groups[1].rank
    ].sort((a, b) => b - a)

    return {
      category: 2,
      name: 'Two Pair',
      tiebreak: pairRanks,
      cards
    }
  }

  if (groups[0].count === 2) {
    return {
      category: 1,
      name: 'One Pair',
      tiebreak: [
        groups[0].rank,
        ...groups
          .slice(1)
          .map(group => group.rank)
          .sort((a, b) => b - a)
      ],
      cards
    }
  }

  return {
    category: 0,
    name: 'High Card',
    tiebreak: ranks,
    cards
  }
}

function getPokerOutcome(round, results) {
  const playerCards =
    calculatePokerHands(round, results)

  const evaluatedPlayers =
    round.players.map(player => ({
      player,
      cards: playerCards[player.id] || [],
      hand: getBestDisplayPokerHand(
        playerCards[player.id] || []
      )
    }))

  const eligible = evaluatedPlayers.filter(
    item => item.hand
  )

  if (!eligible.length) {
    return {
      status: 'no-winner',
      players: evaluatedPlayers
    }
  }

  let best = eligible[0]

  eligible.slice(1).forEach(item => {
    if (
      comparePokerHands(
        item.hand,
        best.hand
      ) > 0
    ) {
      best = item
    }
  })

  const winners = eligible.filter(
    item =>
      comparePokerHands(
        item.hand,
        best.hand
      ) === 0
  )

  if (winners.length > 1) {
    return {
      status: 'tie',
      winners,
      players: evaluatedPlayers
    }
  }

  return {
    status: 'winner',
    winner: best,
    players: evaluatedPlayers
  }
}

// 'live' (default): cards and hands show as they're dealt, hole by hole.
// 'end': hands stay face-down (card/fine counts still visible) until the
// round is finished, then the host reveals players one at a time, in the
// order they were entered, for a live, synchronised showdown.
function getPokerRevealMode(round) {
  return getPokerSettings(round).revealMode === 'end' ? 'end' : 'live'
}

// The showdown spotlights one player at a time, two taps each: one flips
// their cards face up, the next moves the spotlight on to the next player
// on deck (face down). The very first player starts on deck for free, but
// the last player's flip still gets its own step (announcing the winner is
// a separate, final tap) so their hand is shown on screen just like
// everyone else's — so N players take 2N taps in total.
function getPokerRevealTotalSteps(playerCount) {
  return Math.max(playerCount * 2, 0)
}

function calculatePokerSettlement(round, results) {
  const settings = getPokerSettings(round)
  const totals = calculatePokerTotals(
    round,
    results
  )
  const outcome = getPokerOutcome(
    round,
    results
  )

  if (outcome.status !== 'winner') {
    return {
      outcome,
      payments: [],
      winnerReceives: 0
    }
  }

  const buyIn = Number(
    settings.buyIn || 0
  )

  const fineValue = Number(
    settings.fineValue || 0
  )

  const winnerId =
    outcome.winner.player.id

  const payments = round.players
    .filter(player => player.id !== winnerId)
    .map(player => {
      const fines =
        totals[player.id]?.fines || 0

      const fineAmount =
        fines * fineValue

      return {
        player,
        buyIn,
        fines,
        fineAmount,
        total: buyIn + fineAmount
      }
    })

  return {
    outcome,
    payments,
    winnerReceives:
      payments.reduce(
        (sum, payment) =>
          sum + payment.total,
        0
      )
  }
}

function formatPokerCard(card) {
  const rank = card.slice(0, -1)
  const suit = card.slice(-1)

  const suits = {
    S: '♠',
    H: '♥',
    D: '♦',
    C: '♣'
  }

  return `${rank}${suits[suit] || suit}`
}

// ---------------------------------------------------------------------------
// Single-group scoring: derive the side-game outcomes from the gross scores
// the scorer enters for each player on a hole, so they don't have to key the
// results in by hand. A blank / non-positive score is treated as "not entered".
// ---------------------------------------------------------------------------

function parseHoleScore(value) {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? number : null
}

// Wolf win / tie / loss plus the winning score type (normal / birdie / eagle),
// comparing the wolf side's best ball against the opponents' best ball.
function deriveWolfOutcome({ players, wolfPlayerId, partnerPlayerId, scoreByPlayerId, par }) {
  if (!wolfPlayerId) return null

  const wolfSideIds = [wolfPlayerId, ...(partnerPlayerId ? [partnerPlayerId] : [])]
  const opponentIds = players
    .map(player => player.id)
    .filter(id => !wolfSideIds.includes(id))

  const wolfScores = wolfSideIds.map(id => parseHoleScore(scoreByPlayerId[id])).filter(v => v != null)
  const opponentScores = opponentIds.map(id => parseHoleScore(scoreByPlayerId[id])).filter(v => v != null)

  if (!wolfScores.length || !opponentScores.length) return null

  const wolfBest = Math.min(...wolfScores)
  const opponentBest = Math.min(...opponentScores)

  let result = 'tie'
  let winningBest = null
  if (wolfBest < opponentBest) {
    result = 'win'
    winningBest = wolfBest
  } else if (wolfBest > opponentBest) {
    result = 'loss'
    winningBest = opponentBest
  }

  let scoreType = 'normal'
  if (winningBest != null && par) {
    if (winningBest <= par - 2) scoreType = 'eagle'
    else if (winningBest === par - 1) scoreType = 'birdie'
  }

  return { result, scoreType, wolfBest, opponentBest }
}

// Skins winner: the lowest unique gross score (or the lower team best ball).
// Returns '' when the hole is tied / not enough scores are in.
function deriveSkinsWinnerId({ players, mode, teams, scoreByPlayerId }) {
  if (mode === 'team' && teams?.length === 2) {
    const teamBest = team => {
      const scores = team.players
        .map(player => parseHoleScore(scoreByPlayerId[player.id]))
        .filter(v => v != null)
      return scores.length ? Math.min(...scores) : null
    }

    const first = teamBest(teams[0])
    const second = teamBest(teams[1])
    if (first == null || second == null || first === second) return ''
    return first < second ? teams[0].id : teams[1].id
  }

  const scored = players
    .map(player => ({ id: player.id, score: parseHoleScore(scoreByPlayerId[player.id]) }))
    .filter(item => item.score != null)

  if (!scored.length) return ''

  const lowScore = Math.min(...scored.map(item => item.score))
  const winners = scored.filter(item => item.score === lowScore)
  return winners.length === 1 ? winners[0].id : ''
}

// Poker flags implied by a single nett score vs par: birdie / eagle /
// albatross pickups, and a wipe for a nett double bogey or worse.
function nettPokerFlagsFromScore(value, par) {
  const score = parseHoleScore(value)
  if (score == null || !par) {
    return { nettBirdie: false, nettEagle: false, nettAlbatross: false, wipe: false }
  }
  return {
    nettBirdie: score === par - 1,
    nettEagle: score === par - 2,
    nettAlbatross: score <= par - 3,
    wipe: score >= par + 2
  }
}

function buildHoleSequence(startingHole) {
  const holes = []

  for (let i = 0; i < 18; i++) {
    holes.push(((startingHole - 1 + i) % 18) + 1)
  }

  return holes
}

// A random Wolf order for a new round, as player_order numbers (e.g. [3, 1, 4, 2]).
// Stored in the Wolf game's settings so player_order (and the team pairings that
// use it) stays as the names were entered.
function makeRandomWolfOrder(playerCount, random = Math.random) {
  const order = Array.from({ length: playerCount }, (_, index) => index + 1)
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[order[i], order[j]] = [order[j], order[i]]
  }
  return order
}

// Players in Wolf order: the round's saved random order when it has one, otherwise
// (rounds made before random order) the order the names were entered.
function getWolfOrderPlayers(round) {
  const players = [...(round?.players || [])].sort(
    (a, b) => Number(a.player_order) - Number(b.player_order)
  )
  const wolfOrder = (round?.games || []).find(game => game.game_type === 'wolf')?.settings?.wolfOrder
  if (!Array.isArray(wolfOrder) || wolfOrder.length !== players.length) return players

  const ordered = wolfOrder
    .map(order => players.find(player => Number(player.player_order) === Number(order)))
    .filter(Boolean)
  return new Set(ordered).size === players.length ? ordered : players
}

function getScheduledWolf(round, holeIndex, results = []) {
  const players = getWolfOrderPlayers(round)

  if (!players.length) return null

  const playerCount = players.length
  const equalRotationHoles =
    Math.floor(18 / playerCount) * playerCount

  // During the equal portion of the round, Wolf follows the
  // normal player-order rotation. The scorer can still override
  // the Wolf manually for an individual hole.
  if (holeIndex < equalRotationHoles) {
    return players[holeIndex % playerCount]
  }

  // Any holes left after every player has received the same
  // number of scheduled Wolf turns become comeback holes.
  // The player currently lowest in the Wolf standings gets Wolf.
  const totals = calculateWolfPoints(round, results)
  const lowestScore = Math.min(
    ...players.map(player => totals[player.id] || 0)
  )

  const tiedLowest = players.filter(
    player => (totals[player.id] || 0) === lowestScore
  )

  if (tiedLowest.length === 1) {
    return tiedLowest[0]
  }

  // Tie-break: among players tied for last, give Wolf to the one
  // who has gone longest since their most recent actual Wolf turn.
  // A player who has never been Wolf is treated as having waited
  // the longest. Player order is the final deterministic tie-break.
  const lastWolfTurn = {}

  players.forEach(player => {
    lastWolfTurn[player.id] = -1
  })

  results.forEach((result, index) => {
    if (result.wolf_player_id) {
      lastWolfTurn[result.wolf_player_id] = index
    }
  })

  return [...tiedLowest].sort((a, b) => {
    const lastTurnDifference =
      lastWolfTurn[a.id] - lastWolfTurn[b.id]

    if (lastTurnDifference !== 0) {
      return lastTurnDifference
    }

    return players.indexOf(a) - players.indexOf(b)
  })[0]
}

function calculateWolfPoints(round, results) {
  const totals = {}

  round.players.forEach(player => {
    totals[player.id] = 0
  })

  results.forEach(result => {
    if (result.result === 'tie') return

    const wolfId = result.wolf_player_id
    const partnerId = result.partner_player_id

    const opponents = round.players.filter(
      player =>
        player.id !== wolfId &&
        player.id !== partnerId
    )

    const value =
      Number(result.stake) *
      Number(result.multiplier)

    const wolfWon = result.result === 'win'
    const loneWolf = !partnerId
    const playerCount = round.players.length

    /*
      4 PLAYER WOLF
    */

    if (playerCount === 4) {
      if (loneWolf) {
        if (wolfWon) {
          totals[wolfId] += 3 * value

          opponents.forEach(player => {
            totals[player.id] -= value
          })
        } else {
          totals[wolfId] -= 3 * value

          opponents.forEach(player => {
            totals[player.id] += value
          })
        }

        return
      }

      if (wolfWon) {
        totals[wolfId] += value
        totals[partnerId] += value

        opponents.forEach(player => {
          totals[player.id] -= value
        })
      } else {
        totals[wolfId] -= value
        totals[partnerId] -= value

        opponents.forEach(player => {
          totals[player.id] += value
        })
      }

      return
    }

    /*
      3 PLAYER WOLF

      Normal 2 v 1:
      Pair = +/-1 each
      Solo = -/+2

      Lone Wolf:
      Wolf = +/-4
      Opponents = -/+2 each
    */

    if (playerCount === 3) {
      if (loneWolf) {
        if (wolfWon) {
          totals[wolfId] += 4 * value

          opponents.forEach(player => {
            totals[player.id] -= 2 * value
          })
        } else {
          totals[wolfId] -= 4 * value

          opponents.forEach(player => {
            totals[player.id] += 2 * value
          })
        }

        return
      }

      const soloPlayer = opponents[0]

      if (wolfWon) {
        totals[wolfId] += value
        totals[partnerId] += value
        totals[soloPlayer.id] -= 2 * value
      } else {
        totals[wolfId] -= value
        totals[partnerId] -= value
        totals[soloPlayer.id] += 2 * value
      }

      return
    }

    /*
      2-player Wolf rules haven't been defined yet,
      so deliberately do not invent scoring here.
    */
  })

  return totals
}


function calculateWolfDollarPositions(round, results) {
  const points = calculateWolfPoints(round, results)
  const settings =
    round.games.find(game => game.game_type === 'wolf')?.settings || {}
  const dollarsPerPoint = Number(settings.dollarsPerPoint || 0)
  const positions = {}

  round.players.forEach(player => {
    positions[player.id] =
      Number(points[player.id] || 0) * dollarsPerPoint
  })

  return positions
}

function calculateSkinsDollarPositions(round, results) {
  const settings = getSkinsSettings(round)
  const dollarsPerSkin = Number(settings.dollarsPerSkin || 0)
  const positions = {}
  round.players.forEach(player => { positions[player.id] = 0 })

  if (settings.mode === 'team') {
    const teams = getSkinsTeams(round)
    results.forEach(result => {
      if (!result.winner_team || Number(result.skins_won || 0) <= 0) return
      const winningTeam = teams.find(team => team.id === result.winner_team)
      const losingTeam = teams.find(team => team.id !== result.winner_team)
      if (!winningTeam || !losingTeam) return
      const amount = Number(result.skins_won) * dollarsPerSkin
      winningTeam.players.forEach(player => { positions[player.id] += amount })
      losingTeam.players.forEach(player => { positions[player.id] -= amount })
    })
    return positions
  }

  results.forEach(result => {
    if (!result.winner_player_id || Number(result.skins_won || 0) <= 0) return
    const amountPerOpponent = Number(result.skins_won) * dollarsPerSkin
    round.players.forEach(player => {
      if (player.id === result.winner_player_id) return
      positions[player.id] -= amountPerOpponent
      positions[result.winner_player_id] += amountPerOpponent
    })
  })
  return positions
}

function calculatePokerDollarPositions(round, results) {
  const positions = {}

  round.players.forEach(player => {
    positions[player.id] = 0
  })

  const settlement =
    calculatePokerSettlement(round, results)

  if (settlement.outcome.status !== 'winner') {
    return positions
  }

  const winnerId =
    settlement.outcome.winner.player.id

  settlement.payments.forEach(payment => {
    positions[payment.player.id] -= payment.total
    positions[winnerId] += payment.total
  })

  return positions
}

function calculateCombinedPositions(
  round,
  wolfResults,
  skinsResults,
  pokerResults
) {
  const hasWolf = round.games.some(
    game => game.game_type === 'wolf'
  )

  const hasSkins = round.games.some(
    game => game.game_type === 'skins'
  )

  const hasPoker = round.games.some(
    game => game.game_type === 'poker'
  )

  const wolf = hasWolf
    ? calculateWolfDollarPositions(round, wolfResults)
    : {}

  const skins = hasSkins
    ? calculateSkinsDollarPositions(round, skinsResults)
    : {}

  const poker = hasPoker
    ? calculatePokerDollarPositions(round, pokerResults)
    : {}

  const combined = {}

  round.players.forEach(player => {
    const wolfAmount = Number(wolf[player.id] || 0)
    const skinsAmount = Number(skins[player.id] || 0)
    const pokerAmount = Number(poker[player.id] || 0)

    combined[player.id] = {
      wolf: wolfAmount,
      skins: skinsAmount,
      poker: pokerAmount,
      total: wolfAmount + skinsAmount + pokerAmount
    }
  })

  return combined
}

function buildSettlementPayments(round, combinedPositions) {
  const creditors = []
  const debtors = []

  round.players.forEach(player => {
    const amount =
      Math.round(
        Number(combinedPositions[player.id]?.total || 0) * 100
      ) / 100

    if (amount > 0.009) {
      creditors.push({
        player,
        amount
      })
    }

    if (amount < -0.009) {
      debtors.push({
        player,
        amount: Math.abs(amount)
      })
    }
  })

  const payments = []
  let creditorIndex = 0
  let debtorIndex = 0

  while (
    creditorIndex < creditors.length &&
    debtorIndex < debtors.length
  ) {
    const creditor = creditors[creditorIndex]
    const debtor = debtors[debtorIndex]

    const amount =
      Math.min(creditor.amount, debtor.amount)

    if (amount > 0.009) {
      payments.push({
        from: debtor.player,
        to: creditor.player,
        amount:
          Math.round(amount * 100) / 100
      })
    }

    creditor.amount =
      Math.round(
        (creditor.amount - amount) * 100
      ) / 100

    debtor.amount =
      Math.round(
        (debtor.amount - amount) * 100
      ) / 100

    if (creditor.amount <= 0.009) {
      creditorIndex += 1
    }

    if (debtor.amount <= 0.009) {
      debtorIndex += 1
    }
  }

  return payments
}

function formatMoney(value) {
  const amount = Number(value || 0)
  const sign = amount > 0 ? '+' : amount < 0 ? '-' : ''

  return `${sign}$${Math.abs(amount).toFixed(2)}`
}

export {
  makeEventCode,
  makeRoundCode,
  getSkinsSettings,
  buildTeamsFromOrders,
  getSkinsTeams,
  getMatchplaySettings,
  getMatchplayTeams,
  deriveMatchplayHole,
  signedMatchplayLead,
  nextMatchplayState,
  inPlayOrder,
  summariseMatchplay,
  getCurrentSkinsValue,
  calculateSkinsTotals,
  makeEmptyPokerSelection,
  makePokerSelections,
  calculatePokerSelection,
  pokerSelectionFromEvents,
  getPokerEventsFromResult,
  calculatePokerTotals,
  getPokerSettings,
  createPokerDeck,
  getPokerCardsFromResult,
  calculatePokerHands,
  cardRankValue,
  compareNumberArrays,
  evaluateFiveCardHand,
  getFiveCardCombinations,
  comparePokerHands,
  getBestPokerHand,
  getBestDisplayPokerHand,
  getPokerOutcome,
  getPokerRevealMode,
  getPokerRevealTotalSteps,
  calculatePokerSettlement,
  formatPokerCard,
  parseHoleScore,
  deriveWolfOutcome,
  deriveSkinsWinnerId,
  nettPokerFlagsFromScore,
  buildHoleSequence,
  makeRandomWolfOrder,
  getWolfOrderPlayers,
  getScheduledWolf,
  calculateWolfPoints,
  calculateWolfDollarPositions,
  calculateSkinsDollarPositions,
  calculatePokerDollarPositions,
  calculateCombinedPositions,
  buildSettlementPayments,
  formatMoney
}
