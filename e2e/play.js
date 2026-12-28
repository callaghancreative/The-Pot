// Plays one full round through an app's real screens, the way a scorer would,
// and compares what it shows with oracle.js. Works on both apps: they share
// their wording and accessible names, and differ only in how a score is typed.
import {
  HAND_ORDER, countPoker, expectedWolf, money, scoreMatchplay, scoreSkins, scoreWolf, settlePoker
} from './oracle.js'

const NAMES = ['Ann', 'Bob', 'Cat', 'Dan']

export const SCENARIOS = [
  { name: 'four players, every game', players: 4, start: 1, wolf: true, skins: { carryovers: true }, poker: 'At the end', matchplay: true },
  { name: 'three players, hole 10 start, fixing an old hole', players: 3, start: 10, wolf: true, skins: { carryovers: false }, poker: 'As you go', edit: 7 },
  { name: 'four players, hole 10 start, team skins and matchplay', players: 4, start: 10, wolf: true, skins: { carryovers: true, team: true }, matchplay: true },
  { name: 'two players, skins and poker', players: 2, start: 1, skins: { carryovers: true }, poker: 'As you go' },
  { name: 'nett event with every side game, correcting hole 1', event: true, basis: 'nett' },
  { name: 'gross event with every side game, correcting hole 1', event: true, basis: 'gross' }
]

export function seededRandom(text) {
  let seed = 7
  for (const char of text) seed = Math.imul(seed ^ char.charCodeAt(0), 16777619) >>> 0
  return () => {
    seed = (seed + 0x6d2b79f5) >>> 0
    let v = Math.imul(seed ^ (seed >>> 15), seed | 1)
    v ^= v + Math.imul(v ^ (v >>> 7), v | 61)
    return ((v ^ (v >>> 14)) >>> 0) / 4294967296
  }
}

