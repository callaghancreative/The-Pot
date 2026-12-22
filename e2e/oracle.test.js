// Hand-worked holes that pin the second copy of the rules. Run: node --test e2e/*.test.js
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { countPoker, expectedWolf, scoreMatchplay, scoreSkins, scoreWolf, settlePoker } from './oracle.js'

const four = ['A', 'B', 'C', 'D']
const three = ['A', 'B', 'C']
const hole = (list, extra = {}) => ({ par: 4, putts: {}, scores: Object.fromEntries(list.map((s, i) => [four[i], s])), ...extra })
const x = { birdie: 2, eagle: 3 }

test('wolf: four players', () => {
  assert.deepEqual(scoreWolf(four, [hole([4, 5, 5, 5], { wolf: 'A' })], x), { A: 3, B: -1, C: -1, D: -1 })
  assert.deepEqual(scoreWolf(four, [hole([5, 5, 4, 5], { wolf: 'A', partner: 'B' })], x), { A: -1, B: -1, C: 1, D: 1 })
})

test('wolf: three players', () => {
  assert.deepEqual(scoreWolf(three, [hole([4, 5, 5], { wolf: 'A' })], x), { A: 4, B: -2, C: -2 })
  assert.deepEqual(scoreWolf(three, [hole([4, 5, 5], { wolf: 'A', partner: 'B' })], x), { A: 1, B: 1, C: -2 })
})

test('wolf: a tie adds to the stake and a birdie doubles it', () => {
  const holes = [hole([4, 4, 4, 4], { wolf: 'A' }), hole([3, 4, 4, 4], { wolf: 'A', partner: 'B' })]
  assert.deepEqual(scoreWolf(four, holes, x), { A: 4, B: 4, C: -4, D: -4 })
})

test('wolf: comeback holes go to the lowest, then the longest wait', () => {
  const wolves = Array.from({ length: 16 }, (_, i) => four[i % 4])
  assert.equal(expectedWolf(four, 16, { A: 0, B: -2, C: 3, D: -1 }, wolves), 'B')
  assert.equal(expectedWolf(four, 16, { A: 3, B: -1, C: -1, D: -1 }, wolves), 'B')
})

test('skins: carryover, and every other player pays', () => {
  const { skins, units } = scoreSkins(four, [hole([4, 4, 5, 5]), hole([3, 4, 4, 4])], { carryovers: true })
  assert.deepEqual(skins, { A: 2, B: 0, C: 0, D: 0 })
  assert.deepEqual(units, { A: 6, B: -2, C: -2, D: -2 })
})

test('matchplay closes out early', () => {
  const holes = Array.from({ length: 18 }, () => hole([3, 4, 4, 4]))
  assert.deepEqual(scoreMatchplay([['A', 'B'], ['C', 'D']], holes), { team: 'A + B', text: 'Win lunch · 10&8' })
})

test('poker: cards, fines and the pot', () => {
  const { cards, fines } = countPoker(four, [hole([2, 3, 6, 4], { putts: { A: '1-putt', D: '4-putt' } })])
  assert.deepEqual(cards, { A: 3, B: 1, C: 0, D: 0 })
  assert.deepEqual(fines, { A: 0, B: 0, C: 1, D: 2 })
  assert.deepEqual(settlePoker(four, fines, 'A', { buyIn: 10, fine: 1 }), { A: 33, B: -10, C: -11, D: -12 })
})
