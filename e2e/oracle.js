// THE POT's rules, written out a second time on purpose.
//
// The test rounds compare what the apps show with what this file says. It must
// never import the apps' own scoring code, or a scoring bug would agree with
// itself. When a rule changes, change it here by hand as well.

const sum = list => list.reduce((a, b) => a + b, 0)
const zeroes = names => Object.fromEntries(names.map(name => [name, 0]))

// Whose turn it is to be Wolf. `order` is the round's random order. Once
// everyone has had the same number of turns, whoever is last on points is Wolf
// (ties: longest since their last turn, then the order).
export function expectedWolf(order, holeIndex, points, wolvesSoFar) {
  const evenHoles = 18 - (18 % order.length)
  if (holeIndex < evenHoles) return order[holeIndex % order.length]
  const lowest = Math.min(...order.map(name => points[name]))
  return order
    .filter(name => points[name] === lowest)
    .sort((a, b) => wolvesSoFar.lastIndexOf(a) - wolvesSoFar.lastIndexOf(b) || order.indexOf(a) - order.indexOf(b))[0]
}

export function scoreWolf(names, holes, settings) {
  const points = zeroes(names)
  let stake = 1
  for (const { scores, par, wolf, partner } of holes) {
    const side = partner ? [wolf, partner] : [wolf]
    const others = names.filter(name => !side.includes(name))
    const best = Math.min(...side.map(name => scores[name]))
    const otherBest = Math.min(...others.map(name => scores[name]))
    if (best === otherBest) {
      stake += 1
      continue
    }
    const won = best < otherBest
    const winning = Math.min(best, otherBest)
    const multiplier = winning <= par - 2 ? settings.eagle : winning === par - 1 ? settings.birdie : 1
    const unit = stake * multiplier * (won ? 1 : -1)
    // Three-player lone wolf is played for double.
    const each = names.length === 3 && !partner ? 2 : 1
    // Each opponent pays `each`; the wolf's side shares it equally, except
    // that a 2 v 1 loser pays both winners.
    const perOther = names.length === 3 && partner ? 2 : each
    others.forEach(name => { points[name] -= perOther * unit })
    side.forEach(name => { points[name] += (perOther * others.length * unit) / side.length })
    stake = 1
  }
  return points
}

const lowBall = (team, scores) => Math.min(...team.map(name => scores[name]))

export function scoreSkins(names, holes, { carryovers, teams }) {
  const skins = zeroes(names)
  const units = zeroes(names)
  let worth = 1
  for (const { scores } of holes) {
    const sides = teams || names.map(name => [name])
    const balls = sides.map(side => lowBall(side, scores))
    const low = Math.min(...balls)
    if (balls.filter(ball => ball === low).length > 1) {
      if (carryovers) worth += 1
      continue
    }
    const winners = sides[balls.indexOf(low)]
    const losers = names.filter(name => !winners.includes(name))
    winners.forEach(name => {
      skins[name] += worth
      units[name] += teams ? worth : worth * losers.length
    })
    losers.forEach(name => { units[name] -= worth })
    worth = 1
  }
  return { skins, units }
}

export function scoreMatchplay(teams, holes) {
  let lead = 0
  for (let i = 0; i < holes.length; i++) {
    lead += Math.sign(lowBall(teams[1], holes[i].scores) - lowBall(teams[0], holes[i].scores))
    const left = 18 - (i + 1)
    if (Math.abs(lead) > left) {
      const margin = left ? `${Math.abs(lead)}&${left}` : `${Math.abs(lead)} up`
      return { team: teams[lead > 0 ? 0 : 1].join(' + '), text: `Win lunch · ${margin}` }
    }
  }
  return { team: '', text: 'Match halved — split lunch' }
}

// Events scored on gross give no cards or fines for the score itself.
export function countPoker(names, holes, { nett = true } = {}) {
  const cards = zeroes(names)
  const fines = zeroes(names)
  for (const { scores, par, putts } of holes) {
    names.forEach(name => {
      const under = nett ? par - scores[name] : 0
      cards[name] += under >= 3 ? 3 : under === 2 ? 2 : under === 1 ? 1 : 0
      if (under <= -2) fines[name] += 1
      cards[name] += { '1-putt': 1, 'Chip-in': 2 }[putts[name]] || 0
      fines[name] += { '3-putt': 1, '4-putt': 2 }[putts[name]] || 0
    })
  }
  return { cards, fines }
}

export const HAND_ORDER = [
  'High Card', 'One Pair', 'Two Pair', 'Three of a Kind', 'Straight',
  'Flush', 'Full House', 'Four of a Kind', 'Straight Flush', 'Royal Flush'
]

// What each player's poker result is worth once we know who won.
export function settlePoker(names, fines, winner, { buyIn, fine }) {
  const out = zeroes(names)
  if (!winner) return out
  names.filter(name => name !== winner).forEach(name => { out[name] = -(buyIn + fines[name] * fine) })
  out[winner] = -sum(Object.values(out))
  return out
}

export const money = value => `${value > 0 ? '+' : value < 0 ? '-' : ''}$${Math.abs(value).toFixed(2)}`