export async function playRound({ page, app, scenario, random, problems }) {
  const names = NAMES.slice(0, scenario.players)
  const teams = [names.slice(0, 2), names.slice(2)]
  const pick = list => list[Math.floor(random() * list.length)]
  const named = (role, name) => page.getByRole(role, { name, exact: true })
  const check = (what, shown, expected) => {
    if (JSON.stringify(shown) !== JSON.stringify(expected)) {
      problems.push(`${what}: the app shows ${JSON.stringify(shown)}, the rules say ${JSON.stringify(expected)}`)
    }
  }
  const text = async () => (await page.locator('body').innerText()).replace(/\s+/g, ' ')

  // The web's switches are inputs beside their label; the phone app's are whole rows.
  const toggle = async (label, on) => {
    const control = app === 'web'
      ? page.locator('label, .n-toggle, .n-row').filter({ has: page.getByRole('switch') }).filter({ hasText: label }).last().getByRole('switch')
      : page.getByRole('switch', { name: label, exact: true }).first().locator('input')
    if ((await control.isChecked()) !== on) await page.getByText(label, { exact: true }).last().click()
    if ((await control.isChecked()) !== on) throw new Error(`Could not switch ${label} ${on ? 'on' : 'off'}`)
  }
  const step = async (label, times) => {
    const plus = times > 0
    const button = app === 'web'
      ? named('button', `${plus ? 'Increase' : 'Decrease'} ${label}`)
      : page.getByRole('slider', { name: label, exact: true }).getByText(plus ? '+' : '−', { exact: true })
    for (let i = 0; i < Math.abs(times); i++) await button.click()
  }

  // --- New round ---
  // New devices open on the login screen.
  const skip = page.getByText('Continue Without Login', { exact: true })
  const create = page.getByText('Create Round', { exact: true }).first()
  await skip.or(create).first().waitFor()
  if (await skip.isVisible()) await skip.click()
  await create.click()
  await named('radio', `${names.length} players`).click()
  for (const [i, name] of names.entries()) await page.getByPlaceholder(`Player ${i + 1}`, { exact: true }).fill(name)
  await step('Tee off on', scenario.start - 1)
  await toggle('Wolf', Boolean(scenario.wolf))
  await toggle('Skins', Boolean(scenario.skins))
  if (scenario.skins) {
    if (scenario.skins.team) await named('radio', 'Team').click()
    await toggle('Carryovers', scenario.skins.carryovers)
  }
  await toggle('3-Putt Poker', Boolean(scenario.poker))
  if (scenario.poker) await named('radio', scenario.poker).click()
  if (names.length === 4) await toggle('Team Matchplay', Boolean(scenario.matchplay))
  await page.getByText('Create Round', { exact: true }).last().click()

  // --- Eighteen holes ---
  const holes = []
  const order = []
  const wolfRules = { birdie: 2, eagle: 3 }

  for (let i = 0; i < 18; i++) {
    const number = ((scenario.start - 1 + i) % 18) + 1
    await page.getByText(`${i + 1} of 18`, { exact: true }).waitFor()
    const lockName = i === 17 ? 'Lock & Settle' : `Lock Hole ${number}`
    await named('button', lockName).waitFor()
    const opened = Date.now()

    const hole = { par: pick([3, 4, 4, 5]), scores: {}, putts: {}, wolf: null, partner: null }
    await step('Par', hole.par - 4)

    if (scenario.wolf) {
      const banner = (await text()).match(/🐺 WOLF (\w+)/)
      const shown = banner?.[1]
      if (i < names.length) {
        if (order.includes(shown)) problems.push(`Hole ${number}: ${shown} is Wolf twice before everyone has had a turn`)
        order.push(shown)
      } else {
        const points = scoreWolf(names, holes, wolfRules)
        check(`Wolf on hole ${number}`, shown, expectedWolf(order, i, points, holes.map(h => h.wolf)))
      }
      hole.wolf = shown
      hole.partner = pick([null, ...names.filter(name => name !== shown)])
      if (hole.partner) {
        const group = page.getByRole('radiogroup', { name: app === 'web' ? 'Partner' : 'Wolf partner', exact: true })
        await group.getByText(hole.partner, { exact: true }).click()
      }
    }

    for (const name of names) {
      hole.scores[name] = Math.max(1, hole.par + pick([-3, -2, -1, -1, 0, 0, 0, 1, 1, 2, 3]))
      await enterScore(name, hole.scores[name], hole.par)
      hole.putts[name] = scenario.poker ? pick([null, null, null, '1-putt', '3-putt', '4-putt', 'Chip-in']) : null
      if (hole.putts[name]) await page.getByLabel(new RegExp(`^${name} ${hole.putts[name]}`)).click()
    }

    holes.push(hole)
    // The phone app ignores a second lock within 0.9 seconds (a double tap).
    await page.waitForTimeout(Math.max(0, 1000 - (Date.now() - opened)))
    await named('button', lockName).click()

    if (scenario.edit === i + 1) {
      // Go back two holes, change one score, and carry on.
      await page.getByText(`${i + 2} of 18`, { exact: true }).waitFor()
      const target = i - 1
      const oldNumber = ((scenario.start - 1 + target) % 18) + 1
      await named('button', 'Previous hole').click()
      await page.getByText(`Hole ${oldNumber + 1 > 18 ? 1 : oldNumber + 1}`, { exact: true }).first().waitFor()
      await named('button', 'Previous hole').click()
      await page.getByText(`Hole ${oldNumber}`, { exact: true }).first().waitFor()
      await page.waitForTimeout(400)
      const old = holes[target]
      const name = names[1]
      old.scores[name] += 1
      await step(`${name} score`, 1)
      await page.waitForTimeout(1000)
      await named('button', `Save Hole ${oldNumber}`).click()
      await page.waitForTimeout(400)
      const back = page.getByRole('button', { name: 'Back to Current Hole' })
      if (await back.isVisible()) await back.click()
    }
  }

  async function enterScore(name, score, par) {
    if (app === 'web') await page.getByLabel(`${name} score`, { exact: true }).fill(String(score))
    else await step(`${name} score`, score - par)
  }

  // --- What the finished round should say ---
  const wolf = scenario.wolf ? scoreWolf(names, holes, wolfRules) : null
  const skins = scenario.skins
    ? scoreSkins(names, holes, { carryovers: scenario.skins.carryovers, teams: scenario.skins.team ? teams : null })
    : null
  const poker = scenario.poker ? countPoker(names, holes) : null

  await page.getByText('Final Standings', { exact: true }).first().waitFor()

  if (scenario.poker === 'At the end') {
    const before = await text()
    const section = before.slice(before.lastIndexOf('3-Putt Poker'))
    names.forEach(name => {
      const shown = section.match(new RegExp(`${name} (\\d+) cards? · (\\d+) fines?`))
      check(`${name}'s cards and fines`, shown && [Number(shown[1]), Number(shown[2])], [poker.cards[name], poker.fines[name]])
    })
    await named('button', 'Start the Showdown').click()
    for (const [i, name] of names.entries()) {
      await page.getByText(`PLAYER ${i + 1} OF ${names.length}`, { exact: true }).waitFor()
      if (poker.cards[name]) await named('button', 'Turn All Cards').click()
      else await named('button', 'Next').click()
      if (poker.cards[name]) {
        const next = i === names.length - 1 ? /Reveal the Winner/ : new RegExp(`Next: ${names[i + 1]}`)
        await page.getByRole('button', { name: next }).click()
      }
    }
    await page.getByRole('button', { name: /See Final Results|Final/ }).first().click()
    await page.getByText('Payout Summary', { exact: true }).last().waitFor()
  }
  await page.waitForTimeout(700)

  const final = await text()
  const from = title => final.slice(final.lastIndexOf(title))

  let winner = null
  if (scenario.poker) {
    winner = final.match(/🏆 POKER WINNER (\w+)/)?.[1] || null
    const section = from('3-Putt Poker')
    const hands = {}
    names.forEach(name => {
      const shown = section.match(new RegExp(`${name} (${HAND_ORDER.join('|')}|0 cards) · (\\d+) fines?`))
      hands[name] = shown ? HAND_ORDER.indexOf(shown[1]) : null
      check(`${name}'s fines`, shown && Number(shown[2]), poker.fines[name])
    })
    const best = Math.max(...Object.values(hands))
    if (winner && hands[winner] !== best) problems.push(`Poker winner ${winner} has a worse hand than another player`)
    if (!winner && best >= 0 && !/Poker is tied/.test(final)) problems.push('Poker finished with no winner and no tie')
  }

  const pot = settlePoker(names, poker?.fines || {}, winner, { buyIn: 10, fine: 1 })
  const totals = {}
  const standings = from('Final Standings')
  names.forEach(name => {
    const parts = []
    if (wolf) parts.push(`Wolf ${money(wolf[name])}`)
    if (skins) parts.push(`Skins ${money(skins.units[name])}`)
    if (poker) parts.push(`Poker ${money(pot[name])}`)
    totals[name] = (wolf?.[name] || 0) + (skins?.units[name] || 0) + pot[name]
    const line = standings.match(new RegExp(`${name} ((?:(?:Wolf|Skins|Poker) [+-]?\\$[\\d.]+(?: · )?)+) ([+-]?\\$[\\d.]+)`))
    check(`${name}'s final standing`, line && [line[1].trim(), line[2]], [parts.join(' · '), money(totals[name])])
  })

  // Who pays whom must bring everyone back to level.
  const left = { ...totals }
  const summary = final.includes('Payout Summary') ? from('Payout Summary') : ''
  for (const [, payer, receiver, amount] of summary.matchAll(/(\w+) pays (\w+) \$([\d.]+)/g)) {
    left[payer] += Number(amount)
    left[receiver] -= Number(amount)
  }
  if (Object.values(left).some(value => Math.abs(value) > 0.005)) {
    problems.push(`The payout summary does not settle everyone: ${JSON.stringify(left)} left over`)
  }

  if (scenario.matchplay) {
    const { team, text: result } = scoreMatchplay(teams, holes)
    const shown = from('Team Matchplay').match(new RegExp(`Lunch (?:Match )?(.*?)(Win lunch · (?:\\d+&\\d+|\\d+ up)|Match halved — split lunch)`))
    check('Matchplay', shown && [shown[1].trim(), shown[2]], [team, result])
  }

  return { holes }
}

