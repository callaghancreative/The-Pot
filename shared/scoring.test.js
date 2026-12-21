// Run with: node --test shared/
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  calculateWolfPoints,
  getScheduledWolf,
  makeRandomWolfOrder,
  getWolfOrderPlayers,
  getCurrentSkinsValue,
  calculateSkinsTotals,
  deriveSkinsWinnerId,
  deriveWolfOutcome,
  evaluateFiveCardHand,
  getBestPokerHand,
  createPokerDeck,
  calculatePokerSelection,
  nextMatchplayState,
  deriveMatchplayHole,
  buildHoleSequence,
  calculateCombinedPositions,
  calculateSkinsDollarPositions,
  getSkinsTeams,
  buildSettlementPayments,
  nettPokerFlagsFromScore
} from './scoring.js'

const players = n =>
  Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, name: `P${i + 1}`, player_order: i + 1 }))

const round = (n, games = []) => ({ players: players(n), games })

test('4-player wolf: lone wolf win pays 3x, opponents lose 1x', () => {
  const r = round(4)
  const totals = calculateWolfPoints(r, [
    { result: 'win', wolf_player_id: 'p1', partner_player_id: null, stake: 1, multiplier: 1 }
  ])
  assert.deepEqual(totals, { p1: 3, p2: -1, p3: -1, p4: -1 })
})

test('4-player wolf: partnered loss with multiplier', () => {
  const totals = calculateWolfPoints(round(4), [
    { result: 'loss', wolf_player_id: 'p1', partner_player_id: 'p2', stake: 1, multiplier: 2 }
  ])
  assert.deepEqual(totals, { p1: -2, p2: -2, p3: 2, p4: 2 })
})

test('3-player wolf: pair win, solo pays 2', () => {
  const totals = calculateWolfPoints(round(3), [
    { result: 'win', wolf_player_id: 'p1', partner_player_id: 'p2', stake: 1, multiplier: 1 }
  ])
  assert.deepEqual(totals, { p1: 1, p2: 1, p3: -2 })
})

test('wolf ties score nothing and totals always sum to zero', () => {
  const totals = calculateWolfPoints(round(4), [
    { result: 'tie', wolf_player_id: 'p1', stake: 1, multiplier: 1 },
    { result: 'win', wolf_player_id: 'p2', partner_player_id: 'p4', stake: 2, multiplier: 1 }
  ])
  assert.equal(Object.values(totals).reduce((a, b) => a + b, 0), 0)
})

test('wolf rotation follows player order, comeback holes go to the lowest', () => {
  const r = round(4)
  assert.equal(getScheduledWolf(r, 0).id, 'p1')
  assert.equal(getScheduledWolf(r, 5).id, 'p2')
  const results = Array.from({ length: 16 }, (_, i) => ({
    result: i === 0 ? 'win' : 'tie',
    wolf_player_id: `p${(i % 4) + 1}`,
    partner_player_id: null,
    stake: 1,
    multiplier: 1
  }))
  // p1 won a lone wolf, the other three are tied lowest; p2 waited longest.
  assert.equal(getScheduledWolf(r, 16, results).id, 'p2')
})

test('wolf rotation follows the saved random wolfOrder', () => {
  const r = round(4)
  r.games = [{ game_type: 'wolf', settings: { wolfOrder: [3, 1, 4, 2] } }]
  assert.deepEqual(getWolfOrderPlayers(r).map(p => p.id), ['p3', 'p1', 'p4', 'p2'])
  assert.equal(getScheduledWolf(r, 0).id, 'p3')
  assert.equal(getScheduledWolf(r, 1).id, 'p1')
  assert.equal(getScheduledWolf(r, 7).id, 'p2')
  // A bad saved order falls back to entered order.
  r.games[0].settings.wolfOrder = [1, 1, 2, 3]
  assert.equal(getScheduledWolf(r, 0).id, 'p1')
})

test('makeRandomWolfOrder shuffles every player in once', () => {
  for (let n = 3; n <= 4; n++) {
    for (let i = 0; i < 50; i++) {
      assert.deepEqual([...makeRandomWolfOrder(n)].sort(), Array.from({ length: n }, (_, k) => k + 1))
    }
  }
  const firsts = new Set(Array.from({ length: 200 }, () => makeRandomWolfOrder(4)[0]))
  assert.equal(firsts.size, 4)
})

test('deriveWolfOutcome compares best balls and flags birdies', () => {
  const out = deriveWolfOutcome({
    players: players(4),
    wolfPlayerId: 'p1',
    partnerPlayerId: 'p2',
    scoreByPlayerId: { p1: 5, p2: 3, p3: 4, p4: 4 },
    par: 4
  })
  assert.equal(out.result, 'win')
  assert.equal(out.scoreType, 'birdie')
})

test('skins carry over while holes are halved', () => {
  const r = round(4, [{ game_type: 'skins', settings: { carryovers: true } }])
  assert.equal(getCurrentSkinsValue(r, [{ skins_won: 1 }, { skins_won: 0 }, { skins_won: 0 }]), 3)
  const noCarry = round(4, [{ game_type: 'skins', settings: { carryovers: false } }])
  assert.equal(getCurrentSkinsValue(noCarry, [{ skins_won: 0 }]), 1)
})

test('skins winner needs a unique low score', () => {
  const ps = players(3)
  assert.equal(deriveSkinsWinnerId({ players: ps, scoreByPlayerId: { p1: 4, p2: 3, p3: 5 } }), 'p2')
  assert.equal(deriveSkinsWinnerId({ players: ps, scoreByPlayerId: { p1: 3, p2: 3, p3: 5 } }), '')
})

