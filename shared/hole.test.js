import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildHoleWrite, buildSeasonRows, currentWolfStake, readRoundHole, togglePokerFlag } from './hole.js'

const players = [1, 2, 3, 4].map(n => ({ id: `p${n}`, name: `P${n}`, player_order: n, profile_id: n < 4 ? `prof${n}` : null }))
const round = games => ({ id: 'r1', round_code: 'ABCD', players, games })

test('blank scores count as par and a birdie by the wolf side doubles', () => {
  const r = round([{ game_type: 'wolf', settings: { birdieMultiplier: 2 } }])
  const out = buildHoleWrite({
    round: r, hole: 1, holePar: 4,
    holeScores: { p1: '3' },
    wolfPlayerId: 'p1', partnerPlayerId: 'p2',
    prior: { wolf: [{ result: 'tie' }] }
  })
  assert.equal(out.scoreRows.find(s => s.player_id === 'p2').score, 4)
  assert.equal(out.wolfRow.result, 'win')
  assert.equal(out.wolfRow.multiplier, 2)
  assert.equal(out.wolfRow.stake, 2)
})

test('rejects an out-of-range score', () => {
  const out = buildHoleWrite({ round: round([]), hole: 1, holePar: 4, holeScores: { p1: '25' } })
  assert.ok(out.error)
})

test('skins carryover value lands on the winner', () => {
  const r = round([{ game_type: 'skins', settings: { carryovers: true } }])
  const out = buildHoleWrite({ round: r, hole: 3, holePar: 4, holeScores: { p3: '3' }, prior: { skins: [{ skins_won: 0 }, { skins_won: 0 }] } })
  assert.equal(out.skinsRow.winner_player_id, 'p3')
  assert.equal(out.skinsRow.skins_won, 3)
})

test('poker deals from the seeded deck continuing after cards already dealt', () => {
  const r = round([{ game_type: 'poker', settings: {} }])
  const first = buildHoleWrite({ round: r, hole: 1, holePar: 4, holeScores: { p1: '3' }, pokerSelections: { p2: { onePutt: true } } })
  const dealt = first.pokerRows.flatMap(row => row.achievements.cards)
  assert.equal(dealt.length, 2)
  const second = buildHoleWrite({ round: r, hole: 2, holePar: 4, holeScores: { p1: '3' }, prior: { poker: first.pokerRows } })
  assert.notEqual(second.pokerRows[0].achievements.cards[0], dealt[0])
  // a nett double bogey is a wipe (fine)
  const wipe = buildHoleWrite({ round: r, hole: 1, holePar: 4, holeScores: { p4: '6' } })
  assert.equal(wipe.pokerRows[3].fines, 1)
})

test('helpers', () => {
  assert.equal(currentWolfStake([{ result: 'win' }, { result: 'tie' }, { result: 'tie' }]), 3)
  assert.deepEqual(togglePokerFlag({ threePutt: true }, 'fourPutt'), { threePutt: false, fourPutt: true })
  assert.deepEqual(readRoundHole([{ hole: 5, player_id: 'p1', score: 4, par: 3 }], 5), { scores: { p1: '4' }, par: 3 })
})

test('season rows average points for ties and skip unlinked players', () => {
  const r = round([{ game_type: 'wolf', settings: { dollarsPerPoint: 1 } }])
  const rows = buildSeasonRows(r, [{ result: 'win', wolf_player_id: 'p1', partner_player_id: 'p2', stake: 1, multiplier: 1 }], [], [], new Date('2026-06-01'))
  assert.equal(rows.length, 3)
  const p1 = rows.find(row => row.profile_id === 'prof1')
  assert.equal(p1.season_points, 85)
  assert.equal(p1.is_tie, true)
})

test('gross events skip the nett poker pickups', () => {
  const r = round([{ game_type: 'poker', settings: {} }])
  const out = buildHoleWrite({ round: r, hole: 1, holePar: 4, holeScores: { p1: '3', p2: '7' }, applyNettPokerFlags: false })
  assert.equal(out.pokerRows[0].cards_earned, 0)
  assert.equal(out.pokerRows[1].fines, 0)
})

test('poker keeps dealing past 52 cards from a fresh deck', () => {
  const r = round([{ game_type: 'poker', settings: {} }])
  const prior = [{ hole: 1, cards_earned: 51 }]
  const out = buildHoleWrite({ round: r, hole: 2, holePar: 4, holeScores: { p1: '1' }, prior: { poker: prior } })
  assert.ok(!out.error)
  assert.equal(out.pokerRows[0].achievements.cards.length, 3)
})

test('re-saving a hole ignores rows already saved for it', () => {
  const r = round([{ game_type: 'wolf', settings: {} }, { game_type: 'skins', settings: { carryovers: true } }])
  const prior = { wolf: [{ hole: 1, result: 'tie' }, { hole: 2, result: 'tie' }], skins: [{ hole: 1, skins_won: 0 }, { hole: 2, skins_won: 0 }] }
  const out = buildHoleWrite({ round: r, hole: 2, holePar: 4, holeScores: { p1: '3' }, wolfPlayerId: 'p1', prior })
  assert.equal(out.wolfRow.stake, 2)
  assert.equal(out.skinsRow.skins_won, 2)
})
