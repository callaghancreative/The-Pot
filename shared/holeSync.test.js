import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyHoleOps, holeOpRequests, isNetworkError, planHoleEdit, planHoleSave, planRoundPatch, planUndo } from './holeSync.js'

const players = [1, 2, 3, 4].map(n => ({ id: `p${n}`, name: `P${n}`, player_order: n, profile_id: `prof${n}` }))
const round = {
  id: 'r1',
  round_code: 'ABCD',
  starting_hole: 1,
  current_hole: 1,
  status: 'active',
  players,
  games: [
    { game_type: 'wolf', settings: {} },
    { game_type: 'skins', settings: { mode: 'individual', carryovers: true } },
    { game_type: 'poker', settings: {} },
    { game_type: 'matchplay', settings: { teamOneOrders: [1, 2], teamTwoOrders: [3, 4] } }
  ]
}
const empty = { scores: [], wolf: [], skins: [], poker: [], matchplay: [] }
const inputs = scores => ({ holeScores: scores, holePar: 4, wolfPlayerId: 'p1', partnerPlayerId: '', pokerSelections: {} })

// Plays holes one after another through the overlay only, as the phone does
// while it has no signal.
function playHoles(count) {
  let ops = []
  for (let i = 0; i < count; i++) {
    const view = applyHoleOps(round, empty, ops)
    const plan = planHoleSave({ round: view.round, results: view.results, holeIndex: i, inputs: inputs({ p1: String(3 + (i % 3)) }) })
    assert.ok(!plan.error, plan.error)
    ops = [...ops, plan.op]
  }
  return ops
}

test('a locked hole shows straight away: next hole, scores and every game row', () => {
  const plan = planHoleSave({ round, results: empty, holeIndex: 0, inputs: inputs({ p1: '3' }) })
  const { round: r, results } = applyHoleOps(round, empty, [plan.op])
  assert.equal(r.current_hole, 2)
  assert.equal(results.scores.length, 4)
  assert.equal(results.wolf.length, 1)
  assert.equal(results.skins.length, 1)
  assert.equal(results.poker.length, 4)
  assert.equal(results.matchplay.length, 1)
})

test('one save is one batch of writes that can go out together', () => {
  const plan = planHoleSave({ round, results: empty, holeIndex: 0, inputs: inputs({ p1: '3' }) })
  const requests = holeOpRequests(plan.op)
  assert.deepEqual(requests.map(r => r.table).sort(), ['matchplay_results', 'poker_results', 'round_hole_scores', 'rounds', 'skins_results', 'wolf_results'])
  assert.ok(requests.filter(r => r.action === 'upsert').every(r => r.onConflict))
})

test('holes queued offline carry stakes and the poker deck on from each other', () => {
  const ops = playHoles(5)
  const { round: r, results } = applyHoleOps(round, empty, ops)
  assert.equal(r.current_hole, 6)
  assert.equal(results.wolf.length, 5)
  assert.deepEqual(results.wolf.map(row => row.hole), [1, 2, 3, 4, 5])
  const dealt = results.poker.flatMap(row => row.achievements.cards)
  assert.equal(new Set(dealt).size, dealt.length)
})

test('sending an op twice changes nothing: same rows on the same keys', () => {
  const plan = planHoleSave({ round, results: empty, holeIndex: 0, inputs: inputs({ p1: '3' }) })
  const once = applyHoleOps(round, empty, [plan.op])
  const twice = applyHoleOps(round, once.results, [plan.op])
  assert.deepEqual(twice.results, once.results)
})

test('an edit re-scores later holes in one write per table', () => {
  const ops = playHoles(6)
  const view = applyHoleOps(round, empty, ops)
  const edit = planHoleEdit({ round: view.round, results: view.results, editIndex: 1, playedCount: 6, inputs: inputs({ p2: '2' }) })
  assert.ok(!edit.error)
  assert.equal(edit.op.holes.length, 5)
  const requests = holeOpRequests(edit.op)
  assert.equal(requests.filter(r => r.table === 'wolf_results').length, 1)
  assert.equal(requests.find(r => r.table === 'poker_results').rows.length, 20)
  const after = applyHoleOps(view.round, view.results, [edit.op])
  assert.equal(after.results.wolf.length, 6)
  assert.equal(after.results.scores.find(s => s.player_id === 'p2' && s.hole === 2).score, 2)
})

test('undo clears the last hole and moves the round back', () => {
  const ops = playHoles(3)
  const view = applyHoleOps(round, empty, ops)
  const undo = planUndo({ round: view.round, playedCount: 3 })
  const after = applyHoleOps(round, empty, [...ops, undo.op])
  assert.equal(after.round.current_hole, 3)
  assert.equal(after.results.wolf.length, 2)
  assert.equal(after.results.poker.length, 8)
  assert.ok(holeOpRequests(undo.op).some(r => r.action === 'delete' && r.holes[0] === 3))
})

test('hole 18 finishes the round and records season points', () => {
  const ops = playHoles(18)
  const last = ops.at(-1)
  assert.equal(last.roundPatch.status, 'completed')
  assert.equal(last.seasonRows.length, 4)
  const reveal = planRoundPatch(round, { poker_reveal_step: 1 }).op
  const after = applyHoleOps(round, empty, [...ops, reveal])
  assert.equal(after.round.status, 'completed')
  assert.equal(after.round.poker_reveal_step, 1)
})

test('ops for another round are ignored', () => {
  const plan = planHoleSave({ round, results: empty, holeIndex: 0, inputs: inputs({}) })
  const other = { ...round, id: 'r2' }
  assert.equal(applyHoleOps(other, empty, [plan.op]).results.wolf.length, 0)
})

test('lost signal is told apart from the server refusing', () => {
  assert.ok(isNetworkError(new TypeError('Network request failed')))
  assert.ok(isNetworkError({ message: 'TypeError: Failed to fetch' }))
  // The iPhone app's wording, which ends in whatever iOS says went wrong.
  assert.ok(isNetworkError({ message: 'Error: fetch failed: The network connection was lost.' }))
  assert.ok(isNetworkError({ message: 'Error: fetch failed: A server with the specified hostname could not be found.' }))
  assert.ok(!isNetworkError({ message: 'new row violates row-level security policy' }))
})
