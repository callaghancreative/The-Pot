import { test } from 'node:test'
import assert from 'node:assert/strict'
import { summariseMatchplay } from './scoring.js'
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
  assert.deepEqual(togglePokerFlag({ threePutt: true }, 'fourPutt'), { threePutt: false, fourPutt: true, onePutt: false, chipIn: false })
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

test('putt choices exclude each other and a chip-in clears putts', () => {
  let s = togglePokerFlag(undefined, 'onePutt')
  s = togglePokerFlag(s, 'threePutt')
  assert.equal(s.onePutt, false)
  assert.equal(s.threePutt, true)
  s = togglePokerFlag(s, 'chipIn')
  assert.equal(s.threePutt, false)
  assert.equal(s.chipIn, true)
  s = togglePokerFlag(s, 'chipIn')
  assert.equal(s.chipIn, false)
})

test('editing an earlier hole rebuilds later carryovers', async () => {
  const { replayFromHole, savedHoleInputs } = await import('./hole.js')
  const r = round([{ game_type: 'skins', settings: { carryovers: true } }])
  const seq = Array.from({ length: 18 }, (_, i) => i + 1)
  const results = { scores: [], skins: [], wolf: [], poker: [], matchplay: [] }
  // Hole 1 tied, hole 2 won by p1 (worth 2 skins with the carryover).
  const play = (hole, scores) => {
    Object.entries(scores).forEach(([player_id, score]) => results.scores.push({ player_id, hole, score, par: 4 }))
    const w = buildHoleWrite({ round: r, hole, holePar: 4, holeScores: scores, prior: results })
    results.skins.push(w.skinsRow)
  }
  play(1, { p1: '4', p2: '4', p3: '5', p4: '5' })
  play(2, { p1: '3', p2: '4', p3: '4', p4: '4' })
  assert.equal(results.skins[1].skins_won, 2)
  // Edit hole 1 so p2 wins it outright: hole 2 is then worth just 1.
  const inputs = { ...savedHoleInputs(r, results, 1), holeScores: { p1: '4', p2: '3', p3: '5', p4: '5' } }
  const out = replayFromHole({ round: r, results, sequence: seq, editIndex: 0, playedCount: 2, inputs })
  assert.equal(out.writes[0].write.skinsRow.winner_player_id, 'p2')
  assert.equal(out.writes[1].write.skinsRow.skins_won, 1)
})

test('matchplay carries the lead past hole 18 when the round starts on hole 10', () => {
  const r = { ...round([{ game_type: 'matchplay', settings: {} }]), starting_hole: 10 }
  const matchplay = []
  const play = hole => {
    const w = buildHoleWrite({ round: r, hole, holePar: 4, holeScores: { p1: '3', p2: '4', p3: '4', p4: '4' }, prior: { matchplay } })
    if (w.matchplayRow) matchplay.push(w.matchplayRow)
  }
  // Team one wins every hole, so the match is over 10&8 on hole 1.
  ;[10, 11, 12, 13, 14, 15, 16, 17, 18, 1, 2, 3].forEach(play)
  assert.equal(matchplay.length, 10)
  assert.equal(matchplay.at(-1).lead_amount, 10)
  assert.equal(matchplay.at(-1).decided, true)
  assert.equal(summariseMatchplay(r, matchplay).statusText, 'Win lunch · 10&8')
})

test('correcting a hole in a gross event keeps nett cards and wipes out of every hole', async () => {
  const { replayFromHole } = await import('./hole.js')
  const r = round([{ game_type: 'poker', settings: {} }])
  const scores = [1, 2].flatMap(hole => players.map((p, i) => ({ player_id: p.id, hole, score: [2, 3, 4, 7][i], par: 4 })))
  const inputs = { holeScores: { p1: '2', p2: '3', p3: '4', p4: '7' }, holePar: 4, pokerSelections: { p3: { onePutt: true } } }
  const replay = applyNettPokerFlags => replayFromHole({ round: r, results: { scores }, sequence: [1, 2], editIndex: 0, playedCount: 2, inputs, applyNettPokerFlags })
  const events = out => out.writes.map(({ write }) => write.pokerRows.map(row => row.achievements.events))
  assert.deepEqual(events(replay(false)), [[[], [], ['one_putt'], []], [[], [], [], []]])
  assert.deepEqual(events(replay(true))[1], [['nett_eagle'], ['nett_birdie'], [], ['wipe']])
})
