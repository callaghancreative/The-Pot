import { useCallback, useEffect, useRef, useState } from 'react'
import './App.css'
import './ui.css'
// Latin subset only — the app ships English copy. The bare `400.css`
// entrypoints pull cyrillic/greek/vietnamese/latin-ext too (~20 extra
// font files into the precache) for no benefit here.
import '@fontsource/inter/latin-400.css'
import '@fontsource/inter/latin-600.css'
import '@fontsource/bricolage-grotesque/latin-700.css'
import { supabase } from './lib/supabase'
import { createLogin } from './lib/login'
import { Login, Welcome } from './Login'
import { showsWrapped } from './lib/wrapped'
import { describeHoleSaveError } from './lib/saves'
import { noteNavigation, swipeHandlers, usePresence } from './lib/motion'
import { haptic } from './lib/haptics'
import { dealPokerCards } from './lib/pokerDeck'
import {
  Body,
  Button,
  Card,
  ErrorText,
  Eyebrow,
  Field,
  Heading,
  NavRow,
  Pill,
  Row,
  Screen,
  SectionTitle,
  Segmented,
  Sheet,
  Stepper,
  Toggle,
  money,
  useToast
} from './ui'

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
  // shuffled in (see lib/pokerDeck.js). Standard hands only, so it counts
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

// A single playing card that physically flips from face-down to face-up
// on a 3D transform, triggered purely by the "flipped" class — the host
// tapping and every viewer's screen receiving the same realtime update
// all play the same flip at (near enough) the same moment. delaySeconds
// staggers a hand's cards so they turn over one after another.
function PokerFlipCard({ card, flipped, delaySeconds = 0 }) {
  const suit = card ? card.slice(-1) : ''
  const isRed = suit === 'H' || suit === 'D'

  return (
    <div className="poker-card">
      <div
        className={flipped ? 'poker-card-inner flipped' : 'poker-card-inner'}
        style={{ transitionDelay: `${delaySeconds}s` }}
      >
        <div className="poker-card-face poker-card-back" aria-hidden="true" />
        <div
          className={
            isRed
              ? 'poker-card-face poker-card-front red'
              : 'poker-card-face poker-card-front'
          }
        >
          {formatPokerCard(card)}
        </div>
      </div>
    </div>
  )
}

// Splits a hand into the best five cards and the rest ("not used"). With a
// reshuffled shoe a card can appear twice, so remove one copy per used card.
function splitBestFive(cards, hand) {
  const best = hand?.cards?.length ? hand.cards : null
  if (!best) return { best: cards, unused: [] }
  const unused = [...cards]
  best.forEach(card => {
    const index = unused.indexOf(card)
    if (index >= 0) unused.splice(index, 1)
  })
  return { best, unused }
}

function PokerMiniCard({ card, faceDown, small }) {
  if (faceDown) {
    return <span className={`n-pcard n-pcard--back ${small ? 'n-pcard--small' : ''}`} aria-hidden="true">THE POT</span>
  }
  const suit = card.slice(-1)
  const isRed = suit === 'H' || suit === 'D'
  const rank = card.slice(0, -1)
  const symbol = { S: '♠', H: '♥', D: '♦', C: '♣' }[suit] || suit
  return (
    <span className={`n-pcard ${isRed ? 'is-red' : ''} ${small ? 'n-pcard--small' : ''}`}>
      <span className="n-pcard-rank">{rank}</span>
      <span className="n-pcard-suit">{symbol}</span>
    </span>
  )
}

// A revealed hand: best five face up, any other cards smaller underneath.
function PokerHandCards({ cards, hand }) {
  const { best, unused } = splitBestFive(cards, hand)
  return (
    <div className="n-pcards" aria-label={`Cards: ${cards.map(formatPokerCard).join(' ')}`}>
      <div className="n-pcards-row">
        {best.map((card, index) => (
          <PokerMiniCard key={`b${index}`} card={card} />
        ))}
      </div>
      {unused.length > 0 && (
        <div className="n-pcards-row">
          {unused.map((card, index) => (
            <PokerMiniCard key={`u${index}`} card={card} small />
          ))}
        </div>
      )}
    </div>
  )
}

function PokerFaceDown({ count }) {
  const shown = Math.min(count, 5)
  return (
    <div className="n-pcards-row" aria-label={`${count} cards face down`}>
      {Array.from({ length: shown }, (_, index) => (
        <PokerMiniCard key={index} faceDown />
      ))}
      {count > shown && <span className="n-pcards-more">+{count - shown}</span>}
    </div>
  )
}

// The showdown "stage": one player at a time, their best five cards flipping
// face up in sequence, the cards they don't use shown smaller underneath.
function PokerShowdownStage({ player, cards, hand, flipped, footer }) {
  const { best, unused } = splitBestFive(cards, hand)
  const lastCardDelay = best.length ? (best.length - 1) * 0.3 : 0

  return (
    <div className="n-card n-card--center n-showdown">
      <Eyebrow>{flipped ? 'REVEALED' : 'SHOWDOWN'}</Eyebrow>
      <Heading as="h2" size="md">{player.name}</Heading>

      <div className="poker-hand-row">
        {best.length ? (
          best.map((card, index) => (
            <PokerFlipCard key={index} card={card} flipped={flipped} delaySeconds={index * 0.3} />
          ))
        ) : (
          <div className="poker-card poker-card-empty">
            <span>No cards</span>
          </div>
        )}
      </div>

      <p
        className={flipped ? 'poker-showdown-hand visible' : 'poker-showdown-hand'}
        style={{ transitionDelay: `${lastCardDelay + 0.35}s` }}
      >
        {hand?.name ? hand.name : cards.length ? `${cards.length} cards — not enough for a hand` : 'No hand — no cards dealt'}
      </p>

      {flipped && unused.length > 0 && (
        <div className="n-showdown-unused">
          <span className="n-field-label">NOT USED</span>
          <div className="n-pcards-row">
            {unused.map((card, index) => (
              <PokerMiniCard key={index} card={card} small />
            ))}
          </div>
        </div>
      )}

      {footer}
    </div>
  )
}

// The 3-Putt Poker showdown as its own full-screen moment (matches the iPhone
// app's showdown screen). Players go in playing order: their best five are
// dealt face down, the host taps to turn them one at a time, then moves on.
// Viewers follow every step live. Closing returns to the results.
function PokerShowdownOverlay({ open, round, pokerRows, isHost, busy, error, onAdvance, onClose }) {
  const [mounted, closing] = usePresence(open, 220)
  const [turned, setTurned] = useState(0)
  const players = round?.players || []
  const totalSteps = getPokerRevealTotalSteps(players.length)
  const step = Math.min(Number(round?.poker_reveal_step) || 0, totalSteps)
  const complete = step >= totalSteps
  const spotlightIndex = Math.min(Math.floor(step / 2), Math.max(players.length - 1, 0))
  const flippedOnServer = step % 2 === 1
  const wasComplete = useRef(complete)

  useEffect(() => setTurned(0), [spotlightIndex])
  useEffect(() => {
    if (complete && !wasComplete.current && open) haptic.win()
    wasComplete.current = complete
  }, [complete, open])
  useEffect(() => {
    if (!open) return undefined
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = event => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = previous
      document.removeEventListener('keydown', onKey)
    }
  }, [open, onClose])

  if (!mounted || !round) return null

  const hands = calculatePokerHands(round, pokerRows)
  const revealed = index => step >= index * 2 + 1
  const ladder = players
    .map((player, index) => ({ player, index, hand: getBestDisplayPokerHand(hands[player.id] || []) }))
    .filter(entry => revealed(entry.index))
    .sort((a, b) => {
      if (a.hand?.category != null && b.hand?.category != null) return comparePokerHands(b.hand, a.hand)
      if (a.hand && !b.hand) return -1
      if (!a.hand && b.hand) return 1
      return a.index - b.index
    })

  const ladderCard = title =>
    ladder.length > 0 && (
      <div className="n-sd-ladder">
        <Eyebrow>{title}</Eyebrow>
        {ladder.map((entry, rank) => (
          <div key={entry.player.id} className={`n-sd-ladder-row ${rank === 0 ? 'is-lead' : ''}`}>
            <span className="n-sd-ladder-rank">{rank === 0 ? '👑' : rank + 1}</span>
            <strong>{entry.player.name}</strong>
            <span className="n-sd-ladder-hand">{entry.hand?.name || 'No hand'}</span>
          </div>
        ))}
      </div>
    )

  let body
  if (complete) {
    const settlement = calculatePokerSettlement(round, pokerRows)
    const outcome = getPokerOutcome(round, pokerRows)
    const winner = settlement?.outcome?.status === 'winner' ? settlement.outcome.winner : null
    body = (
      <>
        {winner ? (
          <div className="n-sd-stage n-sd-winner">
            <div className="n-sd-burst" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
            <Eyebrow>🏆 POKER WINNER</Eyebrow>
            <Heading size="xl">{winner.player.name}</Heading>
            <p className="n-sd-hand">{winner.hand.name}</p>
            <div className="n-sd-table">
              {winner.hand.cards.map((card, index) => (
                <div key={`${card}-${index}`} className="n-sd-deal" style={{ animationDelay: `${index * 70}ms` }}>
                  <PokerFlipCard card={card} flipped />
                </div>
              ))}
            </div>
            <div className="n-sd-pay">
              <Eyebrow>PAYMENT SUMMARY</Eyebrow>
              {settlement.payments.map(payment => (
                <div key={payment.player.id} className="n-sd-pay-row">
                  <strong>{payment.player.name}</strong>
                  <span>owes {money(payment.total)}</span>
                </div>
              ))}
              <p className="n-sd-pay-total">Total to {winner.player.name}: {money(settlement.winnerReceives)}</p>
            </div>
          </div>
        ) : (
          <div className="n-sd-stage">
            <Heading>{outcome?.status === 'tie' ? 'It’s a tie' : 'No winner'}</Heading>
            <Body muted>
              {outcome?.status === 'tie'
                ? `${outcome.winners.map(item => item.player.name).join(' and ')} share the best hand. Settle the pot between yourselves.`
                : 'No cards were dealt this round, so nobody wins the poker pot.'}
            </Body>
          </div>
        )}
        {ladderCard('FINAL HANDS')}
        <Button title="See Final Results" onClick={onClose} />
      </>
    )
  } else {
    const spotlight = players[spotlightIndex]
    const cards = hands[spotlight.id] || []
    const hand = getBestDisplayPokerHand(cards)
    const { best, unused } = splitBestFive(cards, hand)
    const isLast = spotlightIndex >= players.length - 1
    const turnNext = () => {
      if (!isHost || flippedOnServer || busy) return
      haptic.tap()
      const next = turned + 1
      setTurned(next)
      if (next >= best.length) onAdvance()
    }
    const turnAll = () => {
      if (!isHost || flippedOnServer || busy) return
      setTurned(best.length)
      onAdvance()
    }
    body = (
      <>
        <div className="n-sd-dots" aria-label={`Player ${spotlightIndex + 1} of ${players.length}`}>
          {players.map((player, index) => (
            <span key={player.id} className={`${revealed(index) ? 'is-done' : ''} ${index === spotlightIndex ? 'is-current' : ''}`} />
          ))}
        </div>
        <div className="n-sd-stage" key={spotlight.id}>
          <Eyebrow>PLAYER {spotlightIndex + 1} OF {players.length}</Eyebrow>
          <Heading size="xl">{spotlight.name}</Heading>
          <Body muted>{cards.length ? `${cards.length} ${cards.length === 1 ? 'card' : 'cards'} dealt · best five count` : 'No cards this round'}</Body>
          {best.length > 0 && (
            <button
              type="button"
              className="n-sd-table"
              onClick={turnNext}
              disabled={!isHost || flippedOnServer}
              aria-label={flippedOnServer ? `${spotlight.name}'s cards: ${best.map(formatPokerCard).join(' ')}` : isHost ? 'Turn the next card' : 'Cards face down'}
            >
              {best.map((card, index) => (
                <div key={`${card}-${index}`} className="n-sd-deal" style={{ animationDelay: `${index * 70}ms` }}>
                  <PokerFlipCard
                    card={card}
                    flipped={flippedOnServer || index < turned}
                    delaySeconds={flippedOnServer && turned === 0 ? index * 0.14 : 0}
                  />
                </div>
              ))}
            </button>
          )}
          {flippedOnServer && hand ? (
            <p className="n-sd-hand n-sd-pop" aria-live="polite">{hand.name}</p>
          ) : (
            <Body muted>{isHost ? (best.length ? 'Tap the cards to turn them one at a time' : '') : 'Waiting for the host to turn the cards…'}</Body>
          )}
          {flippedOnServer && unused.length > 0 && (
            <div className="n-showdown-unused">
              <span className="n-field-label">NOT USED</span>
              <div className="n-pcards-row">
                {unused.map((card, index) => (
                  <PokerMiniCard key={index} card={card} small />
                ))}
              </div>
            </div>
          )}
        </div>
        {ladderCard('HANDS SO FAR')}
        {error && <ErrorText>{error}</ErrorText>}
        {isHost &&
          (!flippedOnServer ? (
            best.length ? (
              <Button title="Turn All Cards" variant="secondary" loading={busy} loadingTitle="Turning…" onClick={turnAll} feedback="press" />
            ) : (
              <Button title="Next" loading={busy} onClick={onAdvance} feedback="press" />
            )
          ) : (
            <Button
              title={isLast ? 'Reveal the Winner 🏆' : `Next: ${players[spotlightIndex + 1].name}`}
              loading={busy}
              loadingTitle="Revealing…"
              onClick={onAdvance}
              feedback="press"
            />
          ))}
      </>
    )
  }

  return (
    <div className={`n-sd ${closing ? 'is-leaving' : ''}`} role="dialog" aria-modal="true" aria-label="Poker showdown">
      <div className="n-sd-top">
        <button type="button" className="n-sd-close" onClick={onClose} aria-label="Close the showdown">
          ✕
        </button>
        <Eyebrow>3-PUTT POKER · SHOWDOWN</Eyebrow>
        <span className="n-sd-close" aria-hidden="true" />
      </div>
      <div className="n-sd-body">{body}</div>
    </div>
  )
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

const HOST_SESSION_KEY = 'thePotHostSession'
const login = createLogin(supabase, window.localStorage)

// Someone opening a shared link, or picking their round back up, goes straight
// there instead of being asked to log in first.
const opensOnRound = () => {
  const params = new URLSearchParams(window.location.search)
  return Boolean(params.get('round') || params.get('event') || localStorage.getItem(HOST_SESSION_KEY))
}

async function ensureAnonymousUser() {
  const {
    data: { session },
    error: sessionError
  } = await supabase.auth.getSession()

  if (sessionError) throw sessionError
  if (session?.user) return session.user

  const {
    data,
    error: signInError
  } = await supabase.auth.signInAnonymously()

  if (signInError) throw signInError
  if (!data?.user) {
    throw new Error('Could not start your session.')
  }

  return data.user
}

// ---------------------------------------------------------------------------
// Editing an earlier hole (matches the native app). Saving a changed hole
// re-scores every hole after it, because Wolf stakes, Skins carryovers, the
// poker deal and the Matchplay state all depend on the holes before. Built on
// the same scoring functions saveHole() uses, so a replayed hole is saved
// exactly as if it had been locked in with those inputs.
// ---------------------------------------------------------------------------

function readSavedHoleScores(scoreRows, hole) {
  const rows = (scoreRows || []).filter(row => Number(row.hole) === Number(hole))
  const scores = {}
  rows.forEach(row => {
    scores[row.player_id] = row.score == null ? '' : String(row.score)
  })
  const par = rows.find(row => row.par)?.par
  return { scores, par: par ? Number(par) : 4 }
}

// What the scorer entered for a saved hole: scores, par, wolf and partner,
// and the manual poker toggles (score-based ones are worked out again).
function savedHoleInputs(round, results, hole) {
  const { scores, par } = readSavedHoleScores(results?.scores, hole)
  const wolfRow = (results?.wolf || []).find(row => Number(row.hole) === Number(hole))
  const pokerSelections = {}
  round.players.forEach(player => {
    const row = (results?.poker || []).find(
      result => Number(result.hole) === Number(hole) && result.player_id === player.id
    )
    const saved = row ? pokerSelectionFromEvents(getPokerEventsFromResult(row)) : makeEmptyPokerSelection()
    // Only the manual toggles carry over; the rest come from the score.
    pokerSelections[player.id] = {
      ...makeEmptyPokerSelection(),
      onePutt: Boolean(saved.onePutt),
      chipIn: Boolean(saved.chipIn),
      threePutt: Boolean(saved.threePutt),
      fourPutt: Boolean(saved.fourPutt)
    }
  })
  return {
    holeScores: scores,
    holePar: par,
    wolfPlayerId: wolfRow?.wolf_player_id || '',
    partnerPlayerId: wolfRow?.partner_player_id || '',
    pokerSelections
  }
}