// A multi-group event: the organiser enters their own group, plays 18 holes
// with every side game, and corrects the first hole along the way.
export async function playEvent({ page, app, scenario, random, problems }) {
  const names = NAMES
  const web = app === 'web'
  const pick = list => list[Math.floor(random() * list.length)]
  const button = name => page.getByRole('button', { name, exact: true })
  const check = (what, shown, expected) => {
    if (JSON.stringify(shown) !== JSON.stringify(expected)) {
      problems.push(`${what}: the app shows ${JSON.stringify(shown)}, the rules say ${JSON.stringify(expected)}`)
    }
  }
  const text = async () => (await page.locator('body').innerText()).replace(/\s+/g, ' ')
  const step = async (label, times) => {
    const plus = times > 0
    const control = web
      ? button(`${plus ? 'Increase' : 'Decrease'} ${label}`)
      : page.getByRole('slider', { name: label, exact: true }).getByText(plus ? '+' : '−', { exact: true })
    for (let i = 0; i < Math.abs(times); i++) await control.click()
  }
  const wolfPills = title => web
    ? page.locator('.n-card-label', { hasText: title }).locator('xpath=following-sibling::*[1]')
    : page.getByRole('radiogroup', { name: title === 'Partner' ? 'Wolf partner' : title, exact: true })
  const flag = (name, putt) => page.getByLabel(new RegExp(`^${name} ${putt}`)).first()
  const onHole = number => page.getByText(`Hole ${number}`, { exact: true }).first().waitFor()

  await page.getByText('Continue Without Login', { exact: true }).click()
  await page.getByText('Create Event', { exact: true }).first().click()
  await page.locator('input').first().fill('Test Cup')
  if (scenario.basis === 'gross') await page.getByText('Gross', { exact: true }).first().click()
  await page.getByText('Create Event', { exact: true }).last().click()
  if (web) await button('Open Event Lobby').click()
  await button('Enter My Group').click()
  for (const [i, name] of names.entries()) await page.getByPlaceholder(new RegExp(`(Golfer|Player) ${i + 1}$`)).fill(name)
  for (const game of ['Wolf', 'Skins', '3-Putt Poker']) await page.getByText(game, { exact: true }).last().click()
  await button(web ? 'Enter Group' : 'Enter My Group').click()
  await button(web ? 'Start Scoring' : 'Score My Group').click()

  const holes = []
  const cardsInPot = async () => {
    await button('Group Pot').click()
    await page.waitForTimeout(400)
    const shown = await text()
    await (web ? page.getByRole('button', { name: /close|done/i }).last() : button('Done')).click()
    await page.waitForTimeout(400)
    return shown.slice(shown.lastIndexOf(web ? 'Wolf Standings' : 'Live Pot'))
  }
  const checkPot = async when => {
    const shown = await cardsInPot()
    const wolf = scoreWolf(names, holes, { birdie: 2, eagle: 3 })
    const { skins, units } = scoreSkins(names, holes, { carryovers: true })
    const poker = countPoker(names, holes, { nett: scenario.basis === 'nett' })
    names.forEach(name => {
      if (web) {
        const points = shown.match(new RegExp(`Wolf Standings.*?${name} ([+-]?[\\d.]+)`))
        check(`${name}'s Wolf points ${when}`, points && Number(points[1]), wolf[name])
        const won = shown.match(new RegExp(`Skins Standings.*?${name} (\\d+) skins?`))
        check(`${name}'s skins ${when}`, won && Number(won[1]), skins[name])
        const fines = shown.match(new RegExp(`Live hands.*?${name} [^·]*· (\\d+) fines?`))
        check(`${name}'s fines ${when}`, fines && Number(fines[1]), poker.fines[name])
      } else {
        const line = shown.match(new RegExp(`${name} Wolf ([+-]?\\$[\\d.]+) · Skins ([+-]?\\$[\\d.]+)`))
        check(`${name}'s pot ${when}`, line && [line[1], line[2]], [money(wolf[name]), money(units[name])])
        const fines = shown.match(new RegExp(`${name} [^·]*· (\\d+) fines?`))
        check(`${name}'s fines ${when}`, fines && Number(fines[1]), poker.fines[name])
      }
    })
    return shown
  }

  for (let number = 1; number <= 18; number++) {
    await onHole(number)
    await page.waitForTimeout(300)
    if (!(await button('Next hole').isDisabled()) && (await button('Next hole').getAttribute('aria-disabled')) !== 'true') {
      problems.push(`Hole ${number} can be skipped without a score`)
    }
    // Hole 1 always has a partner and putts, so correcting it has something to lose.
    const hole = { par: pick([3, 4, 5]), scores: {}, putts: {}, partner: number === 1 ? 1 : pick([null, 1, 2, 3]) }
    await step('Par', hole.par - 4)
    hole.wolf = names[(number * 3) % 4]
    await wolfPills('Wolf this hole').getByText(hole.wolf, { exact: true }).click()
    hole.partner = hole.partner && names.filter(name => name !== hole.wolf)[hole.partner - 1]
    await wolfPills('Partner').getByText(hole.partner || 'Lone Wolf', { exact: true }).click()
    for (const name of names) {
      hole.scores[name] = Math.max(1, hole.par + pick([-2, -1, 0, 0, 0, 1, 2]))
      await step(`${name} score`, hole.scores[name] - hole.par)
      hole.putts[name] = number === 1 ? ['1-putt', '3-putt', 'Chip-in', '4-putt'][names.indexOf(name)] : pick([null, null, '1-putt', '3-putt'])
      if (hole.putts[name]) await flag(name, hole.putts[name]).click()
    }
    holes.push(hole)
    await button(number === 18 ? (web ? 'Finish Round' : 'Save & Finish') : `${web ? 'Lock' : 'Save'} Hole ${number}`).click()

    if (number === 5) {
      await onHole(6)
      const before = await checkPot('after five holes')
      const goBack = async () => {
        for (let back = 5; back >= 1; back--) {
          await button('Previous hole').click()
          await onHole(back)
          await page.waitForTimeout(300)
        }
      }
      // Saving a hole again without changing anything must change nothing.
      await goBack()
      await button('Save Hole 1').click()
      await onHole(6)
      check('The pot after saving hole 1 again unchanged', await cardsInPot(), before)
      await goBack()
      holes[0].scores[names[1]] += 1
      await step(`${names[1]} score`, 1)
      await button('Save Hole 1').click()
      await onHole(6)
      await checkPot('after correcting hole 1')
    }
    if (number === 17) {
      await onHole(18)
      await checkPot('after 17 holes')
    }
  }

  // The event table.
  const parSoFar = holes.reduce((total, hole) => total + hole.par, 0)
  await page.waitForTimeout(1000)
  const table = await text()
  names.forEach(name => {
    const over = holes.reduce((total, hole) => total + hole.scores[name], 0) - parSoFar
    const shown = over === 0 ? 'E' : over > 0 ? `+${over}` : String(over)
    if (!new RegExp(`${name}.*? ${shown.replace('+', '\\+')}(?= |$)`).test(table)) problems.push(`The event table does not show ${name} on ${shown}: ${table.slice(0, 400)}`)
  })
}