test('team skins totals credit both team members', () => {
  const r = round(4, [{ game_type: 'skins', settings: { mode: 'team', teamOneOrders: [1, 3], teamTwoOrders: [2, 4] } }])
  const totals = calculateSkinsTotals(r, [{ winner_team: 'team1', skins_won: 2 }])
  assert.deepEqual(totals, { p1: 2, p2: 0, p3: 2, p4: 0 })
})

test('poker hand ranking', () => {
  assert.equal(evaluateFiveCardHand(['AS', 'KS', 'QS', 'JS', 'TS']).category, 8)
  assert.equal(evaluateFiveCardHand(['2S', '2H', '2D', '9C', '9S']).name, 'Full House')
  assert.equal(evaluateFiveCardHand(['2S', '3H', '4D', '5C', 'AS']).name, 'Straight')
  assert.equal(getBestPokerHand(['2S', '2H', '7D', '9C', 'KS', 'KH', '4C']).name, 'Two Pair')
})

test('poker deck is a deterministic shuffle of 52 unique cards', () => {
  const a = createPokerDeck('round-123')
  assert.equal(new Set(a).size, 52)
  assert.deepEqual(a, createPokerDeck('round-123'))
  assert.notDeepEqual(a, createPokerDeck('round-456'))
})

test('poker selection counts cards and fines', () => {
  const out = calculatePokerSelection({ onePutt: true, chipIn: true, threePutt: true, wipe: true })
  assert.equal(out.cards, 3)
  assert.equal(out.fines, 2)
})

test('nett poker flags from score', () => {
  assert.deepEqual(nettPokerFlagsFromScore(3, 4), { nettBirdie: true, nettEagle: false, nettAlbatross: false, wipe: false })
  assert.equal(nettPokerFlagsFromScore(6, 4).wipe, true)
})

test('matchplay closes out when the lead exceeds holes left', () => {
  const teams = [
    { id: 'team1', players: [{ id: 'a' }, { id: 'b' }] },
    { id: 'team2', players: [{ id: 'c' }, { id: 'd' }] }
  ]
  assert.equal(deriveMatchplayHole(teams, { a: 4, b: 5, c: 4, d: 4 }).holeWinner, 'halved')
  const state = nextMatchplayState({ lead_team: 'team1', lead_amount: 3 }, 'team1', 14)
  assert.equal(state.leadAmount, 4)
  assert.equal(state.holesRemaining, 3)
  assert.equal(state.decided, true)
})

test('hole sequence wraps from a shotgun start', () => {
  const seq = buildHoleSequence(10)
  assert.equal(seq.length, 18)
  assert.equal(seq[0], 10)
  assert.equal(seq[8], 18)
  assert.equal(seq[9], 1)
})

test('settlement nets everything into the fewest simple payments', () => {
  const r = round(4, [{ game_type: 'wolf', settings: { dollarsPerPoint: 5 } }])
  const combined = calculateCombinedPositions(
    r,
    [{ result: 'win', wolf_player_id: 'p1', partner_player_id: null, stake: 1, multiplier: 1 }],
    [],
    []
  )
  assert.equal(combined.p1.total, 15)
  const payments = buildSettlementPayments(r, combined)
  assert.equal(payments.length, 3)
  assert.ok(payments.every(p => p.to.id === 'p1' && p.amount === 5))
})

test('five of one rank (two decks) scores as Four of a Kind', () => {
  const hand = evaluateFiveCardHand(['AS', 'AS', 'AH', 'AD', 'AC'])
  assert.equal(hand.name, 'Four of a Kind')
})

test('a skin is paid by every other player: 4 players, $2 a skin', () => {
  const players = ['a', 'b', 'c', 'd'].map((id, i) => ({ id, name: id, player_order: i + 1 }))
  const round = { players, games: [{ game_type: 'skins', settings: { mode: 'individual', dollarsPerSkin: 2, carryovers: true } }] }
  // a wins 1 skin; then a tie; then b wins the carried 2 skins.
  const results = [
    { hole: 1, winner_player_id: 'a', skins_won: 1 },
    { hole: 2, winner_player_id: null, skins_won: 0 },
    { hole: 3, winner_player_id: 'b', skins_won: 2 }
  ]
  const pos = calculateSkinsDollarPositions(round, results)
  // a: +3 players x $2, then pays b 2 skins x $2 => +6 - 4 = +2
  assert.equal(pos.a, 2)
  // b: pays a $2, collects 2 skins x $2 from 3 players => -2 + 12 = +10
  assert.equal(pos.b, 10)
  assert.equal(pos.c, -6)
  assert.equal(pos.d, -6)
  assert.equal(pos.a + pos.b + pos.c + pos.d, 0)
})

test('team skins: each player on the losing team pays one skin', () => {
  const players = ['a', 'b', 'c', 'd'].map((id, i) => ({ id, name: id, player_order: i + 1 }))
  const round = { players, games: [{ game_type: 'skins', settings: { mode: 'team', pairing: '12v34', dollarsPerSkin: 5 } }] }
  const teams = getSkinsTeams(round)
  const pos = calculateSkinsDollarPositions(round, [{ hole: 1, winner_team: teams[0].id, skins_won: 1 }])
  assert.deepEqual([pos.a, pos.b, pos.c, pos.d], [5, 5, -5, -5])
})