// The rows saveHole() would write for one hole, given the holes before it.
function buildHoleWrite({ round, hole, holeScores, holePar, wolfPlayerId, partnerPlayerId, pokerSelections, prior }) {
  const hasGame = type => round.games.some(game => game.game_type === type)
  const par = Number(holePar) || 4
  const otherHoles = rows => (rows || []).filter(row => Number(row.hole) !== Number(hole))
  const priorWolf = otherHoles(prior?.wolf)
  const priorSkins = otherHoles(prior?.skins)
  const priorPoker = otherHoles(prior?.poker)
  const priorMatchplay = otherHoles(prior?.matchplay)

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
    return { error: 'Enter a score between 1 and 20 for every golfer before saving the hole.' }
  }

  const write = {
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

  if (hasGame('wolf')) {
    const derived = deriveWolfOutcome({ players: round.players, wolfPlayerId, partnerPlayerId, scoreByPlayerId, par })
    const result = derived?.result ?? 'tie'
    const scoreType = derived?.scoreType ?? 'normal'
    const settings = round.games.find(game => game.game_type === 'wolf')?.settings || {}
    let multiplier = 1
    if (scoreType === 'birdie') multiplier = Number(settings.birdieMultiplier || 2)
    if (scoreType === 'eagle') multiplier = Number(settings.eagleMultiplier || 3)
    let stake = 1
    for (let i = priorWolf.length - 1; i >= 0; i--) {
      if (priorWolf[i].result === 'tie') stake += 1
      else break
    }
    write.wolfRow = {
      round_id: round.id,
      hole,
      wolf_player_id: wolfPlayerId,
      partner_player_id: partnerPlayerId || null,
      result,
      stake,
      score_type: scoreType,
      multiplier: result === 'tie' ? 1 : multiplier
    }
  }

  if (hasGame('skins')) {
    const settings = getSkinsSettings(round)
    const winnerId = deriveSkinsWinnerId({
      players: round.players,
      mode: settings.mode,
      teams: getSkinsTeams(round),
      scoreByPlayerId
    }) ?? ''
    const isTeam = settings.mode === 'team'
    write.skinsRow = {
      round_id: round.id,
      hole,
      winner_player_id: !isTeam && winnerId ? winnerId : null,
      winner_team: isTeam && winnerId ? winnerId : null,
      skins_won: winnerId === '' ? 0 : settings.carryovers ? getCurrentSkinsValue(round, priorSkins) : 1
    }
  }

  if (hasGame('poker')) {
    const pokerPlayers = round.players.map(player => {
      const selection = {
        ...(pokerSelections?.[player.id] || makeEmptyPokerSelection()),
        ...nettPokerFlagsFromScore(scoreByPlayerId[player.id], par)
      }
      return { player, ...calculatePokerSelection(selection) }
    })
    const alreadyDealt = priorPoker.reduce((total, row) => total + Number(row.cards_earned || 0), 0)
    const { hands } = dealPokerCards(`${round.id}-${round.round_code}`, alreadyDealt, pokerPlayers.map(row => row.cards))
    write.pokerRows = pokerPlayers.map(({ player, cards, fines, achievements }, index) => ({
      round_id: round.id,
      player_id: player.id,
      hole,
      cards_earned: cards,
      fines,
      achievements: { events: achievements, cards: hands[index] }
    }))
  }

  if (hasGame('matchplay') && !priorMatchplay.some(row => row.decided)) {
    const outcome = deriveMatchplayHole(getMatchplayTeams(round), scoreByPlayerId)
    if (outcome) {
      const priorRow = inPlayOrder(round, priorMatchplay).at(-1)
      const state = nextMatchplayState(priorRow, outcome.holeWinner, priorMatchplay.length)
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

// Re-scores the round from an edited hole to the last one played. Returns one
// write per hole and the full result rows afterwards.
function replayFromHole({ round, results, sequence, editIndex, playedCount, inputs }) {
  const byHole = rows => {
    const map = new Map()
    ;(rows || []).forEach(row => {
      const key = Number(row.hole)
      if (!map.has(key)) map.set(key, [])
      map.get(key).push(row)
    })
    return map
  }
  const saved = {
    wolf: byHole(results?.wolf),
    skins: byHole(results?.skins),
    poker: byHole(results?.poker),
    matchplay: byHole(results?.matchplay)
  }
  const acc = { wolf: [], skins: [], poker: [], matchplay: [] }
  for (let i = 0; i < editIndex; i++) {
    const hole = Number(sequence[i])
    Object.keys(acc).forEach(key => acc[key].push(...(saved[key].get(hole) || [])))
  }
  const writes = []
  for (let i = editIndex; i < playedCount; i++) {
    const hole = Number(sequence[i])
    const holeInputs = i === editIndex ? inputs : savedHoleInputs(round, results, hole)
    const write = buildHoleWrite({ round, hole, prior: { ...acc }, ...holeInputs })
    if (write.error) return { error: `Hole ${hole}: ${write.error}` }
    writes.push({ hole, write })
    if (write.wolfRow) acc.wolf.push(write.wolfRow)
    if (write.skinsRow) acc.skins.push(write.skinsRow)
    acc.poker.push(...write.pokerRows)
    if (write.matchplayRow) acc.matchplay.push(write.matchplayRow)
  }
  return { writes, final: acc }
}

// The short "Hole 4 saved · Sam won the wolf" message after a save.
function holeSavedSummary(round, write, hole, edited) {
  const name = id => round.players.find(player => player.id === id)?.name
  const parts = [edited ? `Hole ${hole} updated` : `Hole ${hole} saved`]
  if (write?.wolfRow) {
    const wolf = name(write.wolfRow.wolf_player_id)
    if (write.wolfRow.result === 'win') parts.push(`${wolf} won the wolf`)
    else if (write.wolfRow.result === 'loss') parts.push(`${wolf} lost the wolf`)
    else parts.push('Wolf halved')
  }
  if (write?.skinsRow) {
    const winner = write.skinsRow.winner_player_id
      ? name(write.skinsRow.winner_player_id)
      : getSkinsTeams(round).find(team => team.id === write.skinsRow.winner_team)?.label
    const won = Number(write.skinsRow.skins_won || 0)
    if (winner && won) parts.push(`${winner} won ${won} ${won === 1 ? 'skin' : 'skins'}`)
    else parts.push('Skin carries over')
  }
  return parts.join(' · ')
}

const GAME_LABELS = { wolf: 'Wolf', skins: 'Skins', poker: '3-Putt Poker', matchplay: 'Team Matchplay' }

const HOLE_RESULT_KEYS = {
  wolf_results: 'round_id,hole',
  skins_results: 'round_id,hole',
  poker_results: 'round_id,player_id,hole',
  matchplay_results: 'round_id,hole'
}

// How deep each screen sits, so a screen change knows whether it is going
// forward (slide in from the right) or back (from the left).
const SCREEN_DEPTH = {
  home: 0,
  'profile-setup': 1,
  profile: 1,
  login: 2,
  create: 1,
  join: 1,
  'create-event': 1,
  'join-event': 1,
  history: 2,
  standings: 2,
  golfers: 2,
  lineups: 2,
  crews: 2,
  round: 2,
  joined: 2,
  'live-viewer': 2,
  'event-created': 2,
  'event-lobby': 2,
  'event-scoring': 3,
  'event-live': 3
}

function App() {
  const [screen, setScreenState] = useState('home')
  const screenRef = useRef('home')
  // Which way the hole card slides in: forward from the right, back from the left.
  const holeSlideRef = useRef({})
  const holeSlideDirection = (scope, index) => {
    const last = holeSlideRef.current[scope]
    if (!last || last.index !== index) {
      holeSlideRef.current[scope] = { index, dir: last && index < last.index ? 'back' : 'forward' }
    }
    return holeSlideRef.current[scope].dir
  }
  const setScreen = useCallback(next => {
    const current = screenRef.current
    if (next === current) return
    screenRef.current = next
    setShowdownOpen(false)
    noteNavigation((SCREEN_DEPTH[next] ?? 1) < (SCREEN_DEPTH[current] ?? 1) ? 'back' : 'forward')
    setScreenState(next)
  }, [])

  const [playerCount, setPlayerCount] = useState(4)
  const [players, setPlayers] = useState(['', '', '', ''])
  const [playerProfileIds, setPlayerProfileIds] = useState([null, null, null, null])
  const [startingHole, setStartingHole] = useState(1)

  const [wolfEnabled, setWolfEnabled] = useState(true)
  const [skinsEnabled, setSkinsEnabled] = useState(false)
  const [pokerEnabled, setPokerEnabled] = useState(false)
  const [matchplayEnabled, setMatchplayEnabled] = useState(false)
  const [matchplayTeamPairing, setMatchplayTeamPairing] = useState('12v34')

  const [wolfDollarPoint, setWolfDollarPoint] = useState(1)
  const [birdieMultiplier, setBirdieMultiplier] = useState(2)
  const [eagleMultiplier, setEagleMultiplier] = useState(3)

  const [skinsMode, setSkinsMode] = useState('individual')
  const [skinsTeamPairing, setSkinsTeamPairing] = useState('12v34')
  const [skinsDollar, setSkinsDollar] = useState(1)
  const [skinsCarryovers, setSkinsCarryovers] = useState(true)

  const [pokerFineValue, setPokerFineValue] = useState(1)
  const [pokerBuyIn, setPokerBuyIn] = useState(10)
  const [pokerRevealMode, setPokerRevealMode] = useState('end')

  const [joinCode, setJoinCode] = useState('')
  const [joinedRound, setJoinedRound] = useState(null)

  const [loading, setLoading] = useState(false)
  // Set the moment a hole save starts, before React re-renders the button as
  // disabled, so a double tap can't start a second save of the same hole.
  const holeSaveInFlight = useRef(false)
  // Scoring screen (matches the native app): which earlier hole is being
  // edited (null = the next hole to play), the round-code banner shown after
  // creating a round, the standings sheet and the hole-saved toast.
  const [editHoleIndex, setEditHoleIndex] = useState(null)
  const [codeBannerOpen, setCodeBannerOpen] = useState(false)
  const [standingsOpen, setStandingsOpen] = useState(false)
  // The poker showdown, open full screen over the round (host or viewer).
  const [showdownOpen, setShowdownOpen] = useState(false)
  const closeShowdown = useCallback(() => setShowdownOpen(false), [])
  const revealQueue = useRef(Promise.resolve())
  // Viewers are taken into the showdown when the host turns the first cards,
  // once, and never just for opening the page.
  const viewerRevealStep = screen === 'live-viewer' ? Number(joinedRound?.poker_reveal_step) || 0 : null
  const lastViewerRevealStep = useRef(null)
  useEffect(() => {
    if (lastViewerRevealStep.current === 0 && viewerRevealStep > 0) setShowdownOpen(true)
    lastViewerRevealStep.current = viewerRevealStep
  }, [viewerRevealStep])
  const [toast, showToast] = useToast()
  const [shareStatus, setShareStatus] = useState('')
  const [recoveringHost, setRecoveringHost] = useState(true)
  const [createdRound, setCreatedRound] = useState(null)
  const [error, setError] = useState('')

  const [authUser, setAuthUser] = useState(null)
  // null = this login has no profile yet, undefined = it couldn't be loaded.
  const [userProfile, setUserProfile] = useState(null)
  // The name on this device's old profile, while we ask if it's the golfer's own.
  const [pendingName, setPendingName] = useState(null)
  const [nameOnly, setNameOnly] = useState(false)
  // What the home screen opens as: 'login' until they log in or skip it.
  const [opening, setOpening] = useState(() => (opensOnRound() ? 'home' : 'checking'))
  const loggedIn = Boolean(authUser && !authUser.is_anonymous)
  const unfinishedLogin = Boolean(pendingName || (loggedIn && userProfile === null))
  const asksToLogIn = opening === 'login' && !loggedIn && !pendingName
  const [authLoading, setAuthLoading] = useState(false)
  const [profileName, setProfileName] = useState('')
  const [savedGolfers, setSavedGolfers] = useState([])
  const [newGolferName, setNewGolferName] = useState('')
  const [newGolferCode, setNewGolferCode] = useState('')
  const [golfersLoading, setGolfersLoading] = useState(false)
  const [savedGroups, setSavedGroups] = useState([])
  const [newGroupName, setNewGroupName] = useState('')
  const [newGroupSelections, setNewGroupSelections] = useState([])
  const [groupsLoading, setGroupsLoading] = useState(false)
  const [roundHistory, setRoundHistory] = useState([])
  const [seasonStandings, setSeasonStandings] = useState([])
  const [seasonResultRows, setSeasonResultRows] = useState([])
  const [seasonLoading, setSeasonLoading] = useState(false)
  const [seasonYear, setSeasonYear] = useState(new Date().getFullYear())

  // Golf Groups — named rosters (e.g. "Saturday Morning Group") used to
  // filter season standings down to a subset of golfers. Unlike Saved
  // Groups (round-prefill helpers capped at 4), these have no member cap
  // and any member — not just the creator — can view the group's standings.
  const [golfGroups, setGolfGroups] = useState([])
  const [golfGroupsLoading, setGolfGroupsLoading] = useState(false)
  const [newGolfGroupName, setNewGolfGroupName] = useState('')
  const [newGolfGroupSelections, setNewGolfGroupSelections] = useState([])
  const [selectedGolfGroupId, setSelectedGolfGroupId] = useState('')


  // Tournament / Event Stage 1
  const [eventName, setEventName] = useState('')
  const [eventScoringBasis, setEventScoringBasis] = useState('nett')
  const [eventEntryPlayerCount, setEventEntryPlayerCount] = useState(4)
  const [eventEntryPlayerNames, setEventEntryPlayerNames] = useState(Array(4).fill(''))
  const [eventEntryProfileIds, setEventEntryProfileIds] = useState(Array(4).fill(null))
  const [createdEvent, setCreatedEvent] = useState(null)
  const [joinedEvent, setJoinedEvent] = useState(null)
  const [joinedEventGroup, setJoinedEventGroup] = useState(null)
  const [eventJoinCode, setEventJoinCode] = useState('')
  const [eventLoading, setEventLoading] = useState(false)

  // Tournament / Event Stage 2 — hole scoring + live leaderboard
  const [eventCurrentHole, setEventCurrentHole] = useState(1)
  const [eventHolePar, setEventHolePar] = useState(4)
  const [eventHoleScores, setEventHoleScores] = useState({})
  const [eventScoreLoading, setEventScoreLoading] = useState(false)

  // Tournament / Event Stage 3 — group side games
  const [eventWolfEnabled, setEventWolfEnabled] = useState(false)
  const [eventSkinsEnabled, setEventSkinsEnabled] = useState(false)
  const [eventPokerEnabled, setEventPokerEnabled] = useState(false)

  const [eventWolfDollarPoint, setEventWolfDollarPoint] = useState(1)
  const [eventBirdieMultiplier, setEventBirdieMultiplier] = useState(2)
  const [eventEagleMultiplier, setEventEagleMultiplier] = useState(3)

  const [eventSkinsMode, setEventSkinsMode] = useState('individual')
  const [eventSkinsTeamPairing, setEventSkinsTeamPairing] = useState('12v34')
  const [eventSkinsDollar, setEventSkinsDollar] = useState(1)
  const [eventSkinsCarryovers, setEventSkinsCarryovers] = useState(true)

  const [eventPokerFineValue, setEventPokerFineValue] = useState(1)
  const [eventPokerBuyIn, setEventPokerBuyIn] = useState(10)

  const [eventSideRound, setEventSideRound] = useState(null)
  const [eventWolfResults, setEventWolfResults] = useState([])
  const [eventSkinsResults, setEventSkinsResults] = useState([])
  const [eventPokerResults, setEventPokerResults] = useState([])
  const [eventWolfPlayerId, setEventWolfPlayerId] = useState('')
  const [eventWolfPartnerId, setEventWolfPartnerId] = useState('')
  const [eventPokerSelections, setEventPokerSelections] = useState({})

  const [activeRound, setActiveRound] = useState(null)
  const [wolfResults, setWolfResults] = useState([])

  // Single-group scoring: the nett score the scorer is entering per player for
  // the current hole, plus that hole's par. Wolf result, winning-score type
  // and the Skins winner are derived from these on save — there are no manual
  // overrides.
  const [holeScores, setHoleScores] = useState({})
  const [holePar, setHolePar] = useState(4)

  const [wolfPlayerId, setWolfPlayerId] = useState('')
  const [partnerPlayerId, setPartnerPlayerId] = useState('')

  const [viewerWolfResults, setViewerWolfResults] = useState([])
  const [viewerSkinsResults, setViewerSkinsResults] = useState([])

  const [skinsResults, setSkinsResults] = useState([])
  const [pokerResults, setPokerResults] = useState([])
  const [pokerSelections, setPokerSelections] = useState({})
  const [viewerPokerResults, setViewerPokerResults] = useState([])

  const [matchplayResults, setMatchplayResults] = useState([])
  const [viewerMatchplayResults, setViewerMatchplayResults] = useState([])

  function getSeasonPointScale(playerCount) {
    if (playerCount === 4) return [100, 70, 50, 30]
    if (playerCount === 3) return [100, 65, 40]
    return [100, 50]
  }

  function buildSeasonRows(round, wolfRows, skinsRows, pokerRows) {
    const combined = calculateCombinedPositions(round, wolfRows, skinsRows, pokerRows)
    const sorted = [...round.players]
      .map(player => ({
        player,
        total: Math.round(Number(combined[player.id]?.total || 0) * 100) / 100
      }))
      .sort((a, b) => b.total - a.total)

    const pointScale = getSeasonPointScale(round.players.length)
    const completedAt = new Date().toISOString()
    const currentYear = new Date().getFullYear()
    const rows = []

    let index = 0
    while (index < sorted.length) {
      let end = index
      while (
        end + 1 < sorted.length &&
        Math.abs(sorted[end + 1].total - sorted[index].total) < 0.005
      ) {
        end += 1
      }

      const tied = end > index
      const points = pointScale.slice(index, end + 1)
      const averagedPoints = points.length
        ? points.reduce((sum, value) => sum + value, 0) / points.length
        : 0

      for (let positionIndex = index; positionIndex <= end; positionIndex += 1) {
        const entry = sorted[positionIndex]
        if (!entry.player.profile_id) continue

        rows.push({
          round_id: round.id,
          profile_id: entry.player.profile_id,
          season_year: currentYear,
          final_position: index + 1,
          is_tie: tied,
          pot_total: entry.total,
          season_points: Math.round(averagedPoints * 100) / 100,
          player_count: round.players.length,
          completed_at: completedAt,
          updated_at: completedAt
        })
      }

      index = end + 1
    }

    return rows
  }

  async function recordSeasonResults(round, wolfRows, skinsRows, pokerRows) {
    const rows = buildSeasonRows(round, wolfRows, skinsRows, pokerRows)
    if (!rows.length) return

    const { error: seasonError } = await supabase
      .from('season_results')
      .upsert(rows, { onConflict: 'round_id,profile_id' })

    if (seasonError) throw seasonError
  }

  // Shared by the season-wide standings and the per-group standings below —
  // both are just "totals per profile across this set of season_results rows."
  function aggregateSeasonRows(rows) {
    const byProfile = new Map()
    rows.forEach(row => {
      const profile = Array.isArray(row.profiles) ? row.profiles[0] : row.profiles
      const name = profile?.display_name || 'THE POT golfer'
      const existing = byProfile.get(row.profile_id) || {
        profile_id: row.profile_id,
        display_name: name,
        rounds: 0,
        wins: 0,
        points: 0,
        netPot: 0
      }

      existing.rounds += 1
      if (Number(row.final_position) === 1) existing.wins += 1
      existing.points += Number(row.season_points || 0)
      existing.netPot += Number(row.pot_total || 0)
      byProfile.set(row.profile_id, existing)
    })

    return [...byProfile.values()]
      .map(item => ({
        ...item,
        points: Math.round(item.points * 100) / 100,
        netPot: Math.round(item.netPot * 100) / 100
      }))
      .sort((a, b) =>
        b.points - a.points ||
        b.netPot - a.netPot ||
        a.display_name.localeCompare(b.display_name)
      )
  }

  // A round only counts toward a golf group's standings when everyone who
  // played it — no outside guests, no non-members — belongs to that group.
  // Otherwise a golfer's points from an unrelated round would leak into a
  // group they weren't playing with that day.
  function getGroupRoundRows(rows, group) {
    const memberIds = new Set(group.members.map(member => member.profile_id))

    const byRound = new Map()
    rows.forEach(row => {
      if (!byRound.has(row.round_id)) byRound.set(row.round_id, [])
      byRound.get(row.round_id).push(row)
    })

    const groupRows = []
    byRound.forEach(roundRows => {
      if (roundRows.every(row => memberIds.has(row.profile_id))) {
        groupRows.push(...roundRows)
      }
    })

    return groupRows
  }

  async function loadSeasonData(profileId, year = new Date().getFullYear()) {
    if (!profileId) {
      setRoundHistory([])
      setSeasonStandings([])
      setSeasonResultRows([])
      return
    }

    setSeasonLoading(true)
    setError('')

    try {
      const { data, error: seasonError } = await supabase
        .from('season_results')
        .select(`
          round_id,
          profile_id,
          season_year,
          final_position,
          is_tie,
          pot_total,
          season_points,
          player_count,
          completed_at,
          profiles ( display_name, golfer_code ),
          rounds ( round_code )
        `)
        .eq('season_year', year)
        .order('completed_at', { ascending: false })

      if (seasonError) throw seasonError

      const rows = data || []
      setRoundHistory(rows.filter(row => row.profile_id === profileId))
      setSeasonResultRows(rows)
      setSeasonStandings(aggregateSeasonRows(rows))
      setSeasonYear(year)
    } catch (seasonError) {
      console.error(seasonError)
      setError(seasonError.message || 'Could not load season data.')
    } finally {
      setSeasonLoading(false)
    }
  }

  async function openSeasonScreen(target) {
    if (!userProfile?.id) return
    await Promise.all([
      loadSeasonData(userProfile.id, new Date().getFullYear()),
      loadGolfGroups(userProfile.id)
    ])
    setScreen(target)
  }

  function formatHistoryDate(value) {
    if (!value) return ''
    return new Intl.DateTimeFormat('en-AU', {
      day: 'numeric',
      month: 'short',
      year: 'numeric'
    }).format(new Date(value))
  }

  function formatMoney(value) {
    const amount = Number(value || 0)
    const sign = amount > 0 ? '+' : amount < 0 ? '-' : ''
    return `${sign}$${Math.abs(amount).toFixed(2)}`
  }

  async function loadSavedGolfers(userId) {
    if (!userId) {
      setSavedGolfers([])
      return []
    }

    const { data, error: golfersError } = await supabase
      .from('saved_golfers')
      .select('id, display_name, linked_profile_id, created_at')
      .eq('owner_user_id', userId)
      .order('display_name', { ascending: true })

    if (golfersError) throw golfersError

    setSavedGolfers(data || [])
    return data || []
  }

  async function addSavedGolfer() {
    const displayName = newGolferName.trim()

    if (!displayName) {
      setError('Enter your playing partner\'s name.')
      return
    }

    if (!authUser?.id) {
      setError('Create your profile before saving playing partners.')
      return
    }

    if (savedGolfers.some(golfer => golfer.display_name.toLowerCase() === displayName.toLowerCase())) {
      setError(`${displayName} is already in My Golfers.`)
      return
    }

    setGolfersLoading(true)
    setError('')

    try {
      const { data, error: golferError } = await supabase
        .from('saved_golfers')
        .insert({
          owner_user_id: authUser.id,
          display_name: displayName
        })
        .select('id, display_name, linked_profile_id, created_at')
        .single()

      if (golferError) throw golferError

      setSavedGolfers(current =>
        [...current, data].sort((a, b) => a.display_name.localeCompare(b.display_name))
      )
      setNewGolferName('')
    } catch (golferError) {
      console.error(golferError)
      setError(golferError.message || 'Could not save this golfer.')
    } finally {
      setGolfersLoading(false)
    }
  }

  async function linkSavedGolferByCode() {
    const code = newGolferCode.trim().toUpperCase().replace(/\s+/g, '')

    if (!code) {
      setError('Enter their THE POT golfer code.')
      return
    }

    if (!authUser?.id) {
      setError('Create your profile before linking playing partners.')
      return
    }

    setGolfersLoading(true)
    setError('')

    try {
      const { data: linkedProfile, error: lookupError } = await supabase
        .from('profiles')
        .select('id, display_name, golfer_code')
        .eq('golfer_code', code)
        .maybeSingle()

      if (lookupError) throw lookupError
      if (!linkedProfile) {
        setError('No THE POT golfer was found with that code.')
        return
      }
      if (linkedProfile.id === authUser.id) {
        setError('That is your own golfer code.')
        return
      }
      if (savedGolfers.some(golfer => golfer.linked_profile_id === linkedProfile.id)) {
        setError(`${linkedProfile.display_name} is already linked in My Golfers.`)
        return
      }

      const { data, error: golferError } = await supabase
        .from('saved_golfers')
        .insert({
          owner_user_id: authUser.id,
          display_name: linkedProfile.display_name,
          linked_profile_id: linkedProfile.id
        })
        .select('id, display_name, linked_profile_id, created_at')
        .single()

      if (golferError) throw golferError

      setSavedGolfers(current =>
        [...current, data].sort((a, b) => a.display_name.localeCompare(b.display_name))
      )
      setNewGolferCode('')
    } catch (golferError) {
      console.error(golferError)
      setError(golferError.message || 'Could not link this golfer.')
    } finally {
      setGolfersLoading(false)
    }
  }

  async function loadSavedGroups(userId) {
    if (!userId) {
      setSavedGroups([])
      return []
    }

    const { data, error: groupsError } = await supabase
      .from('saved_groups')
      .select(`
        id,
        name,
        created_at,
        saved_group_members (
          id,
          display_name,
          profile_id,
          member_order
        )
      `)
      .eq('owner_user_id', userId)
      .order('name', { ascending: true })

    if (groupsError) throw groupsError

    const groups = (data || []).map(group => ({
      ...group,
      members: [...(group.saved_group_members || [])].sort(
        (a, b) => Number(a.member_order) - Number(b.member_order)
      )
    }))

    setSavedGroups(groups)
    return groups
  }

  function getGroupChoices() {
    const choices = []

    if (userProfile) {
      choices.push({
        key: `profile:${userProfile.id}`,
        display_name: userProfile.display_name,
        profile_id: userProfile.id,
        label: 'You'
      })
    }

    savedGolfers.forEach(golfer => {
      choices.push({
        key: golfer.linked_profile_id
          ? `profile:${golfer.linked_profile_id}`
          : `guest:${golfer.id}`,
        display_name: golfer.display_name,
        profile_id: golfer.linked_profile_id || null,
        label: golfer.linked_profile_id ? 'Linked' : 'Guest'
      })
    })

    return choices
  }

  function toggleNewGroupMember(choiceKey) {
    setNewGroupSelections(current => {
      if (current.includes(choiceKey)) {
        return current.filter(key => key !== choiceKey)
      }

      if (current.length >= 4) {
        setError('A saved group can have a maximum of 4 golfers.')
        return current
      }

      setError('')
      return [...current, choiceKey]
    })
  }

  async function createSavedGroup() {
    const groupName = newGroupName.trim()
    const choices = getGroupChoices()
    const selected = newGroupSelections
      .map(key => choices.find(choice => choice.key === key))
      .filter(Boolean)

    if (!groupName) {
      setError('Give this group a name.')
      return
    }

    if (!authUser?.id) {
      setError('Create your profile before saving a group.')
      return
    }

    if (selected.length < 2 || selected.length > 4) {
      setError('Choose between 2 and 4 golfers for this group.')
      return
    }

    if (savedGroups.some(group => group.name.toLowerCase() === groupName.toLowerCase())) {
      setError(`You already have a saved group called ${groupName}.`)
      return
    }

    setGroupsLoading(true)
    setError('')

    let createdGroup = null

    try {
      const { data: group, error: groupError } = await supabase
        .from('saved_groups')
        .insert({
          owner_user_id: authUser.id,
          name: groupName
        })
        .select('id, name, created_at')
        .single()

      if (groupError) throw groupError
      createdGroup = group

      const members = selected.map((choice, index) => ({
        group_id: group.id,
        display_name: choice.display_name,
        profile_id: choice.profile_id,
        member_order: index + 1
      }))

      const { error: membersError } = await supabase
        .from('saved_group_members')
        .insert(members)

      if (membersError) throw membersError

      await loadSavedGroups(authUser.id)
      setNewGroupName('')
      setNewGroupSelections([])
    } catch (groupError) {
      console.error(groupError)

      if (createdGroup?.id) {
        await supabase
          .from('saved_groups')
          .delete()
          .eq('id', createdGroup.id)
      }

      setError(groupError.message || 'Could not save this group.')
    } finally {
      setGroupsLoading(false)
    }
  }

  async function removeSavedGroup(group) {
    if (!window.confirm(`Remove ${group.name} from Saved Groups?`)) return

    setGroupsLoading(true)
    setError('')

    try {
      const { error: groupError } = await supabase
        .from('saved_groups')
        .delete()
        .eq('id', group.id)

      if (groupError) throw groupError

      setSavedGroups(current => current.filter(item => item.id !== group.id))
    } catch (groupError) {
      console.error(groupError)
      setError(groupError.message || 'Could not remove this group.')
    } finally {
      setGroupsLoading(false)
    }
  }

  function loadSavedGroup(group, openRound = false) {
    const members = [...(group.members || [])]
      .sort((a, b) => Number(a.member_order) - Number(b.member_order))
      .slice(0, 4)

    if (members.length < 2) {
      setError('This saved group does not have enough golfers.')
      return
    }

    const nextNames = Array(4).fill('')
    const nextIds = Array(4).fill(null)

    members.forEach((member, index) => {
      nextNames[index] = member.display_name
      nextIds[index] = member.profile_id || null
    })

    setPlayerCount(members.length)
    setPlayers(nextNames)
    setPlayerProfileIds(nextIds)
    setError('')

    if (openRound) setScreen('create')
  }

  function toggleRoundGolfer(golfer) {
    const cleanName = golfer.display_name.trim()
    if (!cleanName) return

    const profileId = golfer.profile_id || golfer.linked_profile_id || null
    const active = players.slice(0, playerCount)
    const activeIds = playerProfileIds.slice(0, playerCount)
    const existingIndex = profileId
      ? activeIds.findIndex(id => id === profileId)
      : active.findIndex(player => player.trim().toLowerCase() === cleanName.toLowerCase())

    if (existingIndex >= 0) {
      const remainingNames = active.filter((_, index) => index !== existingIndex)
      const remainingIds = activeIds.filter((_, index) => index !== existingIndex)
      const nextNames = [...remainingNames, ...Array(playerCount - remainingNames.length).fill(''), ...players.slice(playerCount)]
      const nextIds = [...remainingIds, ...Array(playerCount - remainingIds.length).fill(null), ...playerProfileIds.slice(playerCount)]
      setPlayers(nextNames.slice(0, 4))
      setPlayerProfileIds(nextIds.slice(0, 4))
      setError('')
      return
    }

    const emptyIndex = active.findIndex(player => !player.trim())
    if (emptyIndex < 0) {
      setError(`All ${playerCount} player spots are filled.`)
      return
    }

    const nextNames = [...players]
    const nextIds = [...playerProfileIds]
    nextNames[emptyIndex] = cleanName
    nextIds[emptyIndex] = profileId
    setPlayers(nextNames)
    setPlayerProfileIds(nextIds)
    setError('')
  }

  function resetEventGroupEntry() {
    setEventEntryPlayerCount(4)
    setEventEntryPlayerNames(Array(4).fill(''))
    setEventEntryProfileIds(Array(4).fill(null))

    setEventWolfEnabled(false)
    setEventSkinsEnabled(false)
    setEventPokerEnabled(false)

    setEventWolfDollarPoint(1)
    setEventBirdieMultiplier(2)
    setEventEagleMultiplier(3)

    setEventSkinsMode('individual')
    setEventSkinsTeamPairing('12v34')
    setEventSkinsDollar(1)
    setEventSkinsCarryovers(true)

    setEventPokerFineValue(1)
    setEventPokerBuyIn(10)
  }

  function updateEventEntryPlayer(index, value) {
    setEventEntryPlayerNames(current => {
      const next = [...current]
      next[index] = value
      return next
    })
    setEventEntryProfileIds(current => {
      const next = [...current]
      next[index] = null
      return next
    })
  }

  function loadSavedGroupIntoEvent(group) {
    const members = [...(group.members || [])].slice(0, 4)
    if (members.length < 2) {
      setError('That saved group does not have enough golfers.')
      return
    }

    setEventEntryPlayerCount(members.length)
    setEventEntryPlayerNames([
      ...members.map(member => member.display_name),
      ...Array(4 - members.length).fill('')
    ])
    setEventEntryProfileIds([
      ...members.map(member => member.profile_id || null),
      ...Array(4 - members.length).fill(null)
    ])
    setError('')
  }

  // Golf Groups only ever hold linked profiles — season standings are
  // profile-based, so a guest with no profile_id has nothing to filter.
  function getGolfGroupChoices() {
    const choices = []

    if (userProfile) {
      choices.push({ profile_id: userProfile.id, display_name: userProfile.display_name })
    }

    savedGolfers
      .filter(golfer => golfer.linked_profile_id)
      .forEach(golfer => {
        choices.push({ profile_id: golfer.linked_profile_id, display_name: golfer.display_name })
      })

    return choices
  }

  function toggleNewGolfGroupMember(profileId) {
    setNewGolfGroupSelections(current =>
      current.includes(profileId)
        ? current.filter(id => id !== profileId)
        : [...current, profileId]
    )
  }

  async function loadGolfGroups(profileId) {
    if (!profileId) {
      setGolfGroups([])
      return []
    }

    // Swallow errors rather than throw: this runs inside Promise.all
    // alongside profile/season loads that must not be blocked by golf_groups
    // being unavailable (e.g. its migration hasn't been run yet).
    try {
      const { data: memberRows, error: memberError } = await supabase
        .from('golf_group_members')
        .select('group_id')
        .eq('profile_id', profileId)

      if (memberError) throw memberError

      const memberGroupIds = (memberRows || []).map(row => row.group_id)
      const orFilter = memberGroupIds.length
        ? `created_by.eq.${profileId},id.in.(${memberGroupIds.join(',')})`
        : `created_by.eq.${profileId}`

      const { data, error: groupsError } = await supabase
        .from('golf_groups')
        .select(`
          id,
          name,
          created_by,
          created_at,
          golf_group_members ( profile_id, profiles ( display_name ) )
        `)
        .or(orFilter)
        .order('name', { ascending: true })

      if (groupsError) throw groupsError

      const groups = (data || []).map(group => ({
        ...group,
        members: (group.golf_group_members || []).map(member => {
          const profile = Array.isArray(member.profiles) ? member.profiles[0] : member.profiles
          return {
            profile_id: member.profile_id,
            display_name: profile?.display_name || 'THE POT golfer'
          }
        })
      }))

      setGolfGroups(groups)
      return groups
    } catch (golfGroupsError) {
      console.error(golfGroupsError)
      setGolfGroups([])
      return []
    }
  }

  async function createGolfGroup() {
    const groupName = newGolfGroupName.trim()

    if (!groupName) {
      setError('Give this group a name.')
      return
    }

    if (!userProfile?.id) {
      setError('Create your profile before creating a group.')
      return
    }

    if (golfGroups.some(group => group.name.toLowerCase() === groupName.toLowerCase())) {
      setError(`You already have a golf group called ${groupName}.`)
      return
    }

    // The creator is always a member, so this group shows up in their own
    // "my groups" query the same way it does for anyone else added to it.
    const memberIds = Array.from(new Set([userProfile.id, ...newGolfGroupSelections]))

    setGolfGroupsLoading(true)
    setError('')

    let createdGroup = null

    try {
      const { data: group, error: groupError } = await supabase
        .from('golf_groups')
        .insert({ name: groupName, created_by: userProfile.id })
        .select('id, name, created_by, created_at')
        .single()

      if (groupError) throw groupError
      createdGroup = group

      const { error: membersError } = await supabase
        .from('golf_group_members')
        .insert(memberIds.map(profileId => ({ group_id: group.id, profile_id: profileId })))

      if (membersError) throw membersError

      await loadGolfGroups(userProfile.id)
      setNewGolfGroupName('')
      setNewGolfGroupSelections([])
    } catch (groupError) {
      console.error(groupError)

      if (createdGroup?.id) {
        await supabase.from('golf_groups').delete().eq('id', createdGroup.id)
      }

      setError(groupError.message || 'Could not create this group.')
    } finally {
      setGolfGroupsLoading(false)
    }
  }

  async function removeGolfGroup(group) {
    if (group.created_by !== userProfile?.id) {
      setError('Only the golfer who created this group can remove it.')
      return
    }

    if (!window.confirm(`Remove ${group.name}? This can't be undone.`)) return

    setGolfGroupsLoading(true)
    setError('')

    try {
      const { error: groupError } = await supabase
        .from('golf_groups')
        .delete()
        .eq('id', group.id)

      if (groupError) throw groupError

      setGolfGroups(current => current.filter(item => item.id !== group.id))
      setSelectedGolfGroupId(current => (current === group.id ? '' : current))
    } catch (groupError) {
      console.error(groupError)
      setError(groupError.message || 'Could not remove this group.')
    } finally {
      setGolfGroupsLoading(false)
    }
  }

  async function addGolfGroupMember(group, profileId) {
    if (group.created_by !== userProfile?.id) return
    if (group.members.some(member => member.profile_id === profileId)) return

    setGolfGroupsLoading(true)
    setError('')

    try {
      const { error: memberError } = await supabase
        .from('golf_group_members')
        .insert({ group_id: group.id, profile_id: profileId })

      if (memberError) throw memberError

      await loadGolfGroups(userProfile.id)
    } catch (memberError) {
      console.error(memberError)
      setError(memberError.message || 'Could not add this golfer.')
    } finally {
      setGolfGroupsLoading(false)
    }
  }

  async function removeGolfGroupMember(group, profileId) {
    if (group.created_by !== userProfile?.id) return

    if (profileId === group.created_by) {
      setError('The group creator can’t be removed — remove the group instead.')
      return
    }

    setGolfGroupsLoading(true)
    setError('')

    try {
      const { error: memberError } = await supabase
        .from('golf_group_members')
        .delete()
        .eq('group_id', group.id)
        .eq('profile_id', profileId)

      if (memberError) throw memberError

      await loadGolfGroups(userProfile.id)
    } catch (memberError) {
      console.error(memberError)
      setError(memberError.message || 'Could not remove this golfer.')
    } finally {
      setGolfGroupsLoading(false)
    }
  }

  async function generateUniqueEventCode() {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const code = makeEventCode()

      const { data, error: codeError } = await supabase
        .from('events')
        .select('id')
        .eq('event_code', code)
        .maybeSingle()

      if (codeError) throw codeError
      if (!data) return code
    }

    throw new Error('Could not generate a unique event code.')
  }

  async function fetchEventChildren(eventId) {
    // Groups / players / holes / scores only depend on the event id, so
    // fetch them in one round-trip batch instead of four serial ones —
    // this runs on every realtime change and every foreground refresh.
    const [groupsRes, playersRes, holesRes, scoresRes] = await Promise.all([
      supabase.from('event_groups').select('*').eq('event_id', eventId).order('group_number'),
      supabase.from('event_players').select('*').eq('event_id', eventId).order('player_order'),
      supabase.from('event_holes').select('*').eq('event_id', eventId).order('hole_number'),
      supabase.from('event_hole_scores').select('*').eq('event_id', eventId).order('hole_number')
    ])

    if (groupsRes.error) throw groupsRes.error
    if (playersRes.error) throw playersRes.error
    if (holesRes.error) throw holesRes.error
    if (scoresRes.error) throw scoresRes.error

    const eventPlayers = playersRes.data || []
    const hydratedGroups = (groupsRes.data || []).map(group => ({
      ...group,
      players: eventPlayers
        .filter(player => player.group_id === group.id)
        .sort((a, b) => Number(a.player_order) - Number(b.player_order))
    }))

    return {
      groups: hydratedGroups,
      holes: holesRes.data || [],
      scores: scoresRes.data || []
    }
  }

  async function fetchEventByCode(code) {
    const { data: event, error: eventError } = await supabase
      .from('events')
      .select('*')
      .eq('event_code', code)
      .maybeSingle()

    if (eventError) throw eventError
    if (!event) return null

    const children = await fetchEventChildren(event.id)
    return { ...event, ...children }
  }

  async function refreshEvent(eventId, setter = setJoinedEvent) {
    if (!eventId) return null

    // Fetch the event row and its children together; previously this made a
    // serial `events`-by-id lookup and then fetchEventByCode re-queried the
    // same `events` row by code before four more serial child queries.
    const [eventRes, children] = await Promise.all([
      supabase.from('events').select('*').eq('id', eventId).single(),
      fetchEventChildren(eventId)
    ])

    if (eventRes.error) throw eventRes.error

    const fullEvent = { ...eventRes.data, ...children }
    setter(fullEvent)
    return fullEvent
  }

  function getEventShareUrl(code) {
    const url = new URL(window.location.origin)
    url.searchParams.set('event', code)
    return url.toString()
  }

  function syncEventUrl(code) {
    if (!code) return

    const url = new URL(window.location.href)
    url.searchParams.delete('round')
    url.searchParams.set('event', code)
    window.history.replaceState({}, '', url)
  }

  function clearEventUrl() {
    const url = new URL(window.location.href)
    url.searchParams.delete('event')
    window.history.replaceState({}, '', url)
  }

  async function shareEvent(code) {
    const shareUrl = getEventShareUrl(code)
    setShareStatus('')

    try {
      if (navigator.share) {
        await navigator.share({
          title: 'THE POT',
          url: shareUrl
        })
        return
      }

      await navigator.clipboard.writeText(shareUrl)
      setShareStatus('Link copied')
    } catch (err) {
      if (err?.name === 'AbortError') return

      try {
        await navigator.clipboard.writeText(shareUrl)
        setShareStatus('Link copied')
      } catch (copyError) {
        console.error(copyError)
        setShareStatus(shareUrl)
      }
    }
  }

  function leaveEvent() {
    clearEventUrl()
    setJoinedEvent(null)
    setJoinedEventGroup(null)
    setCreatedEvent(null)
    setEventSideRound(null)
    setEventWolfResults([])
    setEventSkinsResults([])
    setEventPokerResults([])
    setEventJoinCode('')
    setError('')
    setShareStatus('')
    setScreen('home')
  }

  function openLogin() {
    setError('')
    setScreen('login')
  }

  function openCreateEvent() {
    clearEventUrl()
    setError('')
    setEventName('')
    setEventScoringBasis('nett')
    resetEventGroupEntry()
    setScreen('create-event')
  }

  async function createEvent() {
    setError('')

    const cleanName = eventName.trim()
    if (!cleanName) {
      setError('Enter an event name.')
      return
    }

    setEventLoading(true)
    let insertedEventId = null

    try {
      const organiser = await ensureAnonymousUser()
      const eventCode = await generateUniqueEventCode()

      const { data: event, error: eventError } = await supabase
        .from('events')
        .insert({
          event_code: eventCode,
          name: cleanName,
          scoring_basis: eventScoringBasis,
          organiser_user_id: organiser.id,
          status: 'setup'
        })
        .select()
        .single()

      if (eventError) throw eventError
      insertedEventId = event.id

      const fullEvent = { ...event, groups: [] }
      setCreatedEvent(fullEvent)
      setJoinedEvent(fullEvent)
      syncEventUrl(fullEvent.event_code)
      setScreen('event-created')
    } catch (eventError) {
      console.error(eventError)

      if (insertedEventId) {
        await supabase.from('events').delete().eq('id', insertedEventId)
      }

      setError(eventError.message || 'Could not create the event.')
    } finally {
      setEventLoading(false)
    }
  }

  async function findEvent() {
    setError('')
    const code = eventJoinCode.trim().toUpperCase()

    if (code.length !== 5) {
      setError('Enter the 5-character event code.')
      return
    }

    setEventLoading(true)
    try {
      const scorer = await ensureAnonymousUser()
      const event = await fetchEventByCode(code)
      if (!event) {
        setError('Event not found. Check the code and try again.')
        return
      }

      setJoinedEvent(event)
      syncEventUrl(event.event_code)
      const existingGroup = event.groups.find(group => group.scorer_user_id === scorer.id)
      setJoinedEventGroup(existingGroup || null)
      if (!existingGroup) resetEventGroupEntry()
    } catch (eventError) {
      console.error(eventError)
      setError(eventError.message || 'Could not find the event.')
    } finally {
      setEventLoading(false)
    }
  }

  async function fetchEventSideRound(roundId) {
    if (!roundId) return null

    // All six queries key off roundId alone — run them as one batch rather
    // than three serial requests followed by a batch of three.
    const [
      roundRes,
      playersRes,
      gamesRes,
      wolfResponse,
      skinsResponse,
      pokerResponse
    ] = await Promise.all([
      supabase.from('rounds').select('*').eq('id', roundId).single(),
      supabase.from('players').select('*').eq('round_id', roundId).order('player_order'),
      supabase.from('round_games').select('*').eq('round_id', roundId),
      supabase.from('wolf_results').select('*').eq('round_id', roundId).order('hole'),
      supabase.from('skins_results').select('*').eq('round_id', roundId).order('hole'),
      supabase.from('poker_results').select('*').eq('round_id', roundId).order('hole')
    ])

    if (roundRes.error) throw roundRes.error
    if (playersRes.error) throw playersRes.error
    if (gamesRes.error) throw gamesRes.error
    if (wolfResponse.error) throw wolfResponse.error
    if (skinsResponse.error) throw skinsResponse.error
    if (pokerResponse.error) throw pokerResponse.error

    return {
      ...roundRes.data,
      players: playersRes.data || [],
      games: gamesRes.data || [],
      wolfResults: wolfResponse.data || [],
      skinsResults: skinsResponse.data || [],
      pokerResults: pokerResponse.data || []
    }
  }

  function buildEventGameRows(roundId, playerCount) {
    const rows = []

    if (eventWolfEnabled) {
      rows.push({
        round_id: roundId,
        game_type: 'wolf',
        settings: {
          dollarsPerPoint: Number(eventWolfDollarPoint),
          birdieMultiplier: Number(eventBirdieMultiplier),
          eagleMultiplier: Number(eventEagleMultiplier),
          wolfOrder: makeRandomWolfOrder(playerCount)
        }
      })
    }

    if (eventSkinsEnabled) {
      rows.push({
        round_id: roundId,
        game_type: 'skins',
        settings: {
          mode: eventSkinsMode,
          dollarsPerSkin: Number(eventSkinsDollar),
          carryovers: eventSkinsCarryovers,
          ...(eventSkinsMode === 'team'
            ? {
                teamOneOrders:
                  eventSkinsTeamPairing === '12v34'
                    ? [1, 2]
                    : eventSkinsTeamPairing === '13v24'
                      ? [1, 3]
                      : [1, 4],
                teamTwoOrders:
                  eventSkinsTeamPairing === '12v34'
                    ? [3, 4]
                    : eventSkinsTeamPairing === '13v24'
                      ? [2, 4]
                      : [2, 3]
              }
            : {})
        }
      })
    }

    if (eventPokerEnabled) {
      rows.push({
        round_id: roundId,
        game_type: 'poker',
        settings: {
          fineValue: Number(eventPokerFineValue),
          buyIn: Number(eventPokerBuyIn)
        }
      })
    }

    return rows
  }

  function makeEventRoundPlayerNameMap(eventGroup, sideRound) {
    const map = new Map()

    ;(eventGroup?.players || []).forEach(eventPlayer => {
      const roundPlayer = (sideRound?.players || []).find(
        player =>
          player.id === eventPlayer.round_player_id ||
          Number(player.player_order) === Number(eventPlayer.player_order)
      )

      if (roundPlayer) map.set(eventPlayer.id, roundPlayer)
    })

    return map
  }

  async function enterEventGroup() {
    if (!joinedEvent) return

    setError('')
    const cleanNames = eventEntryPlayerNames
      .slice(0, eventEntryPlayerCount)
      .map(name => name.trim())

    if (cleanNames.length < 2 || cleanNames.some(name => !name)) {
      setError('Enter each golfer in your group.')
      return
    }

    if (eventWolfEnabled && eventEntryPlayerCount === 2) {
      setError('Wolf requires 3 or 4 golfers.')
      return
    }

    if (eventSkinsEnabled && eventSkinsMode === 'team' && eventEntryPlayerCount !== 4) {
      setError('Team Skins requires exactly 4 golfers.')
      return
    }

    setEventLoading(true)
    let insertedGroupId = null
    let insertedRoundId = null

    try {
      const scorer = await ensureAnonymousUser()
      const freshEvent = await fetchEventByCode(joinedEvent.event_code)
      if (!freshEvent) throw new Error('Event not found.')

      const existingGroup = freshEvent.groups.find(group => group.scorer_user_id === scorer.id)
      if (existingGroup) {
        setJoinedEvent(freshEvent)
        setJoinedEventGroup(existingGroup)
        setScreen('event-lobby')
        return
      }

      const roundCode = await generateUniqueRoundCode()

      const { data: linkedRound, error: roundError } = await supabase
        .from('rounds')
        .insert({
          round_code: roundCode,
          starting_hole: 1,
          current_hole: 1,
          status: 'active',
          host_user_id: scorer.id
        })
        .select()
        .single()

      if (roundError) throw roundError
      insertedRoundId = linkedRound.id

      const roundPlayerRows = cleanNames.map((name, index) => ({
        round_id: linkedRound.id,
        name,
        player_order: index + 1,
        profile_id: eventEntryProfileIds[index] || null
      }))

      const { data: linkedPlayers, error: linkedPlayersError } = await supabase
        .from('players')
        .insert(roundPlayerRows)
        .select()

      if (linkedPlayersError) throw linkedPlayersError

      const gameRows = buildEventGameRows(linkedRound.id, cleanNames.length)

      if (gameRows.length > 0) {
        const { error: gamesError } = await supabase
          .from('round_games')
          .insert(gameRows)

        if (gamesError) throw gamesError
      }

      const nextGroupNumber = freshEvent.groups.reduce(
        (highest, group) => Math.max(highest, Number(group.group_number) || 0),
        0
      ) + 1

      const { data: group, error: groupError } = await supabase
        .from('event_groups')
        .insert({
          event_id: freshEvent.id,
          group_number: nextGroupNumber,
          scorer_user_id: scorer.id,
          round_id: linkedRound.id,
          status: 'ready'
        })
        .select()
        .single()

      if (groupError) throw groupError
      insertedGroupId = group.id

      const playerRows = cleanNames.map((displayName, playerIndex) => {
        const linkedPlayer = (linkedPlayers || []).find(
          player => Number(player.player_order) === playerIndex + 1
        )

        return {
          event_id: freshEvent.id,
          group_id: group.id,
          display_name: displayName,
          player_order: playerIndex + 1,
          profile_id: eventEntryProfileIds[playerIndex] || null,
          round_player_id: linkedPlayer?.id || null
        }
      })

      const { error: playersError } = await supabase
        .from('event_players')
        .insert(playerRows)

      if (playersError) throw playersError

      const fullEvent = await refreshEvent(freshEvent.id)
      const enteredGroup = fullEvent.groups.find(item => item.id === group.id)
      setJoinedEventGroup(enteredGroup || group)
      syncEventUrl(fullEvent.event_code)
      setScreen('event-lobby')
    } catch (eventError) {
      console.error(eventError)

      if (insertedGroupId) {
        await supabase.from('event_groups').delete().eq('id', insertedGroupId)
      }

      if (insertedRoundId) {
        await supabase.from('rounds').delete().eq('id', insertedRoundId)
      }

      setError(eventError.message || 'Could not enter your group in the event.')
    } finally {
      setEventLoading(false)
    }
  }

  function openEventLobby(event = createdEvent || joinedEvent) {
    if (!event) return
    setJoinedEvent(event)
    syncEventUrl(event.event_code)
    setError('')
    setScreen('event-lobby')
  }

  function getEventHolePar(event, holeNumber) {
    return Number(
      (event?.holes || []).find(hole => Number(hole.hole_number) === Number(holeNumber))?.par || 4
    )
  }

  function getEventPlayerScore(event, playerId, holeNumber) {
    const row = (event?.scores || []).find(
      score =>
        score.event_player_id === playerId &&
        Number(score.hole_number) === Number(holeNumber)
    )

    return row ? Number(row.score) : ''
  }

  function buildEventLeaderboard(event) {
    if (!event) return []

    const parByHole = new Map(
      (event.holes || []).map(hole => [Number(hole.hole_number), Number(hole.par)])
    )

    const players = (event.groups || []).flatMap(group =>
      (group.players || []).map(player => ({
        ...player,
        group_number: Number(group.group_number)
      }))
    )

    const rows = players.map(player => {
      const playerScores = (event.scores || [])
        .filter(score => score.event_player_id === player.id)
        .sort((a, b) => Number(a.hole_number) - Number(b.hole_number))

      let totalScore = 0
      let totalPar = 0

      playerScores.forEach(score => {
        const holeNumber = Number(score.hole_number)
        const par = parByHole.get(holeNumber) || 4
        totalScore += Number(score.score)
        totalPar += par
      })

      return {
        ...player,
        thru: playerScores.length,
        totalScore,
        totalPar,
        toPar: totalScore - totalPar
      }
    })

    rows.sort((a, b) => {
      if (a.thru === 0 && b.thru > 0) return 1
      if (b.thru === 0 && a.thru > 0) return -1
      if (a.toPar !== b.toPar) return a.toPar - b.toPar
      if (a.thru !== b.thru) return b.thru - a.thru
      if (a.totalScore !== b.totalScore) return a.totalScore - b.totalScore
      return a.display_name.localeCompare(b.display_name)
    })

    let previousScore = null
    let previousPosition = 0

    return rows.map((row, index) => {
      const sameAsPrevious =
        previousScore &&
        row.thru === previousScore.thru &&
        row.toPar === previousScore.toPar &&
        row.totalScore === previousScore.totalScore

      const position = sameAsPrevious ? previousPosition : index + 1
      previousScore = row
      previousPosition = position

      return { ...row, position }
    })
  }

  function formatEventToPar(value, thru) {
    if (!thru) return '—'
    if (value === 0) return 'E'
    return value > 0 ? `+${value}` : `${value}`
  }

  function hydrateEventHoleForm(event, group, holeNumber, sideRound = eventSideRound) {
    const safeHole = Math.min(18, Math.max(1, Number(holeNumber) || 1))
    setEventCurrentHole(safeHole)
    setEventHolePar(getEventHolePar(event, safeHole))

    const nextScores = {}
    ;(group?.players || []).forEach(player => {
      const existing = getEventPlayerScore(event, player.id, safeHole)
      nextScores[player.id] = existing === '' ? '' : String(existing)
    })
    setEventHoleScores(nextScores)

    if (sideRound) {
      const scheduledWolf = getScheduledWolf(
        sideRound,
        safeHole - 1,
        sideRound.wolfResults || eventWolfResults
      )

      setEventWolfPlayerId(scheduledWolf?.id || '')
      setEventWolfPartnerId('')
      setEventPokerSelections(makePokerSelections(sideRound.players || []))
    }
  }

  async function openEventScoring() {
    if (!joinedEvent?.id || !joinedEventGroup?.id) return

    setError('')
    setEventScoreLoading(true)

    try {
      const fullEvent = await refreshEvent(joinedEvent.id)
      const freshGroup = fullEvent.groups.find(group => group.id === joinedEventGroup.id)

      if (!freshGroup) throw new Error('Your event group could not be found.')

      setJoinedEventGroup(freshGroup)

      let sideRound = null
      if (freshGroup.round_id) {
        sideRound = await fetchEventSideRound(freshGroup.round_id)
        setEventSideRound(sideRound)
        setEventWolfResults(sideRound.wolfResults || [])
        setEventSkinsResults(sideRound.skinsResults || [])
        setEventPokerResults(sideRound.pokerResults || [])
      } else {
        setEventSideRound(null)
        setEventWolfResults([])
        setEventSkinsResults([])
        setEventPokerResults([])
      }

      const targetHole = Number(freshGroup.current_hole) || 1
      hydrateEventHoleForm(fullEvent, freshGroup, targetHole, sideRound)
      syncEventUrl(fullEvent.event_code)
      setScreen('event-scoring')
    } catch (eventError) {
      console.error(eventError)
      setError(eventError.message || 'Could not open event scoring.')
    } finally {
      setEventScoreLoading(false)
    }
  }

  function changeEventHoleScore(playerId, delta) {
    setEventHoleScores(current => {
      const raw = current[playerId]
      const base = raw === '' || raw == null ? eventHolePar : Number(raw)
      const next = Math.min(20, Math.max(1, base + delta))
      return { ...current, [playerId]: String(next) }
    })
  }

  function setEventScoreValue(playerId, value) {
    const digits = String(value).replace(/[^0-9]/g, '')
    const next = digits === '' ? '' : String(Math.min(20, Math.max(1, Number(digits))))
    setEventHoleScores(current => ({ ...current, [playerId]: next }))
  }

  async function goToEventHole(nextHole) {
    if (!joinedEvent?.id || !joinedEventGroup?.id) return
    const safeHole = Math.min(18, Math.max(1, Number(nextHole) || 1))

    try {
      const fullEvent = await refreshEvent(joinedEvent.id)
      const freshGroup = fullEvent.groups.find(group => group.id === joinedEventGroup.id)
      if (!freshGroup) return
      setJoinedEventGroup(freshGroup)

      let sideRound = eventSideRound
      if (freshGroup.round_id) {
        sideRound = await fetchEventSideRound(freshGroup.round_id)
        setEventSideRound(sideRound)
        setEventWolfResults(sideRound.wolfResults || [])
        setEventSkinsResults(sideRound.skinsResults || [])
        setEventPokerResults(sideRound.pokerResults || [])
      }

      hydrateEventHoleForm(fullEvent, freshGroup, safeHole, sideRound)
    } catch (eventError) {
      console.error(eventError)
      setError(eventError.message || 'Could not load that hole.')
    }
  }

  function getEventSideGame(gameType) {
    return eventSideRound?.games?.find(game => game.game_type === gameType) || null
  }

  function getEventSideRoundScore(roundPlayerId, scoreRows, playerMap) {
    const eventPlayerId = [...playerMap.entries()].find(
      ([, roundPlayer]) => roundPlayer.id === roundPlayerId
    )?.[0]

    return scoreRows.find(row => row.player.id === eventPlayerId)?.score ?? null
  }

  function getEventWolfOutcome(scoreRows, playerMap, par) {
    if (!eventSideRound || !eventWolfPlayerId) return null

    const wolf = eventSideRound.players.find(player => player.id === eventWolfPlayerId)
    if (!wolf) return null

    const partner = eventWolfPartnerId
      ? eventSideRound.players.find(player => player.id === eventWolfPartnerId)
      : null

    const wolfSideIds = [wolf.id, ...(partner ? [partner.id] : [])]
    const opponents = eventSideRound.players.filter(player => !wolfSideIds.includes(player.id))

    const wolfSideScores = wolfSideIds
      .map(id => getEventSideRoundScore(id, scoreRows, playerMap))
      .filter(value => Number.isFinite(value))

    const opponentScores = opponents
      .map(player => getEventSideRoundScore(player.id, scoreRows, playerMap))
      .filter(value => Number.isFinite(value))

    if (!wolfSideScores.length || !opponentScores.length) return null

    const wolfBest = Math.min(...wolfSideScores)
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
    if (winningBest != null && winningBest <= par - 2) {
      scoreType = 'eagle'
    } else if (winningBest != null && winningBest === par - 1) {
      scoreType = 'birdie'
    }

    const settings = getEventSideGame('wolf')?.settings || {}
    const multiplier =
      result === 'tie'
        ? 1
        : scoreType === 'eagle'
          ? Number(settings.eagleMultiplier || 3)
          : scoreType === 'birdie'
            ? Number(settings.birdieMultiplier || 2)
            : 1

    let stake = 1
    for (let index = eventWolfResults.length - 1; index >= 0; index -= 1) {
      if (eventWolfResults[index].result === 'tie') {
        stake += 1
      } else {
        break
      }
    }

    return {
      round_id: eventSideRound.id,
      hole: eventCurrentHole,
      wolf_player_id: wolf.id,
      partner_player_id: partner?.id || null,
      result,
      stake,
      score_type: scoreType,
      multiplier
    }
  }

  function getEventSkinsOutcome(scoreRows, playerMap) {
    if (!eventSideRound) return null

    const settings = getSkinsSettings(eventSideRound)
    const currentSkinValue = getCurrentSkinsValue(eventSideRound, eventSkinsResults)

    if (settings.mode === 'team') {
      const teams = getSkinsTeams(eventSideRound)
      if (teams.length !== 2) return null

      const teamBest = team => Math.min(
        ...team.players
          .map(player => getEventSideRoundScore(player.id, scoreRows, playerMap))
          .filter(value => Number.isFinite(value))
      )

      const firstBest = teamBest(teams[0])
      const secondBest = teamBest(teams[1])

      if (!Number.isFinite(firstBest) || !Number.isFinite(secondBest)) return null

      const winnerTeam =
        firstBest === secondBest
          ? null
          : firstBest < secondBest
            ? teams[0].id
            : teams[1].id

      return {
        round_id: eventSideRound.id,
        hole: eventCurrentHole,
        winner_player_id: null,
        winner_team: winnerTeam,
        skins_won: winnerTeam
          ? settings.carryovers
            ? currentSkinValue
            : 1
          : 0
      }
    }

    const scoredPlayers = eventSideRound.players
      .map(player => ({
        player,
        score: getEventSideRoundScore(player.id, scoreRows, playerMap)
      }))
      .filter(item => Number.isFinite(item.score))

    if (!scoredPlayers.length) return null

    const lowScore = Math.min(...scoredPlayers.map(item => item.score))
    const winners = scoredPlayers.filter(item => item.score === lowScore)
    const winnerPlayerId = winners.length === 1 ? winners[0].player.id : null

    return {
      round_id: eventSideRound.id,
      hole: eventCurrentHole,
      winner_player_id: winnerPlayerId,
      winner_team: null,
      skins_won: winnerPlayerId
        ? settings.carryovers
          ? currentSkinValue
          : 1
        : 0
    }
  }

  function getEventPokerRows(scoreRows, playerMap, par) {
    if (!eventSideRound) return []

    const previousResults = eventPokerResults.filter(
      result => Number(result.hole) !== Number(eventCurrentHole)
    )

    const cardsAlreadyDealt = previousResults.reduce(
      (total, result) => total + Number(result.cards_earned || 0),
      0
    )

    const playerRows = eventSideRound.players.map(player => {
      const selection = {
        ...(eventPokerSelections[player.id] || makeEmptyPokerSelection())
      }

      const score = getEventSideRoundScore(player.id, scoreRows, playerMap)

      if (joinedEvent?.scoring_basis === 'nett' && Number.isFinite(score)) {
        selection.nettBirdie = score === par - 1
        selection.nettEagle = score === par - 2
        selection.nettAlbatross = score <= par - 3
        selection.wipe = score >= par + 2
      }

      return { player, ...calculatePokerSelection(selection) }
    })

    const { hands } = dealPokerCards(
      `${eventSideRound.id}-${eventSideRound.round_code}`,
      cardsAlreadyDealt,
      playerRows.map(row => row.cards)
    )

    return playerRows.map(({ player, cards, fines, achievements }, index) => ({
      round_id: eventSideRound.id,
      player_id: player.id,
      hole: eventCurrentHole,
      cards_earned: cards,
      fines,
      achievements: {
        events: achievements,
        cards: hands[index]
      }
    }))
  }

  function getEventPotPositions() {
    if (!eventSideRound) return []

    const combined = calculateCombinedPositions(
      eventSideRound,
      eventWolfResults,
      eventSkinsResults,
      eventPokerResults
    )

    return eventSideRound.players.map(player => ({
      player,
      ...(combined[player.id] || {
        wolf: 0,
        skins: 0,
        poker: 0,
        total: 0
      })
    }))
  }


  function getEventWolfStandings() {
    if (!eventSideRound || !getEventSideGame('wolf')) return []

    const totals = calculateWolfPoints(
      eventSideRound,
      eventWolfResults
    )

    return [...eventSideRound.players]
      .map(player => ({
        player,
        points: Number(totals[player.id] || 0)
      }))
      .sort((a, b) => {
        if (a.points !== b.points) return b.points - a.points
        return a.player.name.localeCompare(b.player.name)
      })
  }

  function getEventSkinsStandings() {
    if (!eventSideRound || !getEventSideGame('skins')) return []

    const settings = getSkinsSettings(eventSideRound)
    const totals = calculateSkinsTotals(
      eventSideRound,
      eventSkinsResults
    )

    if (settings.mode === 'team') {
      return getSkinsTeams(eventSideRound)
        .map(team => ({
          id: team.id,
          label: team.label,
          skins: team.players.length
            ? Number(totals[team.players[0].id] || 0)
            : 0
        }))
        .sort((a, b) => b.skins - a.skins)
    }

    return [...eventSideRound.players]
      .map(player => ({
        id: player.id,
        label: player.name,
        skins: Number(totals[player.id] || 0)
      }))
      .sort((a, b) => {
        if (a.skins !== b.skins) return b.skins - a.skins
        return a.label.localeCompare(b.label)
      })
  }

  function getEventPokerStandings() {
    if (!eventSideRound || !getEventSideGame('poker')) return []

    const totals = calculatePokerTotals(
      eventSideRound,
      eventPokerResults
    )

    const hands = calculatePokerHands(
      eventSideRound,
      eventPokerResults
    )

    const rows = eventSideRound.players.map(player => {
      const cards = hands[player.id] || []
      const hand = getBestDisplayPokerHand(cards)
      const total = totals[player.id] || {
        cards: 0,
        fines: 0
      }

      return {
        player,
        cards,
        hand,
        fines: Number(total.fines || 0)
      }
    })

    rows.sort((a, b) => {
      if (a.hand && b.hand) {
        const comparison = comparePokerHands(
          a.hand,
          b.hand
        )

        if (comparison !== 0) return -comparison
      } else if (a.hand && !b.hand) {
        return -1
      } else if (!a.hand && b.hand) {
        return 1
      }

      if (a.cards.length !== b.cards.length) {
        return b.cards.length - a.cards.length
      }

      if (a.fines !== b.fines) {
        return a.fines - b.fines
      }

      return a.player.name.localeCompare(b.player.name)
    })

    let previous = null
    let previousRank = 0

    return rows.map((row, index) => {
      let tied = false

      if (previous) {
        if (row.hand && previous.hand) {
          tied =
            comparePokerHands(
              row.hand,
              previous.hand
            ) === 0
        } else {
          tied =
            !row.hand &&
            !previous.hand &&
            row.cards.length === previous.cards.length
        }
      }

      const rank = tied
        ? previousRank
        : index + 1

      previous = row
      previousRank = rank

      return {
        ...row,
        rank
      }
    })
  }

  async function saveEventHole() {
    if (!joinedEvent?.id || !joinedEventGroup?.id || holeSaveInFlight.current) return

    setError('')
    const players = joinedEventGroup.players || []
    const defaultPar = Number(eventHolePar)
    const scoreRows = players.map(player => {
      const raw = eventHoleScores[player.id]
      // An untouched field shows par as a placeholder — treat that as a par score.
      const score = raw === '' || raw == null ? defaultPar : Number(raw)
      return { player, score }
    })

    if (scoreRows.some(row => !Number.isInteger(row.score) || row.score < 1 || row.score > 20)) {
      setError('Enter a score for every golfer before saving the hole.')
      return
    }

    holeSaveInFlight.current = true
    setEventScoreLoading(true)

    try {
      const scorer = await ensureAnonymousUser()

      if (joinedEventGroup.scorer_user_id !== scorer.id) {
        throw new Error('Only this group’s scorer can save these scores.')
      }

      const existingHole = (joinedEvent.holes || []).find(
        hole => Number(hole.hole_number) === Number(eventCurrentHole)
      )

      if (!existingHole) {
        const { error: holeError } = await supabase
          .from('event_holes')
          .insert({
            event_id: joinedEvent.id,
            hole_number: eventCurrentHole,
            par: Number(eventHolePar)
          })

        if (holeError && holeError.code !== '23505') throw holeError
      }

      const rows = scoreRows.map(({ player, score }) => ({
        event_id: joinedEvent.id,
        group_id: joinedEventGroup.id,
        event_player_id: player.id,
        hole_number: eventCurrentHole,
        score
      }))

      const { error: scoresError } = await supabase
        .from('event_hole_scores')
        .upsert(rows, { onConflict: 'event_player_id,hole_number' })

      if (scoresError) throw scoresError

      if (eventSideRound) {
        const playerMap = makeEventRoundPlayerNameMap(joinedEventGroup, eventSideRound)

        // Each side game is upserted on its unique key, so re-saving a hole
        // (a retry after lost signal, a double tap, or an edit) replaces the
        // hole's rows instead of hitting a duplicate error. A hole with no
        // result for a game has any older row cleared.
        const writeSideGame = async (table, rows, onConflict) => {
          if (!rows.length) {
            const { error } = await supabase
              .from(table)
              .delete()
              .eq('round_id', eventSideRound.id)
              .eq('hole', eventCurrentHole)

            if (error) throw error
            return
          }

          const { error } = await supabase
            .from(table)
            .upsert(rows, { onConflict })

          if (error) throw error
        }

        if (getEventSideGame('wolf')) {
          const wolfRow = getEventWolfOutcome(scoreRows, playerMap, Number(eventHolePar))
          await writeSideGame('wolf_results', wolfRow ? [wolfRow] : [], 'round_id,hole')
        }

        if (getEventSideGame('skins')) {
          const skinsRow = getEventSkinsOutcome(scoreRows, playerMap)
          await writeSideGame('skins_results', skinsRow ? [skinsRow] : [], 'round_id,hole')
        }

        if (getEventSideGame('poker')) {
          const pokerRows = getEventPokerRows(scoreRows, playerMap, Number(eventHolePar))
          await writeSideGame('poker_results', pokerRows, 'round_id,player_id,hole')
        }
      }

      const savedProgress = Number(joinedEventGroup.current_hole) || 1
      const candidateNextHole = eventCurrentHole >= 18 ? 18 : eventCurrentHole + 1
      const furthestHole = Math.max(savedProgress, candidateNextHole)
      const wasCompleted = joinedEventGroup.status === 'completed'
      const nowCompleted = wasCompleted || eventCurrentHole >= 18
      const wasEditingEarlierHole = eventCurrentHole < savedProgress

      const { error: groupError } = await supabase
        .from('event_groups')
        .update({
          current_hole: furthestHole,
          status: nowCompleted ? 'completed' : 'active'
        })
        .eq('id', joinedEventGroup.id)

      if (groupError) throw groupError

      if (eventSideRound) {
        await supabase
          .from('rounds')
          .update({
            current_hole: furthestHole,
            status: nowCompleted ? 'completed' : 'active'
          })
          .eq('id', eventSideRound.id)
      }

      const fullEvent = await refreshEvent(joinedEvent.id)
      const freshGroup = fullEvent.groups.find(group => group.id === joinedEventGroup.id)
      setJoinedEventGroup(freshGroup)

      let refreshedSideRound = eventSideRound

      if (freshGroup?.round_id) {
        refreshedSideRound = await fetchEventSideRound(freshGroup.round_id)
        setEventSideRound(refreshedSideRound)
        setEventWolfResults(refreshedSideRound.wolfResults || [])
        setEventSkinsResults(refreshedSideRound.skinsResults || [])
        setEventPokerResults(refreshedSideRound.pokerResults || [])
      }

      if (nowCompleted && !wasEditingEarlierHole && eventCurrentHole >= 18) {
        setScreen('event-live')
      } else {
        const returnHole = wasEditingEarlierHole
          ? savedProgress
          : candidateNextHole

        hydrateEventHoleForm(fullEvent, freshGroup, returnHole, refreshedSideRound)

        window.requestAnimationFrame(() => {
          window.scrollTo({
            top: 0,
            behavior: 'smooth'
          })
        })
      }
    } catch (eventError) {
      console.error(eventError)
      setError(describeHoleSaveError(eventError))
    } finally {
      holeSaveInFlight.current = false
      setEventScoreLoading(false)
    }
  }

  async function openEventLive() {
    if (!joinedEvent?.id) return
    setError('')
    setEventLoading(true)

    try {
      const fullEvent = await refreshEvent(joinedEvent.id)
      setJoinedEvent(fullEvent)
      syncEventUrl(fullEvent.event_code)
      setScreen('event-live')
    } catch (eventError) {
      console.error(eventError)
      setError(eventError.message || 'Could not open the live leaderboard.')
    } finally {
      setEventLoading(false)
    }
  }

  function openCreateRound() {
    setError('')

    if (userProfile?.display_name && !players.slice(0, playerCount).some(name => name.trim())) {
      const next = [...players]
      next[0] = userProfile.display_name
      setPlayers(next)
      const nextIds = [...playerProfileIds]
      nextIds[0] = userProfile.id
      setPlayerProfileIds(nextIds)
    }

    setScreen('create')
  }

  async function loadSignedInProfile(user) {
    if (!user) {
      setAuthUser(null)
      setUserProfile(null)
      setSavedGolfers([])
      setSavedGroups([])
      setGolfGroups([])
      return null
    }

    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('id, display_name, golfer_code, created_at, updated_at')
      .eq('id', user.id)
      .maybeSingle()

    setAuthUser(user)
    setUserProfile(profileError ? undefined : profile || null)
    if (profileError) throw profileError

    if (profile?.display_name) {
      setProfileName(profile.display_name)
      await Promise.all([
        loadSavedGolfers(user.id),
        loadSavedGroups(user.id),
        loadGolfGroups(user.id)
      ])
    } else {
      setSavedGolfers([])
      setSavedGroups([])
      setGolfGroups([])
    }

    return profile || null
  }

  async function reloadAccount() {
    const { data, error: sessionError } = await supabase.auth.getSession()
    if (sessionError) throw sessionError
    await loadSignedInProfile(data.session?.user || null)
  }

  const loginActions = {
    sendCode: login.sendCode,
    reload: reloadAccount,
    async verifyCode(sent, code) {
      setPendingName(await login.verifyCode(sent, code, userProfile?.display_name))
      await reloadAccount()
    },
    async joinProfile() {
      await login.joinProfile()
      setPendingName(null)
      await reloadAccount()
    },
    async undoLogin() {
      await login.undoLogin()
      setPendingName(null)
      await reloadAccount()
    },
    async saveName(name) {
      if (!name.trim()) throw new Error('Enter the name you want your playing partners to see.')
      await storeProfileName(name.trim())
    }
  }

  async function logOut() {
    if (localStorage.getItem(HOST_SESSION_KEY)) {
      setError('Finish or leave the round you’re scoring first.')
      return
    }
    if (!window.confirm('Log out? Your profile stays safe. Log in with the same email to get it back.')) return
    await leaveAccount(login.logOut)
  }

  async function deleteProfile() {
    if (!window.confirm(
      `Delete your profile? This removes your profile, your saved golfers and your saved groups${loggedIn ? ', and the email you log in with,' : ''} from THE POT. It can’t be undone.`
    )) return
    await leaveAccount(login.deleteAccount)
  }

  async function leaveAccount(leave) {
    setAuthLoading(true)
    setError('')
    try {
      await leave()
      await loadSignedInProfile(null)
      setProfileName('')
      setNameOnly(false)
      setOpening('login')
      setScreen('home')
    } catch (err) {
      console.error(err)
      setError(err.message || 'Something went wrong.')
    } finally {
      setAuthLoading(false)
    }
  }

  function skipLogin() {
    login.skipLogin().catch(console.error)
    setOpening('home')
  }

  useEffect(() => {
    if (opening !== 'checking') return
    let cancelled = false
    login
      .opensOnLogin()
      .catch(() => false)
      .then(asks => !cancelled && setOpening(asks ? 'login' : 'home'))
    return () => {
      cancelled = true
    }
  }, [opening])

  useEffect(() => {
    let cancelled = false

    async function initialiseAccount() {
      try {
        const waiting = await login.pendingMove()
        if (cancelled) return
        setPendingName(waiting)
        const { data, error: sessionError } = await supabase.auth.getSession()
        if (sessionError) throw sessionError
        if (cancelled) return
        await loadSignedInProfile(data.session?.user || null)
      } catch (accountError) {
        console.error('Could not restore THE POT profile:', accountError)
      }
    }

    initialiseAccount()

    const { data: authListener } = supabase.auth.onAuthStateChange(
      (_event, session) => {
        if (cancelled) return

        window.setTimeout(() => {
          loadSignedInProfile(session?.user || null).catch(accountError => {
            console.error('Could not refresh THE POT profile:', accountError)
          })
        }, 0)
      }
    )

    return () => {
      cancelled = true
      authListener.subscription.unsubscribe()
    }
  }, [])

  async function storeProfileName(displayName) {
    const profileUser = authUser || await ensureAnonymousUser()
    setAuthUser(profileUser)

    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .upsert(
        {
          id: profileUser.id,
          display_name: displayName,
          updated_at: new Date().toISOString()
        },
        { onConflict: 'id' }
      )
      .select('id, display_name, golfer_code, created_at, updated_at')
      .single()

    if (profileError) throw profileError

    setUserProfile(profile)
    await Promise.all([
      loadSavedGolfers(profileUser.id),
      loadSavedGroups(profileUser.id),
      loadGolfGroups(profileUser.id)
    ])
  }

  async function saveProfile() {
    const displayName = profileName.trim()

    if (!displayName) {
      setError('Enter the name you want your playing partners to see.')
      return
    }

    setAuthLoading(true)
    setError('')

    try {
      await storeProfileName(displayName)
      setScreen('profile')
    } catch (profileError) {
      console.error(profileError)
      setError(profileError.message || 'Could not save your profile.')
    } finally {
      setAuthLoading(false)
    }
  }

  useEffect(() => {
    let cancelled = false

    async function recoverHostRound() {
      const rawSession = localStorage.getItem(HOST_SESSION_KEY)

      if (!rawSession) {
        if (!cancelled) setRecoveringHost(false)
        return
      }

      try {
        const hostUser = await ensureAnonymousUser()
        const session = JSON.parse(rawSession)

        if (!session?.roundId || !session?.hostToken) {
          localStorage.removeItem(HOST_SESSION_KEY)
          if (!cancelled) setRecoveringHost(false)
          return
        }

        const { data: round, error: roundError } = await supabase
          .from('rounds')
          .select('*')
          .eq('id', session.roundId)
          .eq('host_token', session.hostToken)
          .eq('host_user_id', hostUser.id)
          .maybeSingle()

        if (roundError) throw roundError

        if (!round) {
          localStorage.removeItem(HOST_SESSION_KEY)
          if (!cancelled) setRecoveringHost(false)
          return
        }

        const [
          playersResponse,
          gamesResponse,
          wolfResponse,
          skinsResponse,
          pokerResponse,
          holeScoresResponse,
          matchplayResponse
        ] = await Promise.all([
          supabase
            .from('players')
            .select('*')
            .eq('round_id', round.id)
            .order('player_order'),
          supabase
            .from('round_games')
            .select('*')
            .eq('round_id', round.id),
          supabase
            .from('wolf_results')
            .select('*')
            .eq('round_id', round.id)
            .order('created_at', { ascending: true }),
          supabase
            .from('skins_results')
            .select('*')
            .eq('round_id', round.id)
            .order('created_at', { ascending: true }),
          supabase
            .from('poker_results')
            .select('*')
            .eq('round_id', round.id)
            .order('created_at', { ascending: true }),
          supabase
            .from('round_hole_scores')
            .select('*')
            .eq('round_id', round.id),
          supabase
            .from('matchplay_results')
            .select('*')
            .eq('round_id', round.id)
            .order('hole', { ascending: true })
        ])

        const firstError = [
          playersResponse.error,
          gamesResponse.error,
          wolfResponse.error,
          skinsResponse.error,
          pokerResponse.error,
          holeScoresResponse.error,
          matchplayResponse.error
        ].find(Boolean)

        if (firstError) throw firstError
        if (cancelled) return

        const roundHoleScores = holeScoresResponse.data || []

        const recoveredRound = {
          ...round,
          players: playersResponse.data || [],
          games: gamesResponse.data || [],
          scores: roundHoleScores
        }

        const sequence = buildHoleSequence(round.starting_hole)

        let holeIndex = sequence.findIndex(
          hole => Number(hole) === Number(round.current_hole)
        )

        if (holeIndex < 0) holeIndex = 0
        if (round.status === 'completed') holeIndex = 18

        setActiveRound({
          ...recoveredRound,
          holeSequence: sequence,
          holeIndex
        })

        setCreatedRound(recoveredRound)
        setWolfResults(wolfResponse.data || [])
        setSkinsResults(skinsResponse.data || [])
        setPokerResults(pokerResponse.data || [])
        setMatchplayResults(matchplayResponse.data || [])

        if (round.status !== 'completed') {
          const scheduledWolf = getScheduledWolf(
            recoveredRound,
            holeIndex,
            wolfResponse.data || []
          )

          setWolfPlayerId(scheduledWolf?.id || '')
          resetHoleInputs(
            recoveredRound.players,
            roundHoleScores,
            sequence[holeIndex]
          )
        }

        setScreen('round')
      } catch (err) {
        console.error('Host recovery failed:', err)
        localStorage.removeItem(HOST_SESSION_KEY)
      } finally {
        if (!cancelled) setRecoveringHost(false)
      }
    }

    recoverHostRound()

    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (recoveringHost || screen !== 'home') return

    const params = new URLSearchParams(window.location.search)
    const code = (params.get('round') || '').trim().toUpperCase()

    if (!/^[A-Z0-9]{4}$/.test(code)) return

    let cancelled = false

    async function openSharedRound() {
      setError('')
      setLoading(true)

      try {
        const round = await fetchRoundByCode(code)

        if (cancelled) return

        if (!round) {
          setJoinCode(code)
          setError('Round not found.')
          setScreen('join')
          return
        }

        setJoinedRound(round)
        await openLiveViewer(round)
      } catch (err) {
        if (cancelled) return
        console.error(err)
        setJoinCode(code)
        setError(err.message || 'Could not open the shared round.')
        setScreen('join')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    openSharedRound()

    return () => {
      cancelled = true
    }
  }, [recoveringHost])

  useEffect(() => {
    if (recoveringHost || screen !== 'home') return

    const params = new URLSearchParams(window.location.search)
    const code = (params.get('event') || '').trim().toUpperCase()

    if (!/^[A-Z0-9]{5}$/.test(code)) return

    let cancelled = false

    async function openSharedEvent() {
      setError('')
      setEventLoading(true)

      try {
        const user = await ensureAnonymousUser()
        const event = await fetchEventByCode(code)

        if (cancelled) return

        if (!event) {
          setEventJoinCode(code)
          setError('Event not found.')
          setScreen('join-event')
          return
        }

        const ownGroup = event.groups.find(group => group.scorer_user_id === user.id) || null
        const isOrganiser = event.organiser_user_id === user.id

        setEventJoinCode(code)
        setJoinedEvent(event)
        setJoinedEventGroup(ownGroup)

        if (ownGroup || isOrganiser) {
          setScreen('event-lobby')
        } else {
          setScreen('event-live')
        }
      } catch (eventError) {
        if (cancelled) return

        console.error(eventError)
        setEventJoinCode(code)
        setError(eventError.message || 'Could not open the shared event.')
        setScreen('join-event')
      } finally {
        if (!cancelled) setEventLoading(false)
      }
    }

    openSharedEvent()

    return () => {
      cancelled = true
    }
  }, [recoveringHost])

  useEffect(() => {
  if (screen !== 'live-viewer' || !joinedRound?.id) {
    return
  }

  const roundId = joinedRound.id

  const channel = supabase
    .channel(`live-round-${roundId}`)

    // Re-saving a hole updates its result rows in place, so swap in the
    // updated row (matched by id) as well as watching for new ones below.
    .on(
      'postgres_changes',
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'wolf_results',
        filter: `round_id=eq.${roundId}`
      },
      payload => {
        setViewerWolfResults(current => [
          ...current.filter(result => result.id !== payload.new.id),
          payload.new
        ].sort((a, b) => Number(a.hole) - Number(b.hole)))
      }
    )
    .on(
      'postgres_changes',
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'skins_results',
        filter: `round_id=eq.${roundId}`
      },
      payload => {
        setViewerSkinsResults(current => [
          ...current.filter(result => result.id !== payload.new.id),
          payload.new
        ].sort((a, b) => Number(a.hole) - Number(b.hole)))
      }
    )
    .on(
      'postgres_changes',
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'poker_results',
        filter: `round_id=eq.${roundId}`
      },
      payload => {
        setViewerPokerResults(current => [
          ...current.filter(result => result.id !== payload.new.id),
          payload.new
        ].sort((a, b) => Number(a.hole) - Number(b.hole)))
      }
    )
    .on(
      'postgres_changes',
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'matchplay_results',
        filter: `round_id=eq.${roundId}`
      },
      payload => {
        setViewerMatchplayResults(current => [
          ...current.filter(result => result.id !== payload.new.id),
          payload.new
        ].sort((a, b) => Number(a.hole) - Number(b.hole)))
      }
    )

    // Watch the round itself:
    // current hole, completed status, etc.
    .on(
      'postgres_changes',
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'rounds',
        filter: `id=eq.${roundId}`
      },
      payload => {
        setJoinedRound(current => {
          if (!current) return current

          return {
            ...current,
            ...payload.new
          }
        })
      }
    )

    // Watch new Wolf results.
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'wolf_results',
        filter: `round_id=eq.${roundId}`
      },
      payload => {
        setViewerWolfResults(current => {
          const alreadyExists = current.some(
            result => result.id === payload.new.id
          )

          if (alreadyExists) {
            return current
          }

          return [...current, payload.new]
        })
      }
    )

    // Watch Wolf results being removed by Undo Last Hole.
    // DELETE events are intentionally unfiltered; the old row always includes
    // its primary key, so we only remove it if this viewer already has it.
    .on(
      'postgres_changes',
      {
        event: 'DELETE',
        schema: 'public',
        table: 'wolf_results'
      },
      payload => {
        setViewerWolfResults(current =>
          current.filter(result => result.id !== payload.old.id)
        )
      }
    )

    // Watch new Skins results.
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'skins_results',
        filter: `round_id=eq.${roundId}`
      },
      payload => {
        setViewerSkinsResults(current => {
          const alreadyExists = current.some(
            result => result.id === payload.new.id
          )

          if (alreadyExists) return current

          return [...current, payload.new]
        })
      }
    )

    // Watch Skins results being removed by Undo Last Hole.
    .on(
      'postgres_changes',
      {
        event: 'DELETE',
        schema: 'public',
        table: 'skins_results'
      },
      payload => {
        setViewerSkinsResults(current =>
          current.filter(result => result.id !== payload.old.id)
        )
      }
    )

    // Watch new 3-Putt Poker results.
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'poker_results',
        filter: `round_id=eq.${roundId}`
      },
      payload => {
        setViewerPokerResults(current => {
          const alreadyExists = current.some(
            result => result.id === payload.new.id
          )

          if (alreadyExists) return current

          return [...current, payload.new]
        })
      }
    )

    // Watch Poker results being removed by Undo Last Hole.
    .on(
      'postgres_changes',
      {
        event: 'DELETE',
        schema: 'public',
        table: 'poker_results'
      },
      payload => {
        setViewerPokerResults(current =>
          current.filter(result => result.id !== payload.old.id)
        )
      }
    )

    // Watch new Team Matchplay results.
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'matchplay_results',
        filter: `round_id=eq.${roundId}`
      },
      payload => {
        setViewerMatchplayResults(current => {
          if (current.some(result => result.id === payload.new.id)) return current
          return [...current, payload.new]
        })
      }
    )

    // Watch Matchplay results being removed by Undo Last Hole.
    .on(
      'postgres_changes',
      {
        event: 'DELETE',
        schema: 'public',
        table: 'matchplay_results'
      },
      payload => {
        setViewerMatchplayResults(current =>
          current.filter(result => result.id !== payload.old.id)
        )
      }
    )

    .subscribe()

  return () => {
    supabase.removeChannel(channel)
  }
}, [screen, joinedRound?.id])

  function updatePlayer(index, value) {
    const next = [...players]
    next[index] = value
    setPlayers(next)

    const nextIds = [...playerProfileIds]
    nextIds[index] = null
    setPlayerProfileIds(nextIds)
  }

  function updatePokerSelection(playerId, field) {
    setPokerSelections(current => {
      const existing = current[playerId] || makeEmptyPokerSelection()
      const nextValue = !existing[field]

      const updated = {
        ...existing,
        [field]: nextValue
      }

      if (field === 'threePutt' && nextValue) {
        updated.fourPutt = false
      }

      if (field === 'fourPutt' && nextValue) {
        updated.threePutt = false
      }

      return {
        ...current,
        [playerId]: updated
      }
    })
  }

  // --- Single-group hole score entry -------------------------------------
  function changeHoleScore(playerId, delta) {
    setHoleScores(current => {
      const raw = current[playerId]
      const base = raw === '' || raw == null ? holePar : Number(raw)
      const next = Math.min(20, Math.max(1, base + delta))
      return { ...current, [playerId]: String(next) }
    })
  }

  function setHoleScoreValue(playerId, value) {
    const digits = String(value).replace(/[^0-9]/g, '')
    const next = digits === '' ? '' : String(Math.min(20, Math.max(1, Number(digits))))
    setHoleScores(current => ({ ...current, [playerId]: next }))
  }

  // Pull the saved gross scores (if any) for one hole out of a
  // round_hole_scores array, so a re-opened / recovered hole pre-fills.
  function readRoundHole(scoreRows, hole) {
    const rows = (scoreRows || []).filter(row => Number(row.hole) === Number(hole))
    const scores = {}
    rows.forEach(row => {
      scores[row.player_id] = row.score == null ? '' : String(row.score)
    })
    const par = rows.find(row => row.par)?.par
    return { scores, par: par ? Number(par) : 4 }
  }

  // Reset the current-hole inputs. Everything but the scores, par, Wolf
  // partner and the manual poker toggles is derived on save.
  function resetHoleInputs(players, savedRows, hole) {
    const { scores, par } = readRoundHole(savedRows, hole)
    setHoleScores(scores)
    setHolePar(par)
    setPartnerPlayerId('')
    setPokerSelections(makePokerSelections(players || []))
  }

  function leaveRound() {
    const shouldLeave = window.confirm(
      'Leave this round on this device? The round will remain saved, but this device will stop automatically restoring it.'
    )

    if (!shouldLeave) return

    localStorage.removeItem(HOST_SESSION_KEY)

    setEditHoleIndex(null)
    setCodeBannerOpen(false)
    setStandingsOpen(false)
    setActiveRound(null)
    setCreatedRound(null)
    setJoinedRound(null)

    setWolfResults([])
    setSkinsResults([])
    setPokerResults([])
    setMatchplayResults([])

    setViewerWolfResults([])
    setViewerSkinsResults([])
    setViewerPokerResults([])
    setViewerMatchplayResults([])

    setWolfPlayerId('')
    setPartnerPlayerId('')
    setPokerSelections({})
    setHoleScores({})
    setHolePar(4)

    setJoinCode('')
    setError('')
    setScreen('home')

    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  function leaveViewerRound() {
    const shouldLeave = window.confirm(
      'Leave this round? You can rejoin at any time using the round code.'
    )

    if (!shouldLeave) return

    setJoinedRound(null)
    setViewerWolfResults([])
    setViewerSkinsResults([])
    setViewerPokerResults([])
    setViewerMatchplayResults([])
    setJoinCode('')
    setError('')

    const cleanUrl = new URL(window.location.href)
    cleanUrl.searchParams.delete('round')
    window.history.replaceState({}, '', cleanUrl.toString())

    setScreen('home')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  async function saveHole() {
  if (!activeRound || holeSaveInFlight.current) return

  holeSaveInFlight.current = true
  setError('')
  setLoading(true)

  try {
    const currentHole =
      activeRound.holeSequence[activeRound.holeIndex]

    const hasWolf = activeRound.games.some(
      game => game.game_type === 'wolf'
    )

    const hasSkins = activeRound.games.some(
      game => game.game_type === 'skins'
    )

    const hasPoker = activeRound.games.some(
      game => game.game_type === 'poker'
    )

    const hasMatchplay = activeRound.games.some(
      game => game.game_type === 'matchplay'
    )

    /*
      -------------------------
      NETT SCORES + DERIVED OUTCOMES
      A blank field counts as par. Wolf result / winning-score type, the
      Skins winner and the poker nett birdie·eagle·albatross pickups are all
      derived from these scores — there are no manual overrides.
      -------------------------
    */

    const par = Number(holePar) || 4

    const scoreByPlayerId = {}
    activeRound.players.forEach(player => {
      const raw = holeScores[player.id]
      scoreByPlayerId[player.id] =
        raw === '' || raw == null ? par : Number(raw)
    })

    const badScore = activeRound.players.find(player => {
      const value = scoreByPlayerId[player.id]
      return !Number.isInteger(value) || value < 1 || value > 20
    })

    if (badScore) {
      setError('Enter a score between 1 and 20 for every golfer before locking the hole.')
      setLoading(false)
      return
    }

    const derivedWolf = deriveWolfOutcome({
      players: activeRound.players,
      wolfPlayerId,
      partnerPlayerId,
      scoreByPlayerId,
      par
    })

    const derivedSkinsWinnerId = deriveSkinsWinnerId({
      players: activeRound.players,
      mode: getSkinsSettings(activeRound).mode,
      teams: getSkinsTeams(activeRound),
      scoreByPlayerId
    })

    const effectiveWolfResult = derivedWolf?.result ?? 'tie'
    const effectiveScoreType = derivedWolf?.scoreType ?? 'normal'
    const effectiveSkinsWinnerId = derivedSkinsWinnerId ?? ''

    const savedScoreRows = activeRound.players.map(player => ({
      round_id: activeRound.id,
      player_id: player.id,
      hole: currentHole,
      score: scoreByPlayerId[player.id],
      par
    }))

    // Results already saved for this hole (from an earlier attempt that
    // failed part-way, or loaded after a reload) are replaced, not added to,
    // so leave them out of the carry-over and card counts.
    const isOtherHole = result =>
      Number(result.hole) !== Number(currentHole)
    const priorWolfResults = wolfResults.filter(isOtherHole)
    const priorSkinsResults = skinsResults.filter(isOtherHole)
    const priorPokerResults = pokerResults.filter(isOtherHole)

    // Work out the poker rows before writing anything, so nothing is
    // half-saved if this step fails.
    let pokerRows = []

    if (hasPoker) {
      const pokerPlayers = activeRound.players.map(player => {
        // Manual toggles (1-putt / chip-in / 3-putt / 4-putt) as the scorer
        // set them, with the nett birdie·eagle·albatross pickups and a wipe
        // (nett double bogey or worse) filled in from the score against par.
        const selection = {
          ...(pokerSelections[player.id] || makeEmptyPokerSelection()),
          ...nettPokerFlagsFromScore(scoreByPlayerId[player.id], par)
        }

        return { player, ...calculatePokerSelection(selection) }
      })

      const cardsAlreadyDealt = priorPokerResults.reduce(
        (total, result) => total + Number(result.cards_earned || 0),
        0
      )

      // Reshuffles a fresh deck if the 52 cards run out.
      const { hands } = dealPokerCards(
        `${activeRound.id}-${activeRound.round_code}`,
        cardsAlreadyDealt,
        pokerPlayers.map(row => row.cards)
      )

      pokerRows = pokerPlayers.map(
        ({ player, cards, fines, achievements }, index) => ({
          round_id: activeRound.id,
          player_id: player.id,
          hole: currentHole,
          cards_earned: cards,
          fines,
          achievements: {
            events: achievements,
            cards: hands[index]
          }
        })
      )
    }

    // Every write for this hole is started here and sent at once (one round
    // trip on a weak signal, not one per game), then awaited together below.
    const scoresRequest = supabase
      .from('round_hole_scores')
      .upsert(savedScoreRows, { onConflict: 'player_id,hole' })
      .select()
    let wolfRequest = null
    let skinsRequest = null
    let pokerRequest = null
    let matchplayRequest = null

    /*
      -------------------------
      WOLF
      -------------------------
    */

    let newWolfResult = null

    if (hasWolf) {
      const wolfSettings =
        activeRound.games.find(
          game => game.game_type === 'wolf'
        )?.settings || {}

      let multiplier = 1

      if (effectiveScoreType === 'birdie') {
        multiplier = Number(
          wolfSettings.birdieMultiplier || 2
        )
      }

      if (effectiveScoreType === 'eagle') {
        multiplier = Number(
          wolfSettings.eagleMultiplier || 3
        )
      }

      let stake = 1

      for (
        let i = priorWolfResults.length - 1;
        i >= 0;
        i--
      ) {
        if (priorWolfResults[i].result === 'tie') {
          stake += 1
        } else {
          break
        }
      }

      const wolfRow = {
        round_id: activeRound.id,
        hole: currentHole,
        wolf_player_id: wolfPlayerId,
        partner_player_id:
          partnerPlayerId || null,
        result: effectiveWolfResult,
        stake,
        score_type: effectiveScoreType,
        multiplier:
          effectiveWolfResult === 'tie'
            ? 1
            : multiplier
      }

      // Upsert on the table's one-row-per-hole key, so saving the same hole
      // again (a retry after lost signal, a double tap, or two saves racing)
      // replaces the row instead of hitting a duplicate error.
      wolfRequest = supabase
        .from('wolf_results')
        .upsert(wolfRow, { onConflict: 'round_id,hole' })
        .select()
        .single()
    }

    /*
      -------------------------
      SKINS
      -------------------------
    */

    let newSkinsResult = null

    if (hasSkins) {
      const skinsSettings =
        getSkinsSettings(activeRound)

      const currentSkinValue =
        getCurrentSkinsValue(
          activeRound,
          priorSkinsResults
        )

      const isTeamSkins = skinsSettings.mode === 'team'
      const isTie = effectiveSkinsWinnerId === ''

      const skinsWon = isTie
        ? 0
        : skinsSettings.carryovers
          ? currentSkinValue
          : 1

      const skinsRow = {
        round_id: activeRound.id,
        hole: currentHole,
        winner_player_id: !isTeamSkins && effectiveSkinsWinnerId ? effectiveSkinsWinnerId : null,
        winner_team: isTeamSkins && effectiveSkinsWinnerId ? effectiveSkinsWinnerId : null,
        skins_won: skinsWon
      }

      skinsRequest = supabase
        .from('skins_results')
        .upsert(skinsRow, { onConflict: 'round_id,hole' })
        .select()
        .single()
    }

    /*
      -------------------------
      3-PUTT POKER
      -------------------------
    */

    let newPokerResults = []

    if (hasPoker) {
      // The cards are dealt from a seeded shoe using only the other holes'
      // card counts, so a retry deals this hole exactly the same cards.
      pokerRequest = supabase
        .from('poker_results')
        .upsert(pokerRows, { onConflict: 'round_id,player_id,hole' })
        .select()
    }

    /*
      -------------------------
      TEAM MATCHPLAY (deciding lunch)
      Best-ball team score per hole. Rows stop once the match is closed
      out; the money pot / season are not affected.
      -------------------------
    */

    let newMatchplayResult = null

    if (hasMatchplay && !matchplayResults.some(row => row.decided)) {
      const teams = getMatchplayTeams(activeRound)
      const holeOutcome = deriveMatchplayHole(teams, scoreByPlayerId)

      if (holeOutcome) {
        const priorRow = inPlayOrder(activeRound, matchplayResults).at(-1)

        const state = nextMatchplayState(
          priorRow,
          holeOutcome.holeWinner,
          matchplayResults.length
        )

        matchplayRequest = supabase
          .from('matchplay_results')
          .upsert(
            {
              round_id: activeRound.id,
              hole: currentHole,
              hole_winner: holeOutcome.holeWinner,
              team_one_score: holeOutcome.teamOneScore,
              team_two_score: holeOutcome.teamTwoScore,
              lead_team: state.leadTeam,
              lead_amount: state.leadAmount,
              decided: state.decided
            },
            { onConflict: 'round_id,hole' }
          )
          .select()
          .single()
      }
    }

    // Moving the round on to the next hole goes in the same batch. (The last
    // hole also records season points, which need the saved results first.)
    const nextIndex =
      activeRound.holeIndex + 1
    const nextHole =
      nextIndex < 18 ? activeRound.holeSequence[nextIndex] : null
    const roundUpdateRequest = nextHole == null
      ? null
      : supabase
          .from('rounds')
          .update({ current_hole: nextHole })
          .eq('id', activeRound.id)

    const [scoresResult, wolfResult, skinsResult, pokerResult, matchplayResult, roundUpdateResult] =
      await Promise.all([scoresRequest, wolfRequest, skinsRequest, pokerRequest, matchplayRequest, roundUpdateRequest])
    for (const result of [scoresResult, wolfResult, skinsResult, pokerResult, matchplayResult, roundUpdateResult]) {
      if (result?.error) throw result.error
    }
    const upsertedScores = scoresResult.data
    if (wolfResult) newWolfResult = wolfResult.data
    if (skinsResult) newSkinsResult = skinsResult.data
    if (pokerResult) newPokerResults = pokerResult.data || []
    if (matchplayResult) newMatchplayResult = matchplayResult.data

    /*
      Update local results
    */

    const mergedRoundScores = [
      ...(activeRound.scores || []).filter(
        row => Number(row.hole) !== Number(currentHole)
      ),
      ...(upsertedScores || [])
    ]

    if (newWolfResult) {
      setWolfResults(current => [
        ...current.filter(isOtherHole),
        newWolfResult
      ])
    }

    if (newSkinsResult) {
      setSkinsResults(current => [
        ...current.filter(isOtherHole),
        newSkinsResult
      ])
    }

    if (newPokerResults.length) {
      setPokerResults(current => [
        ...current.filter(isOtherHole),
        ...newPokerResults
      ])
    }

    if (newMatchplayResult) {
      setMatchplayResults(current => [
        ...current.filter(
          row => Number(row.hole) !== Number(newMatchplayResult.hole)
        ),
        newMatchplayResult
      ])
    }

    /*
      NEXT HOLE
    */

    if (nextIndex >= 18) {
      const finalWolfResults = newWolfResult
        ? [...priorWolfResults, newWolfResult]
        : priorWolfResults
      const finalSkinsResults = newSkinsResult
        ? [...priorSkinsResults, newSkinsResult]
        : priorSkinsResults
      const finalPokerResults = newPokerResults.length
        ? [...priorPokerResults, ...newPokerResults]
        : priorPokerResults

      await recordSeasonResults(
        activeRound,
        finalWolfResults,
        finalSkinsResults,
        finalPokerResults
      )

      const { error: roundUpdateError } =
        await supabase
          .from('rounds')
          .update({
            status: 'completed',
            completed_at:
              new Date().toISOString()
          })
          .eq('id', activeRound.id)

      if (roundUpdateError) {
        throw roundUpdateError
      }

      setActiveRound({
        ...activeRound,
        status: 'completed',
        holeIndex: 18,
        scores: mergedRoundScores
      })

      showToast('Round finished')

      // The finished view (standings, then the showdown) starts at the top.
      requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: 'smooth' }))

      return
    }

    const nextWolf = getScheduledWolf(
      activeRound,
      nextIndex,
      newWolfResult
        ? [...wolfResults, newWolfResult]
        : wolfResults
    )

    setActiveRound({
      ...activeRound,
      current_hole: nextHole,
      holeIndex: nextIndex,
      scores: mergedRoundScores
    })

    showToast(
      holeSavedSummary(
        activeRound,
        { wolfRow: newWolfResult, skinsRow: newSkinsResult },
        currentHole,
        false
      )
    )

    /*
      Reset inputs — back to deriving everything from the next hole's scores
    */

    setWolfPlayerId(nextWolf?.id || '')
    resetHoleInputs(activeRound.players, mergedRoundScores, nextHole)

    requestAnimationFrame(() => {
      window.scrollTo({
        top: 0,
        behavior: 'smooth'
      })
    })

  } catch (err) {
    console.error(err)

    setError(describeHoleSaveError(err))
  } finally {
    holeSaveInFlight.current = false
    setLoading(false)
  }
}

  // Opens an earlier hole for editing, or (index >= holes played) goes back
  // to the next hole to play with fresh inputs.
  function goToHole(index) {
    if (!activeRound) return
    const playedCount = activeRound.holeIndex >= 18 ? 18 : activeRound.holeIndex
    setError('')

    if (index >= playedCount) {
      setEditHoleIndex(null)
      if (playedCount < 18) {
        const hole = activeRound.holeSequence[playedCount]
        setWolfPlayerId(getScheduledWolf(activeRound, playedCount, wolfResults)?.id || '')
        resetHoleInputs(activeRound.players, activeRound.scores, hole)
      }
    } else {
      const hole = activeRound.holeSequence[index]
      const saved = savedHoleInputs(
        activeRound,
        {
          scores: activeRound.scores,
          wolf: wolfResults,
          skins: skinsResults,
          poker: pokerResults,
          matchplay: matchplayResults
        },
        hole
      )
      setEditHoleIndex(index)
      setHoleScores(saved.holeScores)
      setHolePar(saved.holePar)
      setWolfPlayerId(saved.wolfPlayerId || getScheduledWolf(activeRound, index, wolfResults)?.id || '')
      setPartnerPlayerId(saved.partnerPlayerId)
      setPokerSelections(saved.pokerSelections)
    }

    requestAnimationFrame(() => window.scrollTo({ top: 0 }))
  }

  // Saves the hole being edited and re-scores every hole after it.
  async function saveEditedHole() {
    if (!activeRound || editHoleIndex == null || holeSaveInFlight.current) return

    holeSaveInFlight.current = true
    setError('')
    setLoading(true)

    try {
      const playedCount = activeRound.holeIndex >= 18 ? 18 : activeRound.holeIndex
      const replay = replayFromHole({
        round: activeRound,
        results: {
          scores: activeRound.scores,
          wolf: wolfResults,
          skins: skinsResults,
          poker: pokerResults,
          matchplay: matchplayResults
        },
        sequence: activeRound.holeSequence,
        editIndex: editHoleIndex,
        playedCount,
        inputs: {
          holeScores,
          holePar,
          wolfPlayerId,
          partnerPlayerId,
          pokerSelections
        }
      })

      if (replay.error) {
        setError(replay.error)
        return
      }

      const edited = replay.writes[0]

      // Every replayed hole's rows go out together: one request per table,
      // all sent at once, instead of one per game per hole.
      const scoresRequest = supabase
        .from('round_hole_scores')
        .upsert(edited.write.scoreRows, { onConflict: 'player_id,hole' })
        .select()

      const gameTypes = new Set(activeRound.games.map(game => game.game_type))
      const savedRows = { wolf: [], skins: [], poker: [], matchplay: [] }
      const tableRequests = []

      for (const [type, table, pick] of [
        ['wolf', 'wolf_results', write => write.wolfRow],
        ['skins', 'skins_results', write => write.skinsRow],
        ['poker', 'poker_results', write => write.pokerRows],
        ['matchplay', 'matchplay_results', write => write.matchplayRow]
      ]) {
        if (!gameTypes.has(type)) continue
        const list = []
        const emptyHoles = []
        for (const { hole, write } of replay.writes) {
          const rows = pick(write)
          const holeRows = rows == null ? [] : Array.isArray(rows) ? rows : [rows]
          if (holeRows.length) list.push(...holeRows)
          else emptyHoles.push(hole)
        }

        if (emptyHoles.length) {
          // No result for this game on these holes any more (e.g. the match
          // was closed out earlier), so clear any older rows.
          tableRequests.push(
            supabase
              .from(table)
              .delete()
              .eq('round_id', activeRound.id)
              .in('hole', emptyHoles)
              .then(({ error: deleteError }) => {
                if (deleteError) throw deleteError
              })
          )
        }

        if (list.length) {
          tableRequests.push(
            supabase
              .from(table)
              .upsert(list, { onConflict: HOLE_RESULT_KEYS[table] })
              .select()
              .then(({ data, error: upsertError }) => {
                if (upsertError) throw upsertError
                savedRows[type].push(...(data || list))
              })
          )
        }
      }

      const [{ data: upsertedScores, error: scoresError }] = await Promise.all([scoresRequest, ...tableRequests])
      if (scoresError) throw scoresError

      if (activeRound.status === 'completed') {
        await recordSeasonResults(activeRound, replay.final.wolf, replay.final.skins, replay.final.poker)
      }

      // Swap in the re-scored rows for every replayed hole.
      const replayedHoles = new Set(replay.writes.map(item => Number(item.hole)))
      const keep = rows => rows.filter(row => !replayedHoles.has(Number(row.hole)))
      const nextWolf = [...keep(wolfResults), ...savedRows.wolf]
      setWolfResults(nextWolf)
      setSkinsResults([...keep(skinsResults), ...savedRows.skins])
      setPokerResults([...keep(pokerResults), ...savedRows.poker])
      setMatchplayResults([...keep(matchplayResults), ...savedRows.matchplay])

      const mergedScores = [
        ...(activeRound.scores || []).filter(row => Number(row.hole) !== Number(edited.hole)),
        ...(upsertedScores || edited.write.scoreRows)
      ]
      const updatedRound = { ...activeRound, scores: mergedScores }
      setActiveRound(updatedRound)

      // Back to the next hole to play.
      setEditHoleIndex(null)
      if (playedCount < 18) {
        const hole = activeRound.holeSequence[playedCount]
        setWolfPlayerId(getScheduledWolf(updatedRound, playedCount, nextWolf)?.id || '')
        resetHoleInputs(activeRound.players, mergedScores, hole)
      }

      showToast(holeSavedSummary(activeRound, edited.write, edited.hole, true))
      requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: 'smooth' }))
    } catch (err) {
      console.error(err)
      setError(describeHoleSaveError(err))
    } finally {
      holeSaveInFlight.current = false
      setLoading(false)
    }
  }

  async function undoLastHole() {
    if (!activeRound || loading) return

    const playedHoleCount =
      activeRound.holeIndex >= 18
        ? 18
        : activeRound.holeIndex

    if (playedHoleCount <= 0) {
      setError('There is no completed hole to undo yet.')
      return
    }

    const undoIndex = playedHoleCount - 1
    const undoHole = activeRound.holeSequence[undoIndex]

    const shouldUndo = window.confirm(
      `Undo Hole ${undoHole}? Its Wolf, Skins, Poker and Matchplay results will be removed so you can score the hole again.`
    )

    if (!shouldUndo) return

    setEditHoleIndex(null)

    const hasWolf = activeRound.games.some(
      game => game.game_type === 'wolf'
    )

    const hasSkins = activeRound.games.some(
      game => game.game_type === 'skins'
    )

    const hasPoker = activeRound.games.some(
      game => game.game_type === 'poker'
    )

    const hasMatchplay = activeRound.games.some(
      game => game.game_type === 'matchplay'
    )

    const previousWolfResult = wolfResults
      .filter(result => Number(result.hole) === Number(undoHole))
      .at(-1)

    const previousPokerResults = pokerResults.filter(
      result => Number(result.hole) === Number(undoHole)
    )

    setError('')
    setLoading(true)

    try {
      if (hasWolf) {
        const { error: wolfDeleteError } = await supabase
          .from('wolf_results')
          .delete()
          .eq('round_id', activeRound.id)
          .eq('hole', undoHole)

        if (wolfDeleteError) throw wolfDeleteError
      }

      if (hasSkins) {
        const { error: skinsDeleteError } = await supabase
          .from('skins_results')
          .delete()
          .eq('round_id', activeRound.id)
          .eq('hole', undoHole)

        if (skinsDeleteError) throw skinsDeleteError
      }

      if (hasPoker) {
        const { error: pokerDeleteError } = await supabase
          .from('poker_results')
          .delete()
          .eq('round_id', activeRound.id)
          .eq('hole', undoHole)

        if (pokerDeleteError) throw pokerDeleteError
      }

      if (hasMatchplay) {
        const { error: matchplayDeleteError } = await supabase
          .from('matchplay_results')
          .delete()
          .eq('round_id', activeRound.id)
          .eq('hole', undoHole)

        if (matchplayDeleteError) throw matchplayDeleteError
      }

      const { error: roundUpdateError } = await supabase
        .from('rounds')
        .update({
          current_hole: undoHole,
          status: 'active',
          completed_at: null,
          // Undoing hole 18 un-finishes the round, so a Poker showdown
          // that was mid-reveal shouldn't resume half-revealed later.
          poker_reveal_step: 0
        })
        .eq('id', activeRound.id)

      if (roundUpdateError) throw roundUpdateError

      setWolfResults(current =>
        current.filter(
          result => Number(result.hole) !== Number(undoHole)
        )
      )

      setSkinsResults(current =>
        current.filter(
          result => Number(result.hole) !== Number(undoHole)
        )
      )

      setPokerResults(current =>
        current.filter(
          result => Number(result.hole) !== Number(undoHole)
        )
      )

      setMatchplayResults(current =>
        current.filter(
          result => Number(result.hole) !== Number(undoHole)
        )
      )

      setActiveRound(current => ({
        ...current,
        current_hole: undoHole,
        status: 'active',
        completed_at: null,
        poker_reveal_step: 0,
        holeIndex: undoIndex
      }))

      const remainingWolfResults = wolfResults.filter(
        result => Number(result.hole) !== Number(undoHole)
      )

      const scheduledWolf = getScheduledWolf(
        activeRound,
        undoIndex,
        remainingWolfResults
      )

      setWolfPlayerId(
        previousWolfResult?.wolf_player_id ||
        scheduledWolf?.id ||
        ''
      )
      setPartnerPlayerId(
        previousWolfResult?.partner_player_id || ''
      )

      // Pre-fill the hole's saved nett scores so the scorer can adjust and
      // re-lock; the side-game outcomes re-derive from those scores on save.
      const undoneHole = readRoundHole(activeRound.scores, undoHole)
      setHoleScores(undoneHole.scores)
      setHolePar(undoneHole.par)

      const restoredPokerSelections =
        makePokerSelections(activeRound.players)

      previousPokerResults.forEach(result => {
        restoredPokerSelections[result.player_id] =
          pokerSelectionFromEvents(
            getPokerEventsFromResult(result)
          )
      })

      setPokerSelections(restoredPokerSelections)
    } catch (err) {
      console.error(err)
      setError(
        err.message || 'Could not undo the last hole.'
      )
    } finally {
      setLoading(false)
    }
  }

  // Reveal-at-the-end Poker: flip the next player's hand (in the order
  // they were entered at setup) for the host and every viewer at once by
  // bumping poker_reveal_step on the round row — it rides the same
  // realtime subscription viewers already use to follow current_hole, so
  // nothing else needs to change to keep everyone in sync.
  // Showdown taps move on instantly: the new step shows straight away and is
  // saved in the background, one save after another, so viewers follow in order.
  function revealNextPokerHand() {
    if (!activeRound) return
    const from = Number(activeRound.poker_reveal_step) || 0
    const nextStep = Math.min(from + 1, getPokerRevealTotalSteps(activeRound.players.length))
    if (nextStep === from) return
    const roundId = activeRound.id
    setError('')
    setActiveRound(current => ({ ...current, poker_reveal_step: nextStep }))
    revealQueue.current = revealQueue.current.then(async () => {
      const { error: revealError } = await supabase
        .from('rounds')
        .update({ poker_reveal_step: nextStep })
        .eq('id', roundId)
      if (revealError) {
        console.error('Poker reveal failed:', revealError)
        // Step back to the last saved point and say why.
        setActiveRound(current => (current?.id === roundId ? { ...current, poker_reveal_step: from } : current))
        setError(revealError.message || 'Could not save that step. Check your signal and try again.')
      }
    })
  }

  async function generateUniqueRoundCode() {
    for (let attempt = 0; attempt < 10; attempt++) {
      const code = makeRoundCode()

      const { data, error } = await supabase
        .from('rounds')
        .select('id')
        .eq('round_code', code)
        .maybeSingle()

      if (error) throw error
      if (!data) return code
    }

    throw new Error('Could not generate a unique round code.')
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
function makeRandomWolfOrder(playerCount) {
  const order = Array.from({ length: playerCount }, (_, index) => index + 1)
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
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

  async function startRound(roundToStart) {
  const round = roundToStart || createdRound

  if (!round) return

  const hasWolf = round.games.some(
    game => game.game_type === 'wolf'
  )

  if (hasWolf && round.players.length === 2) {
    setError(
      '2-player Wolf scoring has not been configured yet. Please use 3 or 4 players for Wolf.'
    )
    return
  }

  const sequence = buildHoleSequence(round.starting_hole)
  const scheduledWolf = getScheduledWolf(round, 0, [])

  if (round.id && round.host_token) {
    localStorage.setItem(
      HOST_SESSION_KEY,
      JSON.stringify({
        roundId: round.id,
        hostToken: round.host_token,
        roundCode: round.round_code
      })
    )
  }

  setActiveRound({
    ...round,
    holeSequence: sequence,
    holeIndex: 0,
    scores: []
  })

  setWolfResults([])
  setSkinsResults([])
  setPokerResults([])
  setMatchplayResults([])

  setWolfPlayerId(scheduledWolf?.id || '')
  resetHoleInputs(round.players, [], sequence[0])

  setScreen('round')
}

  async function createRound() {
    setError('')

    const activePlayers = players
      .slice(0, playerCount)
      .map(name => name.trim())
    const activeProfileIds = playerProfileIds.slice(0, playerCount)

    if (activePlayers.some(name => !name)) {
      setError('Please enter a name for every player.')
      return
    }

    if (!wolfEnabled && !skinsEnabled && !pokerEnabled && !matchplayEnabled) {
      setError('Please select at least one game.')
      return
    }

    if (wolfEnabled && playerCount === 2) {
      setError(
        '2-player Wolf scoring has not been configured yet. Please use 3 or 4 players for Wolf.'
      )
      return
    }

    if (skinsEnabled && skinsMode === 'team' && playerCount !== 4) {
      setError('Team Skins requires exactly 4 players.')
      return
    }

    if (matchplayEnabled && playerCount !== 4) {
      setError('Team Matchplay requires exactly 4 players.')
      return
    }

    setLoading(true)

    try {
      const hostUser = await ensureAnonymousUser()
      const roundCode = await generateUniqueRoundCode()

      const { data: round, error: roundError } = await supabase
        .from('rounds')
        .insert({
          round_code: roundCode,
          starting_hole: Number(startingHole),
          current_hole: Number(startingHole),
          status: 'active',
          host_user_id: hostUser.id
        })
        .select()
        .single()

      if (roundError) throw roundError

      const playerRows = activePlayers.map((name, index) => ({
        round_id: round.id,
        name,
        player_order: index + 1,
        profile_id: activeProfileIds[index] || null
      }))

      const { data: insertedPlayers, error: playersError } = await supabase
        .from('players')
        .insert(playerRows)
        .select()

      if (playersError) throw playersError

      const gameRows = []

      if (wolfEnabled) {
        gameRows.push({
          round_id: round.id,
          game_type: 'wolf',
          settings: {
            dollarsPerPoint: Number(wolfDollarPoint),
            birdieMultiplier: Number(birdieMultiplier),
            eagleMultiplier: Number(eagleMultiplier),
            wolfOrder: makeRandomWolfOrder(activePlayers.length)
          }
        })
      }

      if (skinsEnabled) {
        gameRows.push({
          round_id: round.id,
          game_type: 'skins',
          settings: {
            mode: skinsMode,
            dollarsPerSkin: Number(skinsDollar),
            carryovers: skinsCarryovers,
            ...(skinsMode === 'team'
              ? {
                  teamOneOrders: skinsTeamPairing === '12v34' ? [1, 2] : skinsTeamPairing === '13v24' ? [1, 3] : [1, 4],
                  teamTwoOrders: skinsTeamPairing === '12v34' ? [3, 4] : skinsTeamPairing === '13v24' ? [2, 4] : [2, 3]
                }
              : {})
          }
        })
      }

      if (pokerEnabled) {
        gameRows.push({
          round_id: round.id,
          game_type: 'poker',
          settings: {
            fineValue: Number(pokerFineValue),
            buyIn: Number(pokerBuyIn),
            revealMode: pokerRevealMode
          }
        })
      }

      if (matchplayEnabled) {
        // Reuse the Skins team pairing when Skins is in team mode, otherwise
        // use Matchplay's own pairing selector.
        const pairing =
          skinsEnabled && skinsMode === 'team'
            ? skinsTeamPairing
            : matchplayTeamPairing

        gameRows.push({
          round_id: round.id,
          game_type: 'matchplay',
          settings: {
            decides: 'lunch',
            teamOneOrders:
              pairing === '12v34' ? [1, 2] : pairing === '13v24' ? [1, 3] : [1, 4],
            teamTwoOrders:
              pairing === '12v34' ? [3, 4] : pairing === '13v24' ? [2, 4] : [2, 3]
          }
        })
      }

      const { error: gamesError } = await supabase
        .from('round_games')
        .insert(gameRows)

      if (gamesError) throw gamesError

      localStorage.setItem(
        HOST_SESSION_KEY,
        JSON.stringify({
          roundId: round.id,
          hostToken: round.host_token,
          roundCode: round.round_code
        })
      )

      const newRound = {
        ...round,
        players: insertedPlayers,
        games: gameRows
      }

      setCreatedRound(newRound)

      // Straight into scoring, with the round code on a banner to share
      // (like the native app).
      setCodeBannerOpen(true)
      setEditHoleIndex(null)
      await startRound(newRound)
    } catch (err) {
      console.error(err)
      setError(err.message || 'Something went wrong creating the round.')
    } finally {
      setLoading(false)
    }
  }

  async function fetchRoundByCode(code) {
    const { data: round, error: roundError } = await supabase
      .from('rounds')
      .select('*')
      .eq('round_code', code)
      .maybeSingle()

    if (roundError) throw roundError
    if (!round) return null

    const { data: roundPlayers, error: playersError } = await supabase
      .from('players')
      .select('*')
      .eq('round_id', round.id)
      .order('player_order')

    if (playersError) throw playersError

    const { data: games, error: gamesError } = await supabase
      .from('round_games')
      .select('*')
      .eq('round_id', round.id)

    if (gamesError) throw gamesError

    return {
      ...round,
      players: roundPlayers || [],
      games: games || []
    }
  }

  function getRoundShareUrl(code) {
    const url = new URL(window.location.origin)
    url.searchParams.set('round', code)
    return url.toString()
  }

  async function shareRound(code) {
    const shareUrl = getRoundShareUrl(code)
    setShareStatus('')

    try {
      if (navigator.share) {
        await navigator.share({
          title: 'THE POT',
          url: shareUrl
        })
        return
      }

      await navigator.clipboard.writeText(shareUrl)
      setShareStatus('Link copied')
    } catch (err) {
      if (err?.name === 'AbortError') return

      try {
        await navigator.clipboard.writeText(shareUrl)
        setShareStatus('Link copied')
      } catch (copyError) {
        console.error(copyError)
        setShareStatus(shareUrl)
      }
    }
  }

  async function joinRound() {
    setError('')

    const code = joinCode.trim().toUpperCase()

    if (code.length !== 4) {
      setError('Enter the 4-character round code.')
      return
    }

    setLoading(true)

    try {
      const round = await fetchRoundByCode(code)

      if (!round) {
        setError('Round not found.')
        return
      }

      setJoinedRound(round)
      // Straight to the live view, like the native app.
      await openLiveViewer(round)
    } catch (err) {
      console.error(err)
      setError(err.message || 'Could not join the round.')
    } finally {
      setLoading(false)
    }
  }

  async function openLiveViewer(roundToOpen = joinedRound) {
  if (!roundToOpen) return

  setError('')
  setLoading(true)

  try {
    const hasWolf = roundToOpen.games.some(
      game => game.game_type === 'wolf'
    )

    const hasSkins = roundToOpen.games.some(
      game => game.game_type === 'skins'
    )

    const hasPoker = roundToOpen.games.some(
      game => game.game_type === 'poker'
    )

    const hasMatchplay = roundToOpen.games.some(
      game => game.game_type === 'matchplay'
    )

    let existingWolfResults = []
    let existingSkinsResults = []
    let existingPokerResults = []
    let existingMatchplayResults = []

    if (hasWolf) {
      const { data, error: resultsError } = await supabase
        .from('wolf_results')
        .select('*')
        .eq('round_id', roundToOpen.id)
        .order('created_at', { ascending: true })

      if (resultsError) throw resultsError

      existingWolfResults = data || []
    }

    if (hasSkins) {
      const { data, error: skinsError } = await supabase
        .from('skins_results')
        .select('*')
        .eq('round_id', roundToOpen.id)
        .order('created_at', { ascending: true })

      if (skinsError) throw skinsError

      existingSkinsResults = data || []
    }

    if (hasPoker) {
      const { data, error: pokerError } = await supabase
        .from('poker_results')
        .select('*')
        .eq('round_id', roundToOpen.id)
        .order('created_at', { ascending: true })

      if (pokerError) throw pokerError

      existingPokerResults = data || []
    }

    if (hasMatchplay) {
      const { data, error: matchplayError } = await supabase
        .from('matchplay_results')
        .select('*')
        .eq('round_id', roundToOpen.id)
        .order('hole', { ascending: true })

      if (matchplayError) throw matchplayError

      existingMatchplayResults = data || []
    }

    // Re-fetch the round in case the host has
    // already moved holes since this viewer joined.
    const { data: freshRound, error: roundError } =
      await supabase
        .from('rounds')
        .select('*')
        .eq('id', roundToOpen.id)
        .single()

    if (roundError) throw roundError

    setJoinedRound(current => ({
      ...current,
      ...freshRound
    }))

    setViewerWolfResults(existingWolfResults)
    setViewerSkinsResults(existingSkinsResults)
    setViewerPokerResults(existingPokerResults)
    setViewerMatchplayResults(existingMatchplayResults)

    const viewerUrl = new URL(window.location.href)
    viewerUrl.searchParams.set('round', roundToOpen.round_code)
    window.history.replaceState({}, '', viewerUrl.toString())

    setScreen('live-viewer')

  } catch (err) {
    console.error(err)

    setError(
      err.message || 'Could not open the live round.'
    )
  } finally {
    setLoading(false)
  }
}


  async function refreshHostRound() {
    if (!activeRound?.id) return

    setError('')
    setLoading(true)

    try {
      const [
        roundResponse,
        playersResponse,
        gamesResponse,
        wolfResponse,
        skinsResponse,
        pokerResponse,
        holeScoresResponse,
        matchplayResponse
      ] = await Promise.all([
        supabase
          .from('rounds')
          .select('*')
          .eq('id', activeRound.id)
          .single(),
        supabase
          .from('players')
          .select('*')
          .eq('round_id', activeRound.id)
          .order('player_order'),
        supabase
          .from('round_games')
          .select('*')
          .eq('round_id', activeRound.id),
        supabase
          .from('wolf_results')
          .select('*')
          .eq('round_id', activeRound.id)
          .order('created_at', { ascending: true }),
        supabase
          .from('skins_results')
          .select('*')
          .eq('round_id', activeRound.id)
          .order('created_at', { ascending: true }),
        supabase
          .from('poker_results')
          .select('*')
          .eq('round_id', activeRound.id)
          .order('created_at', { ascending: true }),
        supabase
          .from('round_hole_scores')
          .select('*')
          .eq('round_id', activeRound.id),
        supabase
          .from('matchplay_results')
          .select('*')
          .eq('round_id', activeRound.id)
          .order('hole', { ascending: true })
      ])

      const firstError = [
        roundResponse.error,
        playersResponse.error,
        gamesResponse.error,
        wolfResponse.error,
        skinsResponse.error,
        pokerResponse.error,
        holeScoresResponse.error,
        matchplayResponse.error
      ].find(Boolean)

      if (firstError) throw firstError

      const roundHoleScores = holeScoresResponse.data || []

      const refreshedRound = {
        ...roundResponse.data,
        players: playersResponse.data || [],
        games: gamesResponse.data || [],
        scores: roundHoleScores
      }

      const sequence = buildHoleSequence(
        refreshedRound.starting_hole
      )

      let holeIndex = sequence.findIndex(
        hole =>
          Number(hole) ===
          Number(refreshedRound.current_hole)
      )

      if (holeIndex < 0) holeIndex = 0
      if (refreshedRound.status === 'completed') {
        holeIndex = 18
      }

      const holeChanged =
        Number(refreshedRound.current_hole) !==
          Number(activeRound.current_hole) ||
        refreshedRound.status !== activeRound.status

      setActiveRound({
        ...refreshedRound,
        holeSequence: sequence,
        holeIndex
      })

      setWolfResults(wolfResponse.data || [])
      setSkinsResults(skinsResponse.data || [])
      setPokerResults(pokerResponse.data || [])
      setMatchplayResults(matchplayResponse.data || [])

      if (
        holeChanged &&
        refreshedRound.status !== 'completed'
      ) {
        const scheduledWolf = getScheduledWolf(
          refreshedRound,
          holeIndex,
          wolfResponse.data || []
        )

        setWolfPlayerId(scheduledWolf?.id || '')
        resetHoleInputs(
          refreshedRound.players,
          roundHoleScores,
          sequence[holeIndex]
        )
      }
    } catch (err) {
      console.error('Host refresh failed:', err)
      setError(
        err.message ||
          'Could not refresh the round.'
      )
    } finally {
      setLoading(false)
    }
  }

  async function refreshLiveViewer() {
    if (!joinedRound || loading) return
    await openLiveViewer(joinedRound)
  }

  useEffect(() => {
    if (screen !== 'live-viewer' || !joinedRound?.id) return

    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') {
        refreshLiveViewer()
      }
    }

    document.addEventListener('visibilitychange', refreshWhenVisible)

    return () => {
      document.removeEventListener('visibilitychange', refreshWhenVisible)
    }
  }, [screen, joinedRound?.id])

  useEffect(() => {
    if (!['event-lobby', 'event-live', 'event-scoring'].includes(screen) || !joinedEvent?.id) return undefined

    const refreshCurrentEvent = async () => {
      try {
        await refreshEvent(joinedEvent.id)
      } catch (eventError) {
        console.error(eventError)
      }
    }

    const channel = supabase
      .channel(`event-live-${joinedEvent.id}-${screen}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'event_groups',
          filter: `event_id=eq.${joinedEvent.id}`
        },
        refreshCurrentEvent
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'event_players',
          filter: `event_id=eq.${joinedEvent.id}`
        },
        refreshCurrentEvent
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'event_holes',
          filter: `event_id=eq.${joinedEvent.id}`
        },
        refreshCurrentEvent
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'event_hole_scores',
          filter: `event_id=eq.${joinedEvent.id}`
        },
        refreshCurrentEvent
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [screen, joinedEvent?.id])

  useEffect(() => {
    if (!['event-lobby', 'event-live', 'event-scoring'].includes(screen) || !joinedEvent?.id) {
      return undefined
    }

    const refreshEventWhenVisible = async () => {
      if (document.visibilityState !== 'visible') return

      try {
        const fullEvent = await refreshEvent(joinedEvent.id)
        const freshGroup = joinedEventGroup
          ? fullEvent.groups.find(group => group.id === joinedEventGroup.id)
          : null

        if (freshGroup) {
          setJoinedEventGroup(freshGroup)
        }

        if (screen === 'event-scoring' && freshGroup?.round_id) {
          const sideRound = await fetchEventSideRound(freshGroup.round_id)
          setEventSideRound(sideRound)
          setEventWolfResults(sideRound.wolfResults || [])
          setEventSkinsResults(sideRound.skinsResults || [])
          setEventPokerResults(sideRound.pokerResults || [])
        }
      } catch (eventError) {
        console.error('Event foreground refresh failed:', eventError)
      }
    }

    document.addEventListener('visibilitychange', refreshEventWhenVisible)

    return () => {
      document.removeEventListener('visibilitychange', refreshEventWhenVisible)
    }
  }, [screen, joinedEvent?.id, joinedEventGroup?.id])

  // Standings, pot, poker and settle-up blocks for a round, shared by the
  // scorer's screen (standings sheet and finished round) and the live view.
  function renderRoundBoard({ round, wolfRows, skinsRows, pokerRows, matchplayRows, finished, showdownFooter, onOpenShowdown, showdownLabel }) {
    const hasWolf = round.games.some(game => game.game_type === 'wolf')
    const hasSkins = round.games.some(game => game.game_type === 'skins')
    const hasPoker = round.games.some(game => game.game_type === 'poker')
    const hasMatchplay = round.games.some(game => game.game_type === 'matchplay')
    const holeSequence = round.holeSequence || buildHoleSequence(round.starting_hole)
    const wolfResults = wolfRows
    const skinsResults = skinsRows
    const matchplaySummary = hasMatchplay ? summariseMatchplay(round, matchplayRows) : null
    const totals = hasWolf ? calculateWolfPoints(round, wolfRows) : {}
    const currentSkinValue = hasSkins ? getCurrentSkinsValue(round, skinsRows) : 0
    const skinsTotals = hasSkins ? calculateSkinsTotals(round, skinsRows) : {}
    const pokerSettings = hasPoker ? getPokerSettings(round) : {}
    const pokerRevealMode = hasPoker ? getPokerRevealMode(round) : 'live'
    const pokerRevealTotalSteps = hasPoker ? getPokerRevealTotalSteps(round.players.length) : 0
    const pokerRevealStep = Math.min(Number(round.poker_reveal_step) || 0, pokerRevealTotalSteps)
    const pokerRevealComplete = pokerRevealMode !== 'end' || pokerRevealStep >= pokerRevealTotalSteps
    const pokerSpotlightIndex = hasPoker
      ? Math.min(Math.floor(pokerRevealStep / 2), Math.max(round.players.length - 1, 0))
      : 0
    const pokerSpotlightFlipped = pokerRevealStep % 2 === 1
    const pokerTotals = hasPoker ? calculatePokerTotals(round, pokerRows) : {}
    const pokerHands = hasPoker ? calculatePokerHands(round, pokerRows) : {}
    const pokerResultsForSettlement = pokerRevealComplete ? pokerRows : []
    const pokerOutcome = hasPoker ? getPokerOutcome(round, pokerResultsForSettlement) : null
    const pokerSettlement = hasPoker && finished ? calculatePokerSettlement(round, pokerResultsForSettlement) : null
    const combinedPositions = calculateCombinedPositions(round, wolfRows, skinsRows, pokerResultsForSettlement)
    const settlementPayments = finished ? buildSettlementPayments(round, combinedPositions) : []

    const skinsTeams = hasSkins ? getSkinsTeams(round) : []
    const skinsValue = hasSkins ? Number(getSkinsSettings(round).dollarsPerSkin || 0) : 0
    const signed = value => `${value > 0 ? '+' : ''}${value || 0}`
    const ranked = (rows, valueOf) =>
      [...rows]
        .sort((a, b) => valueOf(b) - valueOf(a))
        .map((row, index, list) => ({
          row,
          rank: list.findIndex(other => valueOf(other) === valueOf(row)) + 1
        }))
    const skinsByHole = hasSkins
      ? [...skinsResults].sort(
          (a, b) =>
            holeSequence.indexOf(Number(a.hole)) -
            holeSequence.indexOf(Number(b.hole))
        )
      : []

    const pokerStatus =
      pokerRevealMode === 'end' && !pokerRevealComplete
        ? finished
          ? 'Showdown in progress'
          : 'Hands face down until hole 18'
        : `${money(pokerSettings.buyIn)} buy-in · ${money(pokerSettings.fineValue)} / fine`

    const livePot = (
      <>
        <SectionTitle
          title={finished ? 'Final Standings' : 'Live Pot'}
          detail={hasPoker && !pokerRevealComplete ? 'Poker counts after the showdown' : finished ? 'Final balance' : 'Current position'}
        />
        {finished && hasPoker && !pokerRevealComplete ? (
          <Card>
            <Body muted>The final pot shows once the poker showdown is done.</Body>
          </Card>
        ) : (
          <Card>
            {ranked(round.players, player => (combinedPositions[player.id]?.total || 0)).map(({ row: player, rank }) => {
              const position = combinedPositions[player.id] || { wolf: 0, skins: 0, poker: 0, total: 0 }
              return (
                <Row
                  key={player.id}
                  rank={rank}
                  label={player.name}
                  note={[
                    hasWolf ? `Wolf ${formatMoney(position.wolf)}` : null,
                    hasSkins ? `Skins ${formatMoney(position.skins)}` : null,
                    hasPoker ? (pokerRevealComplete ? `Poker ${formatMoney(position.poker)}` : 'Poker at the end') : null
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                  value={formatMoney(position.total)}
                  valueClassName={position.total > 0 ? 'is-positive' : position.total < 0 ? 'is-negative' : ''}
                />
              )
            })}
          </Card>
        )}
      </>
    )

    const wolfStandings = hasWolf && (
      <>
        <SectionTitle title="Wolf Standings" detail={`${wolfResults.length} ${wolfResults.length === 1 ? 'hole' : 'holes'} scored`} />
        <Card>
          {ranked(round.players, player => totals[player.id] || 0).map(({ row: player, rank }) => (
            <Row key={player.id} rank={rank} label={player.name} value={signed(totals[player.id])} />
          ))}
        </Card>
      </>
    )

    const skinsStandings = hasSkins && (
      <>
        <SectionTitle title="Skins Standings" detail={skinsValue ? `${money(skinsValue)} / skin` : 'Skins won'} />
        <Card>
          {skinsTeams.length === 2
            ? skinsTeams.map(team => {
                const won = skinsTotals[team.players[0]?.id] || 0
                return <Row key={team.id} label={team.players.map(player => player.name).join(' + ')} value={`${won} ${won === 1 ? 'skin' : 'skins'}`} />
              })
            : ranked(round.players, player => skinsTotals[player.id] || 0).map(({ row: player, rank }) => (
                <Row key={player.id} rank={rank} label={player.name} value={skinsTotals[player.id] || 0} />
              ))}
        </Card>
        {!finished && currentSkinValue > 1 && (
          <Body muted small>Next hole is worth {currentSkinValue} skins after carryovers.</Body>
        )}
      </>
    )

    const skinsHoleByHole = hasSkins && finished && skinsByHole.length > 0 && (
      <>
        <SectionTitle title="Skins Results" detail="Hole by hole" />
        <Card>
          {skinsByHole.map(result => {
            const won = Number(result.skins_won || 0)
            const winner = result.winner_player_id
              ? round.players.find(player => player.id === result.winner_player_id)?.name
              : skinsTeams.find(team => team.id === result.winner_team)?.players.map(player => player.name).join(' + ')
            return (
              <Row
                key={result.hole}
                label={`Hole ${result.hole}`}
                value={winner && won ? `${winner} · ${won} ${won === 1 ? 'skin' : 'skins'}` : 'Carried over'}
                valueClassName="n-row-value--small"
              />
            )
          })}
        </Card>
      </>
    )

    const matchplayBlock = hasMatchplay && matchplaySummary && (
      <>
        <SectionTitle title="Team Matchplay" detail="Lunch" />
        <Card>
          <Row label={matchplaySummary.teamLabel || 'Match'} value={matchplaySummary.statusText} highlight valueClassName="n-row-value--small" />
        </Card>
      </>
    )

    // Once the round is over the showdown is the next thing to do: a big card
    // that opens it full screen.
    const showdownCta = hasPoker && finished && !pokerRevealComplete && onOpenShowdown && (
      <Card className="n-card--center n-sd-cta">
        <Eyebrow>THE SHOWDOWN</Eyebrow>
        <Heading as="h2" size="md">{pokerRevealStep > 0 ? 'The showdown is on' : 'Time to show your cards'}</Heading>
        <Body muted>{round.players.length} players · best five cards take the pot</Body>
        <Button title={showdownLabel || (pokerRevealStep > 0 ? 'Continue the Showdown' : 'Start the Showdown')} onClick={onOpenShowdown} feedback="press" />
      </Card>
    )

    const pokerBlock = hasPoker && (
      <>
        <div id="poker-reveal-section">
          <SectionTitle title="3-Putt Poker" detail={pokerStatus} />
        </div>
        <Card>
          {round.players.map((player, index) => {
            const pokerTotal = pokerTotals[player.id] || { cards: 0, fines: 0 }
            const cards = pokerHands[player.id] || []
            const bestHand = getBestDisplayPokerHand(cards)
            const revealed = pokerRevealMode !== 'end' || pokerRevealStep >= index * 2 + 1
            return (
              <div key={player.id} className="n-poker-player">
                <div className="n-poker-player-top">
                  <strong>{player.name}</strong>
                  <span className="n-row-value">
                    {revealed && bestHand?.name ? bestHand.name : `${pokerTotal.cards} ${pokerTotal.cards === 1 ? 'card' : 'cards'}`}
                    {' · '}
                    {pokerTotal.fines} {pokerTotal.fines === 1 ? 'fine' : 'fines'}
                  </span>
                </div>
                {cards.length === 0 ? (
                  <Body muted small>No cards yet</Body>
                ) : revealed ? (
                  <PokerHandCards cards={cards} hand={bestHand} />
                ) : (
                  <PokerFaceDown count={cards.length} />
                )}
              </div>
            )
          })}
        </Card>

        {finished && !pokerRevealComplete && !onOpenShowdown && (() => {
          const spotlightPlayer = round.players[pokerSpotlightIndex]
          const spotlightCards = pokerHands[spotlightPlayer.id] || []
          const spotlightHand = getBestDisplayPokerHand(spotlightCards)
          const isLastPlayer = pokerSpotlightIndex >= round.players.length - 1

          return (
            <PokerShowdownStage
              key={spotlightPlayer.id}
              player={spotlightPlayer}
              cards={spotlightCards}
              hand={spotlightHand}
              flipped={pokerSpotlightFlipped}
              footer={showdownFooter({
                player: spotlightPlayer,
                isLastPlayer,
                flipped: pokerSpotlightFlipped,
                nextPlayer: round.players[pokerSpotlightIndex + 1]
              })}
            />
          )
        })()}

        {finished && pokerRevealComplete && pokerSettlement?.outcome?.status === 'winner' && (
          <Card className="n-card--center n-card--highlight">
            <Eyebrow>🏆 POKER WINNER</Eyebrow>
            <Heading as="h2">{pokerSettlement.outcome.winner.player.name}</Heading>
            <p className="n-poker-winner-hand">{pokerSettlement.outcome.winner.hand.name}</p>
            <PokerHandCards cards={pokerSettlement.outcome.winner.hand.cards} hand={pokerSettlement.outcome.winner.hand} />
            <div className="n-stack n-full">
              {pokerSettlement.payments.map(payment => (
                <Row key={payment.player.id} label={`${payment.player.name} owes`} value={money(payment.total)} />
              ))}
              <Row label="Total received" value={money(pokerSettlement.winnerReceives)} highlight />
            </div>
          </Card>
        )}

        {finished && pokerRevealComplete && pokerOutcome?.status === 'tie' && (
          <Card>
            <Body>
              Poker is tied between {pokerOutcome.winners.map(item => item.player.name).join(' and ')}. Settle that part between yourselves.
            </Body>
          </Card>
        )}

        {finished && pokerRevealComplete && pokerOutcome?.status === 'no-winner' && (
          <Card>
            <Body muted>No cards dealt this round, so there’s no Poker winner.</Body>
          </Card>
        )}
      </>
    )

    const settleUp = finished && settlementPayments.length > 0 && (hasPoker ? pokerRevealComplete : true) && (
      <>
        <SectionTitle title="Payout Summary" detail={`${settlementPayments.length} ${settlementPayments.length === 1 ? 'payment' : 'payments'}`} />
        <Card>
          {settlementPayments.map((payment, index) => (
            <Row
              key={`${payment.from.id}-${payment.to.id}-${index}`}
              label={`${payment.from.name} pays ${payment.to.name}`}
              value={money(payment.amount)}
              highlight
            />
          ))}
        </Card>
      </>
    )


    return { livePot, wolfStandings, skinsStandings, skinsHoleByHole, matchplayBlock, pokerBlock, settleUp, showdownCta }
  }

  if (recoveringHost) {
    return (
      <Screen back={false} logo="large">
        <Eyebrow>THE POT</Eyebrow>
        <Heading>Restoring your round…</Heading>
        <Body muted>Picking up where you left off.</Body>
      </Screen>
    )
  }

  if (screen === 'home' && opening === 'checking') return <Screen back={false} logo="large" />

  if (screen === 'home' && asksToLogIn) {
    return (
      <Screen back={false} logo="large" className="home-screen">
        <Welcome name={userProfile?.display_name} onLogIn={openLogin} onSkip={skipLogin} />
      </Screen>
    )
  }

  if (screen === 'home') {
    return (
      <Screen back={false} logo="large" className="home-screen">
        <Eyebrow>GOLF SIDE GAMES</Eyebrow>
        <Heading size="xl">
          Good golf.
          <br />
          <span className="is-gold">Bad decisions.</span>
        </Heading>
        <Body muted>
          Wolf. Skins. 3-Putt Poker.
          <br />
          Keep the games running and the group honest.
        </Body>

        {showsWrapped(userProfile?.display_name) && (
          <a className="n-wrapped" href="/wrapped/">
            <strong>The Pot Wrapped 2026</strong>
            <span>Your season is in. Have a look.</span>
          </a>
        )}

        {(unfinishedLogin || (userProfile && !loggedIn)) && (
          <button type="button" className="n-login-card" onClick={openLogin}>
            <strong>{unfinishedLogin ? 'Finish logging in' : 'Keep your profile safe'}</strong>
            <span>{unfinishedLogin ? 'One quick step left.' : 'Add your email to use it on any phone.'}</span>
          </button>
        )}

        <div className="n-stack n-stack--md home-actions">
          <Button title="Create Round" onClick={openCreateRound} />
          <Button
            title="Join Round"
            variant="secondary"
            onClick={() => {
              setError('')
              setScreen('join')
            }}
          />
        </div>

        <Eyebrow className="home-events-label">MULTI-GROUP EVENTS</Eyebrow>
        <div className="n-split">
          <Button title="Create Event" variant="secondary" onClick={openCreateEvent} />
          <Button
            title="Join Event"
            variant="secondary"
            onClick={() => {
              setError('')
              setJoinedEvent(null)
              setJoinedEventGroup(null)
              setEventJoinCode('')
              setScreen('join-event')
            }}
          />
        </div>

        <div className="n-split">
          <Button
            variant="ghost"
            title={userProfile ? 'My Profile' : 'Log In'}
            onClick={() => {
              setError('')
              if (unfinishedLogin || (authUser && userProfile === undefined)) openLogin()
              else setScreen(userProfile ? 'profile' : 'profile-setup')
            }}
          />
          <Button
            variant="ghost"
            title="Standings"
            onClick={() => {
              setError('')
              if (userProfile) openSeasonScreen('standings')
              else setScreen('profile-setup')
            }}
          />
        </div>
      </Screen>
    )
  }

  if (screen === 'create-event') {
    return (
      <Screen
        onBack={() => {
          setError('')
          setScreen('home')
        }}
        footer={<Button title="Create Event" loading={eventLoading} loadingTitle="Creating Event…" onClick={createEvent} />}
      >
        <Eyebrow>NEW EVENT</Eyebrow>
        <Heading>Start the event.</Heading>
        <Body muted>Create the event and share the code. Each group scorer enters their own group.</Body>
        <Field
          label="EVENT NAME"
          value={eventName}
          onChange={event => setEventName(event.target.value)}
          placeholder="e.g. THE POT Invitational"
          maxLength={80}
        />
        <SectionTitle title="Scoring basis" />
        <Body muted small>Every group uses the same basis for the event and their side games.</Body>
        <Segmented
          label="Scoring basis"
          options={[
            { value: 'nett', label: 'Nett' },
            { value: 'gross', label: 'Gross' }
          ]}
          value={eventScoringBasis}
          onChange={setEventScoringBasis}
        />
        <ErrorText>{error}</ErrorText>
      </Screen>
    )
  }

  if (screen === 'event-created' && createdEvent) {
    return (
      <Screen back={false}>
        <Card className="n-card--center n-finish-card">
          <Eyebrow>EVENT CREATED</Eyebrow>
          <Heading as="h2" size="md">{createdEvent.name}</Heading>
          <span className="n-field-label">EVENT CODE</span>
          <div className="n-code-big">{createdEvent.event_code}</div>
          <Body muted>{createdEvent.scoring_basis === 'nett' ? 'Nett' : 'Gross'} scoring</Body>
          <Body muted small>Share this code with the group scorers. Each scorer enters their own group and the field builds itself.</Body>
        </Card>
        <Button title="Share Event Link" variant="secondary" onClick={() => shareEvent(createdEvent.event_code)} />
        {shareStatus && <Body muted small className="n-center">{shareStatus}</Body>}
        <Button title="Open Event Lobby" onClick={() => openEventLobby(createdEvent)} />
        <Button
          title="View Live Leaderboard"
          variant="secondary"
          onClick={() => {
            setJoinedEvent(createdEvent)
            setScreen('event-live')
          }}
        />
        <Button title="Back to Home" variant="ghost" onClick={leaveEvent} />
      </Screen>
    )
  }

  if (screen === 'join-event') {
    const dollars = value => `$${(Number(value) || 0).toFixed(2)}`
    const entryName = index => eventEntryPlayerNames[index]?.trim() || `Golfer ${index + 1}`
    const eventPairings = [
      ['12v34', [0, 1], [2, 3]],
      ['13v24', [0, 2], [1, 3]],
      ['14v23', [0, 3], [1, 2]]
    ].map(([value, one, two]) => ({
      value,
      label: `${entryName(one[0])} & ${entryName(one[1])}  v  ${entryName(two[0])} & ${entryName(two[1])}`
    }))

    return (
      <Screen onBack={leaveEvent}>
        <Eyebrow>JOIN EVENT</Eyebrow>
        <Heading>Enter your group.</Heading>
        <Body muted>Enter the event code, then add the golfers you are scoring.</Body>
        <Field
          label="EVENT CODE"
          inputClassName="n-input--code"
          value={eventJoinCode}
          onChange={event => {
            setEventJoinCode(event.target.value.toUpperCase())
            setJoinedEvent(null)
            setJoinedEventGroup(null)
          }}
          onKeyDown={event => {
            if (event.key === 'Enter') findEvent()
          }}
          placeholder="ABCDE"
          maxLength={5}
          autoCapitalize="characters"
          autoComplete="off"
        />
        {!joinedEvent && <Button title="Find Event" loading={eventLoading} loadingTitle="Finding…" feedback="press" onClick={findEvent} />}
        <ErrorText>{error}</ErrorText>

        {joinedEvent && (
          <>
            <Card>
              <Eyebrow>{joinedEvent.event_code} · {joinedEvent.scoring_basis === 'nett' ? 'NETT' : 'GROSS'}</Eyebrow>
              <Heading as="h2" size="md">{joinedEvent.name}</Heading>
              <Button title="View Live Leaderboard" variant="secondary" onClick={openEventLive} disabled={eventLoading} />
            </Card>

            {joinedEventGroup ? (
              <Card className="n-card--highlight">
                <Eyebrow>YOUR GROUP IS ALREADY ENTERED</Eyebrow>
                <Heading as="h3" size="md">Group {joinedEventGroup.group_number}</Heading>
                <Body muted>{(joinedEventGroup.players || []).map(player => player.display_name).join(' · ')}</Body>
                <Button title="Open Group" onClick={() => setScreen('event-lobby')} />
              </Card>
            ) : (
              <>
                {savedGroups.length > 0 && (
                  <div className="n-stack">
                    <span className="n-field-label">LINE-UPS</span>
                    <div className="n-pill-wrap">
                      {savedGroups.map(group => (
                        <Pill key={group.id} onClick={() => loadSavedGroupIntoEvent(group)}>
                          {group.name}
                        </Pill>
                      ))}
                    </div>
                  </div>
                )}

                <SectionTitle title="Golfers in your group" />
                <Segmented
                  label="Golfers in your group"
                  options={[2, 3, 4].map(count => ({ value: count, label: String(count), a11y: `${count} golfers` }))}
                  value={eventEntryPlayerCount}
                  onChange={setEventEntryPlayerCount}
                />
                {eventEntryPlayerNames.slice(0, eventEntryPlayerCount).map((player, playerIndex) => (
                  <Field
                    key={`event-entry-player-${playerIndex}`}
                    label={`GOLFER ${playerIndex + 1}`}
                    value={player}
                    onChange={event => updateEventEntryPlayer(playerIndex, event.target.value)}
                    placeholder={`Golfer ${playerIndex + 1}`}
                    maxLength={50}
                  />
                ))}

                <SectionTitle title="Your group's games" />
                <Body muted small>Optional. These only affect your group’s pot, not the event leaderboard.</Body>

                <Card className="n-game-card">
                  <Toggle label="Wolf" detail="3 or 4 golfers" value={eventWolfEnabled} onChange={setEventWolfEnabled} />
                  {eventWolfEnabled && (
                    <>
                      <Stepper label="Per point" value={eventWolfDollarPoint} min={0} max={100} step={0.5} onChange={setEventWolfDollarPoint} format={dollars} />
                      <Stepper label="Birdie multiplier" value={eventBirdieMultiplier} min={1} max={5} onChange={setEventBirdieMultiplier} format={value => `×${value}`} />
                      <Stepper label="Eagle multiplier" value={eventEagleMultiplier} min={1} max={5} onChange={setEventEagleMultiplier} format={value => `×${value}`} />
                    </>
                  )}
                </Card>

                <Card className="n-game-card">
                  <Toggle label="Skins" detail="Lowest unique score wins the hole" value={eventSkinsEnabled} onChange={setEventSkinsEnabled} />
                  {eventSkinsEnabled && (
                    <>
                      <Segmented
                        label="Skins mode"
                        options={[
                          { value: 'individual', label: 'Individual' },
                          { value: 'team', label: 'Team', disabled: eventEntryPlayerCount !== 4 }
                        ]}
                        value={eventSkinsMode}
                        onChange={setEventSkinsMode}
                      />
                      {eventSkinsMode === 'team' && eventEntryPlayerCount === 4 && (
                        <Segmented
                          vertical
                          label="Skins teams"
                          options={eventPairings}
                          value={eventSkinsTeamPairing}
                          onChange={setEventSkinsTeamPairing}
                        />
                      )}
                      <Stepper label="Per skin" value={eventSkinsDollar} min={0} max={100} step={0.5} onChange={setEventSkinsDollar} format={dollars} />
                      <Toggle label="Carryovers" detail="Tied holes roll into the next" value={eventSkinsCarryovers} onChange={setEventSkinsCarryovers} />
                    </>
                  )}
                </Card>

                <Card className="n-game-card">
                  <Toggle label="3-Putt Poker" detail="Earn cards, pay fines, best hand wins" value={eventPokerEnabled} onChange={setEventPokerEnabled} />
                  {eventPokerEnabled && (
                    <>
                      <Stepper label="Buy-in" value={eventPokerBuyIn} min={0} max={500} step={1} onChange={setEventPokerBuyIn} format={dollars} />
                      <Stepper label="Per fine" value={eventPokerFineValue} min={0} max={100} step={0.5} onChange={setEventPokerFineValue} format={dollars} />
                    </>
                  )}
                </Card>

                <Button title="Enter Group" loading={eventLoading} loadingTitle="Entering Group…" onClick={enterEventGroup} />
              </>
            )}

            {joinedEvent.groups.length > 0 && (
              <>
                <SectionTitle title="Groups entered" detail={`${joinedEvent.groups.length} so far`} />
                <Card>
                  {joinedEvent.groups.map(group => (
                    <Row
                      key={group.id}
                      label={`Group ${group.group_number}`}
                      note={(group.players || []).map(player => player.display_name).join(' · ')}
                    />
                  ))}
                </Card>
              </>
            )}
          </>
        )}
      </Screen>
    )
  }

  if (screen === 'event-lobby' && joinedEvent) {
    const enteredGroupCount = joinedEvent.groups.length
    const isOrganiser = Boolean(authUser?.id && joinedEvent.organiser_user_id === authUser.id)

    return (
      <Screen onBack={isOrganiser ? leaveEvent : () => setScreen('join-event')}>
        <Eyebrow>EVENT · {joinedEvent.event_code}</Eyebrow>
        <Heading>{joinedEvent.name}</Heading>
        <Body muted>
          {enteredGroupCount} group{enteredGroupCount === 1 ? '' : 's'} entered · {joinedEvent.scoring_basis === 'nett' ? 'Nett' : 'Gross'} scoring
        </Body>

        {joinedEventGroup && (
          <Card className="n-card--highlight">
            <Eyebrow>YOUR GROUP</Eyebrow>
            <Heading as="h2" size="md">Group {joinedEventGroup.group_number}</Heading>
            <Body muted>{(joinedEventGroup.players || []).map(player => player.display_name).join(' · ')}</Body>
            <Button
              title={
                joinedEventGroup.status === 'completed'
                  ? 'Review Scores'
                  : joinedEventGroup.status === 'active'
                    ? 'Continue Scoring'
                    : 'Start Scoring'
              }
              loading={eventScoreLoading}
              loadingTitle="Opening…"
              onClick={openEventScoring}
            />
            <Button title="Live Leaderboard" variant="secondary" onClick={openEventLive} />
          </Card>
        )}

        <SectionTitle title="Groups" detail={`${enteredGroupCount} entered`} />
        <Card>
          {joinedEvent.groups.length === 0 && <Body muted>No groups yet.</Body>}
          {joinedEvent.groups.map(group => (
            <Row
              key={group.id}
              label={`Group ${group.group_number}`}
              note={(group.players || []).map(player => player.display_name).join(' · ')}
            />
          ))}
        </Card>

        {!joinedEventGroup && <Button title="Open Live Leaderboard" onClick={openEventLive} />}
        <Button title="Share Event" variant="secondary" onClick={() => shareEvent(joinedEvent.event_code)} />
        {shareStatus && <Body muted small className="n-center">{shareStatus}</Body>}
        <Body muted small>
          Each group scorer enters one {joinedEvent.scoring_basis === 'nett' ? 'nett' : 'gross'} score per golfer. The event table updates automatically.
        </Body>
      </Screen>
    )
  }

  if (screen === 'event-scoring' && joinedEvent && joinedEventGroup) {
    const existingPar = (joinedEvent.holes || []).some(
      hole => Number(hole.hole_number) === Number(eventCurrentHole)
    )
    const groupHole = Number(joinedEventGroup.current_hole || 1)
    const editingEventHole = eventCurrentHole < groupHole
    const eventPar = Number(eventHolePar) || 4
    const hasSideGames = eventSideRound?.games?.length > 0
    const relativeName = value => {
      const diff = value - eventPar
      if (diff <= -3) return 'Albatross'
      if (diff === -2) return 'Eagle'
      if (diff === -1) return 'Birdie'
      if (diff === 0) return 'Par'
      if (diff === 1) return 'Bogey'
      if (diff === 2) return 'Double bogey'
      return `${diff} over`
    }

    const groupPot = hasSideGames && (
      <>
        {getEventSideGame('wolf') && (
          <>
            <SectionTitle title="Wolf Standings" detail="Points" />
            <Card>
              {getEventWolfStandings().map((row, index) => (
                <Row key={row.player.id} rank={index + 1} label={row.player.name} value={`${row.points > 0 ? '+' : ''}${row.points}`} />
              ))}
            </Card>
          </>
        )}
        {getEventSideGame('skins') && (
          <>
            <SectionTitle title="Skins Standings" detail={getSkinsSettings(eventSideRound).mode === 'team' ? 'Teams' : 'Skins won'} />
            <Card>
              {getEventSkinsStandings().map((row, index) => (
                <Row key={row.id} rank={index + 1} label={row.label} value={`${row.skins} ${row.skins === 1 ? 'skin' : 'skins'}`} />
              ))}
            </Card>
          </>
        )}
        {getEventSideGame('poker') && (
          <>
            <SectionTitle title="3-Putt Poker" detail="Live hands" />
            <Card>
              {getEventPokerStandings().map(row => (
                <div key={row.player.id} className="n-poker-player">
                  <div className="n-poker-player-top">
                    <strong>{row.rank}. {row.player.name}</strong>
                    <span className="n-row-value">
                      {row.hand ? row.hand.name : 'No hand yet'} · {row.fines} {row.fines === 1 ? 'fine' : 'fines'}
                    </span>
                  </div>
                  {row.cards.length ? <PokerHandCards cards={row.cards} hand={row.hand} /> : <Body muted small>No cards yet</Body>}
                </div>
              ))}
            </Card>
          </>
        )}
        <SectionTitle title="Group Live Pot" detail="Combined" />
        <Card>
          {getEventPotPositions().map(position => (
            <Row
              key={position.player.id}
              label={position.player.name}
              value={formatMoney(position.total)}
              valueClassName={position.total > 0 ? 'is-positive' : position.total < 0 ? 'is-negative' : ''}
            />
          ))}
        </Card>
      </>
    )

    return (
      <Screen
        onBack={() => setScreen('event-lobby')}
        backLabel="Event"
        footer={
          <div className="n-footer-stack">
            {error && <ErrorText>{error}</ErrorText>}
            <div className="n-footer-row">
              {hasSideGames ? (
                <Button title="Group Pot" variant="secondary" onClick={() => setStandingsOpen(true)} />
              ) : (
                <Button title="Live Table" variant="secondary" onClick={openEventLive} />
              )}
              <Button
                title={eventCurrentHole === 18 ? 'Finish Round' : editingEventHole ? `Save Hole ${eventCurrentHole}` : `Lock Hole ${eventCurrentHole}`}
                loading={eventScoreLoading}
                feedback="press"
                onClick={saveEventHole}
              />
            </div>
          </div>
        }
      >
        <div className="n-hole-nav">
          <button
            type="button"
            className="n-hole-arrow"
            aria-label="Previous hole"
            disabled={eventCurrentHole <= 1 || eventScoreLoading}
            onClick={() => goToEventHole(eventCurrentHole - 1)}
          >
            ‹
          </button>
          <div className="n-hole-nav-title">
            <Eyebrow>{joinedEvent.name} · GROUP {joinedEventGroup.group_number}</Eyebrow>
            <Heading aria-live="polite">Hole {eventCurrentHole}</Heading>
            <Body muted small>
              {editingEventHole
                ? `Editing · your group is on hole ${groupHole}`
                : `${eventCurrentHole} of 18 · ${joinedEvent.scoring_basis === 'nett' ? 'Nett' : 'Gross'}`}
            </Body>
          </div>
          <button
            type="button"
            className="n-hole-arrow"
            aria-label="Next hole"
            disabled={eventCurrentHole >= 18 || eventScoreLoading}
            onClick={() => goToEventHole(eventCurrentHole + 1)}
          >
            ›
          </button>
        </div>

        <div
          key={`event-hole-${eventCurrentHole}`}
          className={`n-hole-slide n-hole-slide--${holeSlideDirection('event', eventCurrentHole)}`}
          {...swipeHandlers(way => {
            const target = eventCurrentHole + (way === 'next' ? 1 : -1)
            if (target < 1 || target > 18 || eventScoreLoading) return
            haptic.tap()
            goToEventHole(target)
          })}
        >
        <Card>
          <Stepper
            label={existingPar ? 'Par (already set)' : 'Par'}
            value={eventPar}
            min={existingPar ? eventPar : 3}
            max={existingPar ? eventPar : 5}
            onChange={setEventHolePar}
          />
        </Card>

        <SectionTitle title={joinedEvent.scoring_basis === 'nett' ? 'Nett scores' : 'Gross scores'} detail="Blank counts as par" />
        <Card>
          {(joinedEventGroup.players || []).map(player => {
            const raw = eventHoleScores[player.id]
            const value = raw === '' || raw == null ? eventPar : Number(raw)
            return (
              <div key={player.id} className="n-score-row">
                <div className="n-score-row-name">
                  <strong>{player.display_name}</strong>
                  <span className={value < eventPar ? 'is-under' : ''}>{relativeName(value)}</span>
                </div>
                <div className="n-stepper n-stepper--score">
                  <button
                    type="button"
                    className="n-step n-step--large"
                    aria-label={`Decrease ${player.display_name} score`}
                    onClick={() => changeEventHoleScore(player.id, -1)}
                  >
                    −
                  </button>
                  <input
                    className="n-score-input"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    value={raw ?? ''}
                    onChange={event => setEventScoreValue(player.id, event.target.value)}
                    placeholder={String(eventPar)}
                    aria-label={`${player.display_name} score`}
                  />
                  <button
                    type="button"
                    className="n-step n-step--large"
                    aria-label={`Increase ${player.display_name} score`}
                    onClick={() => changeEventHoleScore(player.id, 1)}
                  >
                    +
                  </button>
                </div>
              </div>
            )
          })}
        </Card>

        {getEventSideGame('wolf') && (
          <>
            <SectionTitle title="Wolf" detail="Choose a partner or go alone" />
            <Card>
              <span className="n-card-label">Wolf this hole</span>
              <div className="n-pill-grid">
                {eventSideRound.players.map(player => (
                  <Pill
                    key={player.id}
                    selected={eventWolfPlayerId === player.id}
                    onClick={() => {
                      setEventWolfPlayerId(player.id)
                      if (eventWolfPartnerId === player.id) setEventWolfPartnerId('')
                    }}
                  >
                    {player.name}
                  </Pill>
                ))}
              </div>
              <span className="n-card-label">Partner</span>
              <div className="n-pill-grid">
                <Pill selected={!eventWolfPartnerId} onClick={() => setEventWolfPartnerId('')}>
                  Lone Wolf
                </Pill>
                {eventSideRound.players
                  .filter(player => player.id !== eventWolfPlayerId)
                  .map(player => (
                    <Pill key={player.id} selected={eventWolfPartnerId === player.id} onClick={() => setEventWolfPartnerId(player.id)}>
                      {player.name}
                    </Pill>
                  ))}
              </div>
            </Card>
          </>
        )}

        {getEventSideGame('skins') && (
          <Body muted small>
            Skins:{' '}
            {getSkinsSettings(eventSideRound).mode === 'team'
              ? 'best-ball team result is worked out from the scores.'
              : 'lowest unique score wins, worked out from the scores.'}
          </Body>
        )}

        {getEventSideGame('poker') && (
          <>
            <SectionTitle title="3-Putt Poker" />
            <Body muted small>
              {joinedEvent.scoring_basis === 'nett'
                ? 'Birdies, eagles and wipes come from the score'
                : 'Tap anything that happened on the hole'}
            </Body>
            <Card>
              {eventSideRound.players.map(player => {
                const selection = eventPokerSelections[player.id] || makeEmptyPokerSelection()
                const buttons = [
                  ['onePutt', '1-putt'],
                  ...(joinedEvent.scoring_basis === 'nett'
                    ? []
                    : [
                        ['nettBirdie', 'Birdie'],
                        ['nettEagle', 'Eagle'],
                        ['nettAlbatross', 'Albatross']
                      ]),
                  ['chipIn', 'Chip-in'],
                  ['threePutt', '3-putt'],
                  ['fourPutt', '4-putt'],
                  ['wipe', 'Wipe']
                ]
                return (
                  <div className="n-poker-player" key={player.id}>
                    <strong>{player.name}</strong>
                    <div className="n-pill-grid">
                      {buttons.map(([field, label]) => (
                        <Pill
                          key={field}
                          selected={Boolean(selection[field])}
                          aria-label={`${player.name} ${label}`}
                          onClick={() => {
                            setEventPokerSelections(current => {
                              const existing = current[player.id] || makeEmptyPokerSelection()
                              const next = { ...existing, [field]: !existing[field] }
                              if (field === 'threePutt' && next.threePutt) next.fourPutt = false
                              if (field === 'fourPutt' && next.fourPutt) next.threePutt = false
                              return { ...current, [player.id]: next }
                            })
                          }}
                        >
                          {label}
                        </Pill>
                      ))}
                    </div>
                  </div>
                )
              })}
            </Card>
          </>
        )}
        </div>

        <Button title="Live Leaderboard" variant="ghost" onClick={openEventLive} />

        <Sheet open={standingsOpen && hasSideGames} title="Group Pot" onClose={() => setStandingsOpen(false)}>
          {groupPot}
        </Sheet>
      </Screen>
    )
  }

  if (screen === 'event-live' && joinedEvent) {
    const leaderboard = buildEventLeaderboard(joinedEvent)
    const playersWithScores = leaderboard.filter(player => player.thru > 0).length

    return (
      <Screen
        onBack={() => setScreen(joinedEventGroup ? 'event-lobby' : 'join-event')}
        footer={
          joinedEventGroup ? (
            <Button title="Return to Scoring" loading={eventScoreLoading} loadingTitle="Opening…" onClick={openEventScoring} />
          ) : null
        }
      >
        <div className="n-live-topbar">
          <div>
            <Eyebrow>LIVE · {joinedEvent.event_code}</Eyebrow>
            <Heading>{joinedEvent.name}</Heading>
          </div>
          <span className="n-live-badge" aria-label="Live, updates automatically">
            <span className="n-live-dot" />
            LIVE
          </span>
        </div>
        <Body muted>
          {joinedEvent.scoring_basis === 'nett' ? 'Nett' : 'Gross'} · {joinedEvent.groups.length} group{joinedEvent.groups.length === 1 ? '' : 's'} · {playersWithScores} scoring
        </Body>

        <SectionTitle title="Leaderboard" detail="Thru · To par" />
        <Card>
          {leaderboard.length === 0 ? (
            <Body muted>No groups have entered yet.</Body>
          ) : (
            leaderboard.map(player => (
              <Row
                key={player.id}
                rank={player.thru > 0 ? player.position : '—'}
                label={player.display_name}
                note={`Group ${player.group_number} · ${player.thru ? `thru ${player.thru}` : 'not started'}`}
                value={formatEventToPar(player.toPar, player.thru)}
                highlight={player.thru > 0 && String(player.position).replace('T', '') === '1'}
              />
            ))
          )}
        </Card>

        <Button title="Share Event" variant="secondary" onClick={() => shareEvent(joinedEvent.event_code)} />
        {shareStatus && <Body muted small className="n-center">{shareStatus}</Body>}
        <Button
          title={eventLoading ? 'Refreshing…' : 'Refresh'}
          variant="ghost"
          disabled={eventLoading}
          onClick={async () => {
            try {
              setEventLoading(true)
              await refreshEvent(joinedEvent.id)
            } finally {
              setEventLoading(false)
            }
          }}
        />
        <Body muted small className="n-center">Scores update automatically as each group locks in a hole.</Body>
      </Screen>
    )
  }

  if (screen === 'login') {
    return (
      <Screen onBack={() => setScreen(userProfile && !pendingName && !asksToLogIn ? 'profile' : 'home')}>
        <Login
          user={authUser}
          profile={userProfile}
          pendingName={pendingName}
          actions={loginActions}
          onDone={() => setScreen('home')}
        />
      </Screen>
    )
  }

  if (screen === 'profile-setup' && !userProfile && !nameOnly) {
    return (
      <Screen onBack={() => setScreen('home')}>
        <Eyebrow>MY PROFILE</Eyebrow>
        <Heading>Make it official.</Heading>
        <Body muted>Log in with your email and your rounds, golfers and standings follow you to any phone. No password.</Body>
        <Button title="Log In With Email" onClick={openLogin} />
        <Button title="Skip, Just Use a Name" variant="ghost" onClick={() => setNameOnly(true)} />
      </Screen>
    )
  }

  if (screen === 'profile-setup') {
    return (
      <Screen
        onBack={() => {
          setError('')
          setNameOnly(false)
          setScreen(userProfile ? 'profile' : 'home')
        }}
        footer={
          <Button
            title={userProfile ? 'Save Name' : 'Create My Profile'}
            loading={authLoading}
            onClick={saveProfile}
          />
        }
      >
        <Eyebrow>MY PROFILE</Eyebrow>
        <Heading>{userProfile ? 'Change your name.' : 'Just your name, then.'}</Heading>
        <Body muted>This is the name your playing partners see.</Body>
        <Field
          label="DISPLAY NAME"
          type="text"
          autoComplete="name"
          placeholder="Ben"
          value={profileName}
          onChange={e => setProfileName(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') saveProfile()
          }}
        />
        {!loggedIn && <Body muted small>A name on its own only works on this device. You can add your email later.</Body>}
        <ErrorText>{error}</ErrorText>
      </Screen>
    )
  }

  if (screen === 'profile') {
    const golferCode = userProfile?.golfer_code || ''
    const copyGolferCode = async () => {
      try {
        await navigator.clipboard.writeText(golferCode)
        setShareStatus('Golfer code copied')
      } catch {
        setShareStatus(golferCode)
      }
    }
    const shareGolferCode = async () => {
      const text = `My THE POT golfer code is ${golferCode}`
      try {
        if (navigator.share) {
          await navigator.share({ title: 'THE POT', text })
          return
        }
        await copyGolferCode()
      } catch (err) {
        if (err?.name !== 'AbortError') await copyGolferCode()
      }
    }

    return (
      <Screen
        onBack={() => {
          setError('')
          setShareStatus('')
          setScreen('home')
        }}
      >
        <Eyebrow>MY PROFILE</Eyebrow>
        <Heading>{userProfile?.display_name || 'THE POT golfer'}</Heading>
        <Body muted>Your rounds, your regulars and your place on the table.</Body>

        <Card className="n-card--center profile-code-card">
          <Eyebrow>YOUR GOLFER CODE</Eyebrow>
          <div className="n-code-big">{golferCode || '—'}</div>
          <Body muted className="n-center">
            Share your code with the group once. After that, your rounds and results follow you no matter who keeps score.
          </Body>
          <div className="n-split profile-code-actions">
            <Button title="Copy" variant="secondary" onClick={copyGolferCode} disabled={!golferCode} />
            <Button title="Share" variant="secondary" onClick={shareGolferCode} disabled={!golferCode} />
          </div>
          {shareStatus && <Body muted small className="n-center">{shareStatus}</Body>}
        </Card>

        <div className="n-split">
          <Button
            title={seasonLoading ? 'Loading…' : 'History'}
            variant="secondary"
            onClick={() => openSeasonScreen('history')}
            disabled={seasonLoading}
          />
          <Button
            title="Standings"
            variant="secondary"
            onClick={() => openSeasonScreen('standings')}
            disabled={seasonLoading}
          />
        </div>

        <SectionTitle title="Your golf people" />
        <Card>
          <NavRow
            title="My Golfers"
            detail="Add friends by golfer code, or guests"
            onClick={() => {
              setError('')
              setScreen('golfers')
            }}
          />
          <NavRow
            title="Line-ups"
            detail="Save your usual group for quick setup"
            onClick={() => {
              setError('')
              setScreen('lineups')
            }}
          />
          <NavRow
            title="Crews"
            detail="Groups you compare on the Standings table"
            onClick={() => {
              setError('')
              setScreen('crews')
            }}
          />
        </Card>

        <SectionTitle title="Account" />
        <Button
          title="Edit Name"
          variant="secondary"
          onClick={() => {
            setError('')
            setProfileName(userProfile?.display_name || '')
            setScreen('profile-setup')
          }}
        />
        {loggedIn ? (
          <>
            <Body muted>Logged in as {authUser.email}</Body>
            <Button title="Log Out" variant="secondary" disabled={authLoading} onClick={logOut} />
          </>
        ) : (
          <>
            <Body muted>Your profile only lives on this device. Add your email so you never lose it, and can use it in the iPhone app too.</Body>
            <Button title="Add My Email" onClick={openLogin} />
          </>
        )}
        <Button title="Delete My Profile" variant="danger" disabled={authLoading} onClick={deleteProfile} />
        <ErrorText>{error}</ErrorText>
      </Screen>
    )
  }

  if (screen === 'golfers') {
    return (
      <Screen onBack={() => { setError(''); setScreen('profile') }}>
        <Eyebrow>MY PROFILE</Eyebrow>
        <Heading>My Golfers</Heading>
        <Body muted small>Add a friend by their golfer code, or add a guest, so they’re ready to pick for a round.</Body>
        <Card>
          {savedGolfers.length === 0 && <Body muted>No golfers yet.</Body>}
          {savedGolfers.map(golfer => (
            <Row
              key={golfer.id}
              label={golfer.display_name}
              note={golfer.linked_profile_id ? 'Linked by golfer code' : 'Guest'}
            />
          ))}
        </Card>
        <Field
          label="FRIEND’S GOLFER CODE"
          type="text"
          placeholder="Golfer code"
          autoCapitalize="characters"
          value={newGolferCode}
          onChange={e => setNewGolferCode(e.target.value.toUpperCase())}
          onKeyDown={e => {
            if (e.key === 'Enter') linkSavedGolferByCode()
          }}
        />
        <Button title="Add Friend" variant="secondary" loading={golfersLoading} loadingTitle="Linking…" onClick={linkSavedGolferByCode} />
        <Field
          label="GUEST NAME"
          type="text"
          placeholder="Guest golfer name"
          value={newGolferName}
          onChange={e => setNewGolferName(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') addSavedGolfer()
          }}
        />
        <Button title="Add Guest" variant="secondary" loading={golfersLoading} onClick={addSavedGolfer} />
        <ErrorText>{error}</ErrorText>
      </Screen>
    )
  }

  if (screen === 'lineups') {
    return (
      <Screen onBack={() => { setError(''); setScreen('profile') }}>
        <Eyebrow>MY PROFILE</Eyebrow>
        <Heading>Line-ups</Heading>
        <Body muted small>Save your usual line-up, then load everyone in one tap when you create a round.</Body>
        {savedGroups.map(group => (
          <Card key={group.id}>
            <Heading as="h3" size="md">{group.name}</Heading>
            <Body muted>{(group.members || []).map(member => member.display_name).join(' · ')}</Body>
            <Button title="Start Round" onClick={() => loadSavedGroup(group, true)} />
            <Button title="Remove" variant="ghost" onClick={() => removeSavedGroup(group)} disabled={groupsLoading} />
          </Card>
        ))}
        <Card>
          <Field
            label="NEW LINE-UP NAME"
            type="text"
            placeholder="e.g. Saturday Crew"
            value={newGroupName}
            onChange={e => setNewGroupName(e.target.value)}
          />
          <Body muted small>Pick 2 to 4 golfers ({newGroupSelections.length} picked)</Body>
          <div className="n-pill-wrap">
            {getGroupChoices().map(choice => (
              <Pill
                key={choice.key}
                selected={newGroupSelections.includes(choice.key)}
                onClick={() => toggleNewGroupMember(choice.key)}
              >
                {choice.display_name} · {choice.label}
              </Pill>
            ))}
          </div>
          <ErrorText>{error}</ErrorText>
          <Button title="Save Line-up" variant="secondary" loading={groupsLoading} onClick={createSavedGroup} />
        </Card>
      </Screen>
    )
  }

  if (screen === 'crews') {
    return (
      <Screen onBack={() => { setError(''); setScreen('profile') }}>
        <Eyebrow>MY PROFILE</Eyebrow>
        <Heading>Crews</Heading>
        <Body muted small>Each crew shows up as a filter on the Standings screen. Only friends added by golfer code can join.</Body>
        {golfGroups.map(group => {
          const isOwner = group.created_by === userProfile?.id
          const addableChoices = getGolfGroupChoices().filter(
            choice => !group.members.some(member => member.profile_id === choice.profile_id)
          )
          return (
            <Card key={group.id}>
              <Heading as="h3" size="md">{group.name}</Heading>
              {group.members.map(member => (
                <div key={member.profile_id} className="n-row">
                  <div className="n-row-label">
                    <strong>
                      {member.display_name}
                      {member.profile_id === group.created_by ? ' · Owner' : ''}
                    </strong>
                  </div>
                  {isOwner && member.profile_id !== group.created_by && (
                    <Button
                      title="Remove"
                      variant="ghost"
                      className="n-button--small"
                      onClick={() => removeGolfGroupMember(group, member.profile_id)}
                      disabled={golfGroupsLoading}
                    />
                  )}
                </div>
              ))}
              {isOwner && addableChoices.length > 0 && (
                <div className="n-pill-wrap">
                  {addableChoices.map(choice => (
                    <Pill
                      key={choice.profile_id}
                      onClick={() => addGolfGroupMember(group, choice.profile_id)}
                      disabled={golfGroupsLoading}
                    >
                      + {choice.display_name}
                    </Pill>
                  ))}
                </div>
              )}
              {isOwner && (
                <Button title="Remove Crew" variant="ghost" onClick={() => removeGolfGroup(group)} disabled={golfGroupsLoading} />
              )}
            </Card>
          )
        })}
        <Card>
          <Field
            label="NEW CREW NAME"
            type="text"
            placeholder="e.g. Saturday Morning Group"
            value={newGolfGroupName}
            onChange={e => setNewGolfGroupName(e.target.value)}
          />
          <div className="n-pill-wrap">
            {getGolfGroupChoices()
              .filter(choice => choice.profile_id !== userProfile?.id)
              .map(choice => (
                <Pill
                  key={choice.profile_id}
                  selected={newGolfGroupSelections.includes(choice.profile_id)}
                  onClick={() => toggleNewGolfGroupMember(choice.profile_id)}
                >
                  {choice.display_name}
                </Pill>
              ))}
          </div>
          <ErrorText>{error}</ErrorText>
          <Button title="Create Crew" variant="secondary" loading={golfGroupsLoading} onClick={createGolfGroup} />
        </Card>
      </Screen>
    )
  }

  if (screen === 'history') {
    const totalPoints = roundHistory.reduce((sum, row) => sum + Number(row.season_points || 0), 0)
    const totalPot = roundHistory.reduce((sum, row) => sum + Number(row.pot_total || 0), 0)
    const ordinal = n => (n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th')

    return (
      <Screen onBack={() => setScreen('profile')}>
        <Eyebrow>ROUND HISTORY</Eyebrow>
        <Heading>{seasonYear} rounds.</Heading>
        <Body muted>Every completed round. Every win, loss and dollar.</Body>

        <div className="n-stat-strip">
          <Card className="n-card--center"><Eyebrow>Rounds</Eyebrow><span className="n-stat">{roundHistory.length}</span></Card>
          <Card className="n-card--center"><Eyebrow>Points</Eyebrow><span className="n-stat">{totalPoints.toFixed(totalPoints % 1 ? 1 : 0)}</span></Card>
          <Card className="n-card--center"><Eyebrow>Net pot</Eyebrow><span className="n-stat">{formatMoney(totalPot)}</span></Card>
        </div>

        <Card>
          {roundHistory.length > 0 ? (
            roundHistory.map(row => {
              const roundInfo = Array.isArray(row.rounds) ? row.rounds[0] : row.rounds
              const points = Number(row.season_points || 0)
              return (
                <Row
                  key={`${row.round_id}:${row.profile_id}`}
                  label={`Round ${roundInfo?.round_code || '—'}`}
                  note={`${formatHistoryDate(row.completed_at)} · ${row.player_count} players · ${row.is_tie ? 'T' : ''}${row.final_position}${ordinal(Number(row.final_position))} · +${points.toFixed(points % 1 ? 1 : 0)} pts`}
                  value={formatMoney(row.pot_total)}
                  highlight={Number(row.pot_total) > 0}
                />
              )
            })
          ) : (
            <Body muted>Nothing on the card yet. Finish a round and it’ll show up here.</Body>
          )}
        </Card>

        <Button title={`View ${seasonYear} Standings`} variant="secondary" onClick={() => openSeasonScreen('standings')} />
      </Screen>
    )
  }

  if (screen === 'standings') {
    const activeGolfGroup = golfGroups.find(group => group.id === selectedGolfGroupId) || null
    const displayedStandings = activeGolfGroup
      ? aggregateSeasonRows(getGroupRoundRows(seasonResultRows, activeGolfGroup))
      : seasonStandings

    const myStandingIndex = displayedStandings.findIndex(row => row.profile_id === userProfile?.id)
    const myStanding = myStandingIndex >= 0 ? displayedStandings[myStandingIndex] : null
    const pts = value => value.toFixed(value % 1 ? 1 : 0)

    return (
      <Screen onBack={() => setScreen(userProfile ? 'profile' : 'home')}>
        <Eyebrow>THE POT SEASON</Eyebrow>
        <Heading>{activeGolfGroup ? activeGolfGroup.name : `${seasonYear} Standings.`}</Heading>
        <Body muted>Every round counts. Stack points across the season and see who finishes on top.</Body>

        {golfGroups.length > 0 && (
          <div className="n-pill-wrap">
            <Pill selected={!selectedGolfGroupId} onClick={() => setSelectedGolfGroupId('')}>All Golfers</Pill>
            {golfGroups.map(group => (
              <Pill key={group.id} selected={selectedGolfGroupId === group.id} onClick={() => setSelectedGolfGroupId(group.id)}>
                {group.name}
              </Pill>
            ))}
          </div>
        )}

        {myStanding && (
          <div className="n-stat-strip">
            <Card className="n-card--center"><Eyebrow>Your rank</Eyebrow><span className="n-stat">#{myStandingIndex + 1}</span></Card>
            <Card className="n-card--center"><Eyebrow>Points</Eyebrow><span className="n-stat">{pts(myStanding.points)}</span></Card>
            <Card className="n-card--center"><Eyebrow>Wins</Eyebrow><span className="n-stat">{myStanding.wins}</span></Card>
          </div>
        )}

        <Card>
          {displayedStandings.length > 0 ? (
            displayedStandings.map((row, index) => (
              <Row
                key={row.profile_id}
                rank={index + 1}
                label={`${row.display_name}${row.profile_id === userProfile?.id ? ' · You' : ''}`}
                note={`${row.rounds} ${row.rounds === 1 ? 'round' : 'rounds'} · ${row.wins} ${row.wins === 1 ? 'win' : 'wins'} · ${formatMoney(row.netPot)}`}
                value={`${pts(row.points)} pts`}
                highlight={index === 0}
              />
            ))
          ) : (
            <Body muted>
              {activeGolfGroup
                ? 'No one in this group has finished a round yet.'
                : 'The table’s empty. Finish the first round and set the benchmark.'}
            </Body>
          )}
        </Card>

        <Body muted small>How points work: 4 players — 100 / 70 / 50 / 30; 3 players — 100 / 65 / 40; 2 players — 100 / 50. Tied positions split the points for those places evenly.</Body>
        {userProfile && (
          <Button title="View My Round History" variant="secondary" onClick={() => openSeasonScreen('history')} />
        )}
      </Screen>
    )
  }

  if (screen === 'join') {
    return (
      <Screen
        onBack={() => {
          setError('')
          setScreen('home')
        }}
      >
        <Eyebrow>JOIN ROUND</Eyebrow>
        <Heading>Find the pot.</Heading>
        <Body muted>Enter the code from the scorer to follow the round live.</Body>
        <Field
          label="ROUND CODE"
          inputClassName="n-input--code"
          value={joinCode}
          onChange={e =>
            setJoinCode(
              e.target.value
                .toUpperCase()
                .replace(/[^A-Z0-9]/g, '')
                .slice(0, 4)
            )
          }
          onKeyDown={e => {
            if (e.key === 'Enter') joinRound()
          }}
          placeholder="7K3P"
          maxLength={4}
          autoCapitalize="characters"
          autoComplete="off"
          autoFocus
        />
        <ErrorText>{error}</ErrorText>
        <Button title="Join Round" loading={loading} loadingTitle="Finding Round…" feedback="press" onClick={joinRound} />
      </Screen>
    )
  }

  if (screen === 'joined' && joinedRound) {
    return (
      <Screen onBack={() => setScreen('join')}>
        <Eyebrow>ROUND FOUND</Eyebrow>
        <Heading>{joinedRound.round_code}</Heading>
        <Body muted>You’re in. Follow the round live as the scores come in.</Body>
        <div className="n-pill-wrap">
          {joinedRound.players.map(player => <Pill key={player.id}>{player.name}</Pill>)}
        </div>
        <ErrorText>{error}</ErrorText>
        <Button title="View Live Round" loading={loading} loadingTitle="Loading…" onClick={() => openLiveViewer()} />
      </Screen>
    )
  }

  if (screen === 'live-viewer' && joinedRound) {
  const hasWolf = joinedRound.games.some(game => game.game_type === 'wolf')
  const isComplete = joinedRound.status === 'completed'
  const viewerHoleSequence = buildHoleSequence(joinedRound.starting_hole)
  let viewerHoleIndex = viewerHoleSequence.findIndex(
    hole => Number(hole) === Number(joinedRound.current_hole)
  )
  if (viewerHoleIndex < 0) viewerHoleIndex = 0

  // Who has Wolf this hole and who picks it up next, from the host's rotation.
  const currentWolf =
    hasWolf && !isComplete
      ? getScheduledWolf(joinedRound, viewerHoleIndex, viewerWolfResults)
      : null
  const nextWolf =
    hasWolf && !isComplete && viewerHoleIndex + 1 < 18
      ? getScheduledWolf(joinedRound, viewerHoleIndex + 1, viewerWolfResults)
      : null

  const viewerBoard = renderRoundBoard({
    round: joinedRound,
    wolfRows: viewerWolfResults,
    skinsRows: viewerSkinsResults,
    pokerRows: viewerPokerResults,
    matchplayRows: viewerMatchplayResults,
    finished: isComplete,
    // Viewers watch the host's showdown full screen; the host paces it.
    onOpenShowdown: () => setShowdownOpen(true),
    showdownLabel: (Number(joinedRound.poker_reveal_step) || 0) > 0 ? 'Watch the Showdown' : 'Open the Showdown'
  })

  return (
    <Screen onBack={leaveViewerRound} backLabel="Home">
      <div className="n-live-topbar">
        <div>
          <Eyebrow>LIVE · {joinedRound.round_code}</Eyebrow>
          <Heading aria-live="polite">{isComplete ? 'Finished' : `Hole ${joinedRound.current_hole}`}</Heading>
        </div>
        <span className="n-live-badge" aria-label="Live, updates automatically">
          <span className="n-live-dot" />
          LIVE
        </span>
      </div>

      <div className="n-pill-wrap">
        {joinedRound.games.map(game => (
          <Pill key={game.id}>
            {GAME_LABELS[game.game_type] || game.game_type}
          </Pill>
        ))}
      </div>

      {hasWolf && !isComplete && (
        <div className="n-wolf-banner">
          <div className="n-wolf-slot is-current">
            <span className="n-wolf-slot-label">🐺 Wolf</span>
            <span className="n-wolf-slot-name">{currentWolf ? currentWolf.name : '—'}</span>
          </div>
          <div className="n-wolf-slot">
            <span className="n-wolf-slot-label">Next up</span>
            <span className="n-wolf-slot-name">{nextWolf ? nextWolf.name : 'Final hole'}</span>
          </div>
        </div>
      )}

      {/* The pot first (final standings once finished), then who pays whom,
          then each game's own scores. */}
      {viewerBoard.showdownCta}
      {viewerBoard.livePot}
      {viewerBoard.settleUp}
      {viewerBoard.wolfStandings}
      {viewerBoard.skinsStandings}
      {viewerBoard.skinsHoleByHole}
      {viewerBoard.matchplayBlock}
      {viewerBoard.pokerBlock}

      {isComplete && (
        <Card className="n-card--center n-finish-card">
          <Eyebrow>ROUND COMPLETE</Eyebrow>
          <Heading as="h2" size="md">That’s a wrap.</Heading>
          <Body muted>Settle up between yourselves. THE POT only keeps score and never moves money.</Body>
        </Card>
      )}

      <ErrorText>{error}</ErrorText>
      <Button title="Share Round" variant="secondary" onClick={() => shareRound(joinedRound.round_code)} />
      {shareStatus && <Body muted small className="n-center">{shareStatus}</Body>}
      <Button title={loading ? 'Refreshing…' : 'Refresh'} variant="ghost" onClick={refreshLiveViewer} disabled={loading} />
      <Button title="Leave Round" variant="ghost" onClick={leaveViewerRound} />
      <Body muted small className="n-center">Live view · Scores update automatically</Body>

      <PokerShowdownOverlay
        open={showdownOpen && isComplete}
        round={joinedRound}
        pokerRows={viewerPokerResults}
        isHost={false}
        onClose={closeShowdown}
      />
    </Screen>
  )
}

  if (screen === 'round' && activeRound) {
  const finished = activeRound.holeIndex >= 18

  const currentHole = finished
    ? null
    : activeRound.holeSequence[activeRound.holeIndex]

  // Locking in the 18th hole settles every game at once, so it gets its
  // own call to action instead of just counting up another hole.
  const isLastHole = activeRound.holeIndex === 17

  const hasWolf = activeRound.games.some(
    game => game.game_type === 'wolf'
  )

  const hasSkins = activeRound.games.some(
    game => game.game_type === 'skins'
  )

  const hasPoker = activeRound.games.some(
    game => game.game_type === 'poker'
  )

  const hasMatchplay = activeRound.games.some(
    game => game.game_type === 'matchplay'
  )

  // Wolf result, winning-score type and the Skins winner are all worked out
  // from the nett scores on save — nothing to preview here.
  const holeParValue = Number(holePar) || 4

  const matchplaySummary = hasMatchplay
    ? summariseMatchplay(activeRound, matchplayResults)
    : null

  const skinsCarryoversOn = hasSkins
    ? Boolean(getSkinsSettings(activeRound).carryovers)
    : false

  const currentWolf =
    hasWolf && !finished
      ? activeRound.players.find(player => player.id === wolfPlayerId) ||
        getScheduledWolf(activeRound, activeRound.holeIndex, wolfResults)
      : null

  const nextWolf =
    hasWolf && !finished && activeRound.holeIndex + 1 < 18
      ? getScheduledWolf(activeRound, activeRound.holeIndex + 1, wolfResults)
      : null

  const currentSkinValue = hasSkins
    ? getCurrentSkinsValue(activeRound, skinsResults)
    : 0

  const playedCount = finished ? 18 : activeRound.holeIndex
  const editing = editHoleIndex != null && editHoleIndex < playedCount
  const viewIndex = editing ? editHoleIndex : activeRound.holeIndex
  const viewHole = viewIndex < 18 ? activeRound.holeSequence[viewIndex] : null
  const onHole = viewHole != null
  const saveTitle = editing
    ? `Save Hole ${viewHole}`
    : isLastHole
      ? 'Lock & Settle'
      : `Lock Hole ${currentHole}`
  const showCodeBanner = codeBannerOpen && playedCount === 0 && !editing
  const scoreName = (value, par) => {
    const diff = value - par
    if (diff <= -3) return 'Albatross'
    if (diff === -2) return 'Eagle'
    if (diff === -1) return 'Birdie'
    if (diff === 0) return 'Par'
    if (diff === 1) return 'Bogey'
    if (diff === 2) return 'Double bogey'
    return `${diff} over`
  }
  const board = renderRoundBoard({
    round: activeRound,
    wolfRows: wolfResults,
    skinsRows: skinsResults,
    pokerRows: pokerResults,
    matchplayRows: matchplayResults,
    finished,
    onOpenShowdown: () => setShowdownOpen(true)
  })
  const { livePot, wolfStandings, skinsStandings, skinsHoleByHole, matchplayBlock, pokerBlock, settleUp, showdownCta } = board

  const others = activeRound.players.filter(player => player.id !== wolfPlayerId)

  return (
    <Screen
      onBack={() => setScreen('home')}
      backLabel="Home"
      toast={toast}
      footer={
        onHole ? (
          <div className="n-footer-stack">
            {error && <ErrorText>{error}</ErrorText>}
            <div className="n-footer-row">
              <Button title="Standings" variant="secondary" onClick={() => setStandingsOpen(true)} />
              <Button
                title={saveTitle}
                loading={loading}
                loadingTitle={editing ? 'Saving…' : isLastHole ? 'Settling…' : 'Locking In…'}
                feedback="press"
                onClick={editing ? saveEditedHole : saveHole}
              />
            </div>
            {editing && <Button title="Back to Current Hole" variant="ghost" onClick={() => goToHole(playedCount)} className="n-button--compact" />}
          </div>
        ) : null
      }
    >
      {showCodeBanner && (
        <Card className="n-code-banner">
          <div className="n-code-banner-text">
            <span className="n-code-banner-code">{activeRound.round_code}</span>
            <span className="n-small n-muted">Share this code so the group can follow live.</span>
          </div>
          <Button title="Share" variant="secondary" className="n-button--small" onClick={() => shareRound(activeRound.round_code)} />
          <button type="button" className="n-icon-button" aria-label="Hide round code" onClick={() => setCodeBannerOpen(false)}>
            ✕
          </button>
        </Card>
      )}
      {shareStatus && <Body muted small className="n-center">{shareStatus}</Body>}

      <div className="n-hole-nav">
        <button
          type="button"
          className="n-hole-arrow"
          aria-label="Previous hole"
          disabled={viewIndex <= 0}
          onClick={() => goToHole(viewIndex - 1)}
        >
          ‹
        </button>
        <div className="n-hole-nav-title">
          <Eyebrow>SCORING · {activeRound.round_code}</Eyebrow>
          <Heading aria-live="polite">{onHole ? `Hole ${viewHole}` : 'Finished'}</Heading>
          <Body muted small>
            {!onHole ? '18 holes scored' : editing ? 'Editing a saved hole' : `${viewIndex + 1} of 18`}
          </Body>
        </div>
        <button
          type="button"
          className="n-hole-arrow"
          aria-label="Next hole"
          disabled={viewIndex >= playedCount}
          onClick={() => goToHole(viewIndex + 1)}
        >
          ›
        </button>
      </div>

      {onHole && (
        <div
          key={`hole-${viewIndex}`}
          className={`n-hole-slide n-hole-slide--${holeSlideDirection('round', viewIndex)}`}
          {...swipeHandlers(way => {
            const target = viewIndex + (way === 'next' ? 1 : -1)
            if (target < 0 || target > playedCount) return
            haptic.tap()
            goToHole(target)
          })}
        >
          {!editing && hasWolf && (
            <div className="n-wolf-banner">
              <div className="n-wolf-slot is-current">
                <span className="n-wolf-slot-label">🐺 Wolf</span>
                <span className="n-wolf-slot-name">{currentWolf ? currentWolf.name : '—'}</span>
              </div>
              <div className="n-wolf-slot">
                <span className="n-wolf-slot-label">Next up</span>
                <span className="n-wolf-slot-name">{nextWolf ? nextWolf.name : 'Final hole'}</span>
              </div>
            </div>
          )}

          {editing && (hasPoker || hasSkins || hasWolf) && (
            <Body muted small>
              Saving changes re-scores every hole after this one{hasPoker ? ', and may change the poker cards dealt after it' : ''}.
            </Body>
          )}

          <Card>
            <Stepper label="Par" value={holeParValue} min={3} max={5} onChange={setHolePar} />
          </Card>

          <SectionTitle title="Nett scores" detail="Blank counts as par" />
          <Card>
            {activeRound.players.map(player => {
              const raw = holeScores[player.id]
              const value = raw === '' || raw == null ? holeParValue : Number(raw)
              return (
                <div key={player.id} className="n-score-row">
                  <div className="n-score-row-name">
                    <strong>{player.name}</strong>
                    <span className={value < holeParValue ? 'is-under' : ''}>{scoreName(value, holeParValue)}</span>
                  </div>
                  <div className="n-stepper n-stepper--score">
                    <button
                      type="button"
                      className="n-step n-step--large"
                      aria-label={`Decrease ${player.name} score`}
                      onClick={() => changeHoleScore(player.id, -1)}
                      disabled={value <= 1}
                    >
                      −
                    </button>
                    <input
                      className="n-score-input"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      value={raw ?? ''}
                      onChange={event => setHoleScoreValue(player.id, event.target.value)}
                      placeholder={String(holeParValue)}
                      aria-label={`${player.name} score`}
                    />
                    <button
                      type="button"
                      className="n-step n-step--large"
                      aria-label={`Increase ${player.name} score`}
                      onClick={() => changeHoleScore(player.id, 1)}
                      disabled={value >= 20}
                    >
                      +
                    </button>
                  </div>
                </div>
              )
            })}
          </Card>

          {hasWolf && (
            <>
              <SectionTitle title="Wolf" detail="Choose a partner or go alone" />
              <Card>
                <span className="n-card-label">Wolf this hole</span>
                <div className="n-pill-grid" role="radiogroup" aria-label="Wolf this hole">
                  {activeRound.players.map(player => (
                    <Pill
                      key={player.id}
                      selected={wolfPlayerId === player.id}
                      onClick={() => {
                        setWolfPlayerId(player.id)
                        setPartnerPlayerId('')
                      }}
                    >
                      {player.name}
                    </Pill>
                  ))}
                </div>
                <span className="n-card-label">Partner</span>
                <div className="n-pill-grid" role="radiogroup" aria-label="Partner">
                  <Pill selected={partnerPlayerId === ''} onClick={() => setPartnerPlayerId('')}>
                    Lone Wolf
                  </Pill>
                  {others.map(player => (
                    <Pill key={player.id} selected={partnerPlayerId === player.id} onClick={() => setPartnerPlayerId(player.id)}>
                      {player.name}
                    </Pill>
                  ))}
                </div>
              </Card>
            </>
          )}

          {hasSkins && !editing && (
            <>
              <SectionTitle title="Skins" detail={skinsCarryoversOn ? 'Ties carry over' : 'No carryovers'} />
              <Card>
                <Row label="This hole is worth" value={`${currentSkinValue} ${currentSkinValue === 1 ? 'skin' : 'skins'}`} highlight />
              </Card>
            </>
          )}

          {hasMatchplay && matchplaySummary && !editing && (
            <>
              <SectionTitle title="Team Matchplay" detail="Lunch" />
              <Card>
                <Row label={matchplaySummary.teamLabel || 'Match'} value={matchplaySummary.statusText} highlight valueClassName="n-row-value--small" />
              </Card>
            </>
          )}

          {hasPoker && (
            <>
              <SectionTitle title="3-Putt Poker" />
              <Body muted small>Birdies, eagles and wipes come from the score</Body>
              <Card>
                {activeRound.players.map(player => {
                  const selection = pokerSelections[player.id] || makeEmptyPokerSelection()
                  return (
                    <div key={player.id} className="n-poker-player">
                      <strong>{player.name}</strong>
                      <div className="n-pill-grid">
                        {[
                          ['onePutt', '1-putt'],
                          ['chipIn', 'Chip-in'],
                          ['threePutt', '3-putt'],
                          ['fourPutt', '4-putt']
                        ].map(([field, label]) => (
                          <Pill
                            key={field}
                            selected={Boolean(selection[field])}
                            onClick={() => updatePokerSelection(player.id, field)}
                            aria-label={`${player.name} ${label}`}
                          >
                            {label}
                          </Pill>
                        ))}
                      </div>
                    </div>
                  )
                })}
              </Card>
            </>
          )}
        </div>
      )}

      {finished && (
        <div className="n-hole-slide n-hole-slide--forward">
          {/* Final standings first, then who pays whom, then each game. */}
          {showdownCta}
          {livePot}
          {settleUp}
          {wolfStandings}
          {skinsStandings}
          {skinsHoleByHole}
          {matchplayBlock}
          {pokerBlock}

          <Card className="n-card--center n-finish-card">
            <Eyebrow>ROUND COMPLETE</Eyebrow>
            <Heading as="h2" size="md">That’s a wrap.</Heading>
            <Body muted>Settle up between yourselves. THE POT only keeps score and never moves money.</Body>
          </Card>
          {error && <ErrorText>{error}</ErrorText>}
          <Body muted small className="n-center">Spotted a mistake? Use the ‹ arrow to go back and fix any hole.</Body>
        </div>
      )}

      {!editing && playedCount > 0 && (
        <Button title={loading ? 'Working…' : 'Undo Last Hole'} variant="ghost" onClick={undoLastHole} disabled={loading} />
      )}
      {!editing && (
        <Button title={finished ? 'Done' : 'Leave Round'} variant="ghost" onClick={leaveRound} />
      )}
      {!editing && (
        <Button title="Share Round Code" variant="ghost" onClick={() => shareRound(activeRound.round_code)} />
      )}
      {!editing && (
        <Button title={loading ? 'Refreshing…' : 'Refresh'} variant="ghost" onClick={refreshHostRound} disabled={loading} />
      )}

      <Sheet
        open={standingsOpen}
        title={`Standings · after ${playedCount} ${playedCount === 1 ? 'hole' : 'holes'}`}
        onClose={() => setStandingsOpen(false)}
      >
        {livePot}
        {wolfStandings}
        {skinsStandings}
        {matchplayBlock}
        {pokerBlock}
      </Sheet>

      <PokerShowdownOverlay
        open={showdownOpen && hasPoker && finished}
        round={activeRound}
        pokerRows={pokerResults}
        isHost
        busy={false}
        error={error}
        onAdvance={revealNextPokerHand}
        onClose={closeShowdown}
      />
    </Screen>
  )
  }

  const pairingName = index => players[index]?.trim() || `Player ${index + 1}`
  const pairingOptions = [
    ['12v34', [0, 1], [2, 3]],
    ['13v24', [0, 2], [1, 3]],
    ['14v23', [0, 3], [1, 2]]
  ].map(([value, one, two]) => ({
    value,
    label: `${pairingName(one[0])} & ${pairingName(one[1])}  v  ${pairingName(two[0])} & ${pairingName(two[1])}`
  }))
  const dollars = value => `$${(Number(value) || 0).toFixed(2)}`

  return (
    <Screen
      onBack={() => {
        setError('')
        setScreen('home')
      }}
      footer={<Button title="Create Round" loading={loading} loadingTitle="Creating…" feedback="press" onClick={createRound} />}
    >
      <Eyebrow>NEW ROUND</Eyebrow>
      <Heading>Create the pot.</Heading>

      <SectionTitle title="Players" />
      <Segmented
        label="Number of players"
        options={[2, 3, 4].map(count => ({ value: count, label: String(count), a11y: `${count} players` }))}
        value={playerCount}
        onChange={setPlayerCount}
      />

      {userProfile && savedGroups.length > 0 && (
        <div className="n-stack">
          <span className="n-field-label">LINE-UPS</span>
          <div className="n-pill-wrap">
            {savedGroups.map(group => (
              <Pill key={group.id} onClick={() => loadSavedGroup(group)}>
                {group.name}
              </Pill>
            ))}
          </div>
        </div>
      )}

      {userProfile && (
        <div className="n-stack">
          <span className="n-field-label">QUICK SELECT</span>
          <div className="n-pill-wrap">
            {[
              { id: 'self', display_name: userProfile.display_name, profile_id: userProfile.id, isSelf: true },
              ...savedGolfers
            ].map(golfer => {
              const golferProfileId = golfer.profile_id || golfer.linked_profile_id || null
              const selected = golferProfileId
                ? playerProfileIds.slice(0, playerCount).some(id => id === golferProfileId)
                : players.slice(0, playerCount).some(
                    name => name.trim().toLowerCase() === golfer.display_name.toLowerCase()
                  )

              return (
                <Pill key={golfer.id} selected={selected} onClick={() => toggleRoundGolfer(golfer)}>
                  {golfer.display_name}
                  {golfer.isSelf ? ' · You' : ''}
                </Pill>
              )
            })}
          </div>
        </div>
      )}

      {players.slice(0, playerCount).map((player, index) => (
        <Field
          key={index}
          label={`PLAYER ${index + 1}`}
          value={player}
          onChange={e => updatePlayer(index, e.target.value)}
          placeholder={`Player ${index + 1}`}
          autoCapitalize="words"
          maxLength={50}
        />
      ))}

      <SectionTitle title="Starting hole" />
      <Stepper
        label="Tee off on"
        value={Number(startingHole) || 1}
        min={1}
        max={18}
        onChange={setStartingHole}
        format={value => `Hole ${value}`}
      />

      <SectionTitle title="Games" />

      <Card className="n-game-card">
        <Toggle label="Wolf" detail="3 or 4 players" value={wolfEnabled} onChange={setWolfEnabled} />
        {wolfEnabled && (
          <>
            <Stepper label="Per point" value={wolfDollarPoint} min={0} max={100} step={0.5} onChange={setWolfDollarPoint} format={dollars} />
            <Stepper label="Birdie multiplier" value={birdieMultiplier} min={1} max={5} onChange={setBirdieMultiplier} format={value => `×${value}`} />
            <Stepper label="Eagle multiplier" value={eagleMultiplier} min={1} max={5} onChange={setEagleMultiplier} format={value => `×${value}`} />
          </>
        )}
      </Card>

      <Card className="n-game-card">
        <Toggle label="Skins" detail="Lowest unique score wins the hole" value={skinsEnabled} onChange={setSkinsEnabled} />
        {skinsEnabled && (
          <>
            <Segmented
              label="Skins mode"
              options={[
                { value: 'individual', label: 'Individual' },
                { value: 'team', label: 'Team' }
              ]}
              value={skinsMode}
              onChange={setSkinsMode}
            />
            {skinsMode === 'team' &&
              (playerCount === 4 ? (
                <Segmented
                  vertical
                  label="Skins teams"
                  options={pairingOptions}
                  value={skinsTeamPairing}
                  onChange={setSkinsTeamPairing}
                  className="n-pairings"
                />
              ) : (
                <Body muted small>Team Skins needs 4 players.</Body>
              ))}
            <Stepper label="Per skin" value={skinsDollar} min={0} max={100} step={0.5} onChange={setSkinsDollar} format={dollars} />
            <Toggle label="Carryovers" detail="Tied holes roll into the next" value={skinsCarryovers} onChange={setSkinsCarryovers} />
          </>
        )}
      </Card>

      <Card className="n-game-card">
        <Toggle label="3-Putt Poker" detail="Earn cards, pay fines, best hand wins" value={pokerEnabled} onChange={setPokerEnabled} />
        {pokerEnabled && (
          <>
            <Stepper label="Buy-in" value={pokerBuyIn} min={0} max={500} step={1} onChange={setPokerBuyIn} format={dollars} />
            <Stepper label="Per fine" value={pokerFineValue} min={0} max={100} step={0.5} onChange={setPokerFineValue} format={dollars} />
            <Segmented
              label="When hands are shown"
              options={[
                { value: 'live', label: 'As you go' },
                { value: 'end', label: 'At the end' }
              ]}
              value={pokerRevealMode}
              onChange={setPokerRevealMode}
            />
            {pokerRevealMode === 'end' && (
              <Body muted small>
                Card and fine counts stay visible, but hands stay face down until hole 18. Then the group reveals them together, in the order the players were entered.
              </Body>
            )}
          </>
        )}
      </Card>

      <Card className="n-game-card">
        <Toggle label="Team Matchplay" detail="Best ball decides who buys lunch" value={matchplayEnabled} onChange={setMatchplayEnabled} />
        {matchplayEnabled &&
          (playerCount !== 4 ? (
            <Body muted small>Team Matchplay needs 4 players.</Body>
          ) : skinsEnabled && skinsMode === 'team' ? (
            <Body muted small>Using your Skins teams.</Body>
          ) : (
            <Segmented
              vertical
              label="Matchplay teams"
              options={pairingOptions}
              value={matchplayTeamPairing}
              onChange={setMatchplayTeamPairing}
              className="n-pairings"
            />
          ))}
      </Card>

      <ErrorText>{error}</ErrorText>
    </Screen>
  )
}

export default App