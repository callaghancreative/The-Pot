import { useRef } from 'react'
import { LayoutAnimation, StyleSheet, Text, View } from 'react-native'
import { Body, Button, Card, Eyebrow, Heading, Row, SectionTitle } from './ui'
import { PokerCard, spokenCard } from './PokerCard'
import { Pop } from './Motion'
import { isReduceMotion } from '../lib/motion'
import { colors, fonts, radius, space } from '../lib/theme'
import { formatDollars, formatMoney, formatSigned, spokenMoney } from '../lib/format'

// Players sorted best first, with shared positions for ties (1, 2, 2, 4).
function ranked(players, valueOf) {
  const sorted = players.map(player => ({ player, value: Number(valueOf(player) || 0) })).sort((a, b) => b.value - a.value)
  return sorted.map((item, i) => ({ ...item, rank: sorted.findIndex(o => o.value === item.value) + 1, last: i === sorted.length - 1 }))
}

// The five cards that make the hand, then whatever else was dealt.
export function splitHand(cards, hand) {
  const best = hand?.cards?.length ? hand.cards : cards
  const rest = [...cards]
  best.forEach(card => {
    const at = rest.indexOf(card)
    if (at >= 0) rest.splice(at, 1)
  })
  return { best, rest }
}

export function WolfBanner({ view }) {
  if (!view.hasWolf || view.isComplete) return null
  return (
    <View style={styles.wolfBanner} accessible accessibilityLabel={`Wolf this hole: ${view.currentWolf?.name || 'none'}. Next up: ${view.nextWolf ? view.nextWolf.name : 'final hole'}.`}>
      <View style={[styles.wolfSlot, styles.wolfSlotCurrent]}>
        <Text style={[styles.wolfLabel, styles.onGold]}>🐺 WOLF</Text>
        <Text style={[styles.wolfName, styles.onGold]}>{view.currentWolf ? view.currentWolf.name : '—'}</Text>
      </View>
      <View style={styles.wolfSlot}>
        <Text style={styles.wolfLabel}>NEXT UP</Text>
        <Text style={styles.wolfName}>{view.nextWolf ? view.nextWolf.name : 'Final hole'}</Text>
      </View>
    </View>
  )
}

// When a new hole lands, players who change places glide to their new row
// instead of jumping. Runs before the commit that reorders them.
function useGlideOnChange(key) {
  const last = useRef(key)
  if (last.current !== key) {
    last.current = key
    if (!isReduceMotion()) {
      LayoutAnimation.configureNext({ duration: 360, update: { type: LayoutAnimation.Types.spring, springDamping: 0.82 } })
    }
  }
}

export function RoundScoreboard({ round, view, showdownFooter, onOpenShowdown, showdownLabel }) {
  const players = round.players
  useGlideOnChange(`${view.holesScored}-${view.pokerRevealStep}`)
  return (
    <View style={{ gap: space.sm }}>
      {view.hasPoker && <ShowdownCta round={round} view={view} onOpenShowdown={onOpenShowdown} showdownLabel={showdownLabel} />}
      {!view.isComplete && <PotSection round={round} view={view} />}

      {view.hasWolf && (
        <>
          <SectionTitle title="Wolf Standings" detail={`${view.wolfResults.length} holes scored`} />
          <Card>
            {ranked(players, p => view.wolfTotals[p.id]).map(({ player, value, rank, last }) => (
              <Row
                key={player.id}
                rank={rank}
                label={player.name}
                value={formatSigned(value)}
                accessibilityLabel={`${player.name}, ${formatSigned(value)} Wolf points`}
                last={last}
              />
            ))}
          </Card>
        </>
      )}

      {view.hasSkins && (
        <>
          <SectionTitle title="Skins Standings" detail={`${formatDollars(view.skinsSettings.dollarsPerSkin)} / skin`} />
          <Card>
            {view.skinsSettings.mode === 'team'
              ? view.skinsTeams.map((team, i) => {
                  const skins = team.players.length ? view.skinsTotals[team.players[0].id] || 0 : 0
                  return <Row key={team.id} label={team.label} value={`${skins} ${skins === 1 ? 'skin' : 'skins'}`} last={i === view.skinsTeams.length - 1} />
                })
              : ranked(players, p => view.skinsTotals[p.id]).map(({ player, value, rank, last }) => (
                  <Row key={player.id} rank={rank} label={player.name} value={String(value)} accessibilityLabel={`${player.name}, ${value} skins`} last={last} />
                ))}
          </Card>
          {view.skinsSettings.mode === 'team' && view.skinsResults.length > 0 && (
            <>
              <SectionTitle title="Skins Results" detail="Hole by hole" />
              <Card>
                {view.skinsResults.map((result, i) => {
                  const team = view.skinsTeams.find(t => t.id === result.winner_team)
                  const won = Number(result.skins_won || 0)
                  return (
                    <Row
                      key={result.id || `hole-${result.hole}`}
                      label={`Hole ${result.hole}`}
                      value={team ? `${team.label} · ${won} ${won === 1 ? 'skin' : 'skins'}` : 'Tie'}
                      last={i === view.skinsResults.length - 1}
                    />
                  )
                })}
              </Card>
            </>
          )}
        </>
      )}

      {view.hasMatchplay && view.matchplay && (
        <>
          <SectionTitle title="Team Matchplay" detail="Lunch" />
          <Card>
            <View style={styles.match} accessible accessibilityLabel={[view.matchplay.teamLabel, view.matchplay.statusText].filter(Boolean).join(', ')}>
              {view.matchplay.teamLabel ? <Text style={styles.matchTeams}>{view.matchplay.teamLabel}</Text> : null}
              <Text style={styles.matchStatus}>{view.matchplay.statusText}</Text>
            </View>
          </Card>
        </>
      )}

      {view.hasPoker && <PokerSection round={round} view={view} showdownFooter={showdownFooter} onOpenShowdown={onOpenShowdown} showdownLabel={showdownLabel} />}

      {view.isComplete && <PotSection round={round} view={view} />}

      {view.isComplete && (
        <>
          <Card style={styles.completeCard}>
            <Eyebrow>ROUND COMPLETE</Eyebrow>
            <Heading size="md">That’s a wrap.</Heading>
            <Body muted style={styles.center}>Settle up between yourselves. THE POT only keeps score and never moves money.</Body>
          </Card>
          {view.settlementPayments.length > 0 && (view.hasPoker ? view.pokerRevealComplete : true) && (
            <>
              <SectionTitle
                title="Settle Up"
                detail={`${view.settlementPayments.length} ${view.settlementPayments.length === 1 ? 'payment' : 'payments'}`}
              />
              <Card>
                {view.settlementPayments.map((payment, i) => (
                  <Row
                    key={`${payment.from.id}-${payment.to.id}-${i}`}
                    label={`${payment.from.name} pays ${payment.to.name}`}
                    value={formatDollars(payment.amount)}
                    last={i === view.settlementPayments.length - 1}
                  />
                ))}
              </Card>
            </>
          )}
        </>
      )}
    </View>
  )
}

// Once the round is over, the showdown is the next thing to do: a big card at
// the top that opens it on its own screen.
function ShowdownCta({ round, view, onOpenShowdown, showdownLabel }) {
  if (!view.isComplete || view.pokerRevealComplete || !onOpenShowdown) return null
  return (
        <Card style={styles.showdownCta}>
          <Eyebrow>THE SHOWDOWN</Eyebrow>
          <Heading size="md" style={styles.center}>{view.pokerRevealStep > 0 ? 'The showdown is on' : 'Time to show your cards'}</Heading>
          <Body muted style={styles.center}>
            {round.players.length} players · best five cards take the pot
          </Body>
          <Button title={showdownLabel || (view.pokerRevealStep > 0 ? 'Continue the Showdown' : 'Start the Showdown')} onPress={onOpenShowdown} feedback="press" style={styles.ctaButton} />
        </Card>
  )
}

function PotSection({ round, view }) {
  const players = round.players
  const pokerHidden = view.hasPoker && !view.pokerRevealComplete
  if (view.isComplete && pokerHidden) {
    return (
      <>
        <SectionTitle title="Final Pot" />
        <Card>
          <Body muted>The final pot shows once the poker showdown is done.</Body>
        </Card>
      </>
    )
  }
  return (
    <>
      <SectionTitle title={view.isComplete ? 'Final Pot' : 'Live Pot'} detail={view.isComplete ? 'Final balance' : pokerHidden ? 'Poker counts after the showdown' : 'Current position'} />
      <Card>
        {ranked(players, p => view.combinedPositions[p.id]?.total).map(({ player, rank, last }) => {
          const pos = view.combinedPositions[player.id] || { wolf: 0, skins: 0, poker: 0, total: 0 }
          const parts = [
            view.hasWolf && `Wolf ${formatMoney(pos.wolf)}`,
            view.hasSkins && `Skins ${formatMoney(pos.skins)}`,
            view.hasPoker && (pokerHidden ? 'Poker at the end' : `Poker ${formatMoney(pos.poker)}`)
          ].filter(Boolean)
          return (
            <Row
              key={player.id}
              rank={rank}
              label={player.name}
              note={parts.join(' · ')}
              value={formatMoney(pos.total)}
              highlight={pos.total > 0}
              accessibilityLabel={`${player.name}, ${spokenMoney(pos.total)}`}
              last={last}
            />
          )
        })}
      </Card>
    </>
  )
}

function PokerSection({ round, view, showdownFooter, onOpenShowdown, showdownLabel }) {
  const settings = view.pokerSettings
  const detail =
    view.pokerRevealMode === 'end' && !view.pokerRevealComplete
      ? view.isComplete
        ? 'Showdown in progress'
        : 'Hands face down until hole 18'
      : `${formatDollars(settings.buyIn)} buy-in · ${formatDollars(settings.fineValue)} / fine`

  const spotlight = round.players[view.pokerSpotlightIndex]
  const spotlightCards = spotlight ? view.pokerHands[spotlight.id] || [] : []
  const spotlightHand = view.bestHandFor(spotlightCards)
  const settlement = view.pokerSettlement

  return (
    <>
      <SectionTitle title="3-Putt Poker" detail={detail} />
      <Card>
        {round.players.map((player, index) => {
          const total = view.pokerTotals[player.id] || { cards: 0, fines: 0 }
          const cards = view.pokerHands[player.id] || []
          const revealed = view.isPokerHandRevealed(index)
          const hand = view.bestHandFor(cards)
          const value = `${revealed && hand ? hand.name : plural(total.cards, 'card')} · ${plural(total.fines, 'fine')}`
          return (
            <View key={player.id} style={[styles.pokerRow, index === round.players.length - 1 && styles.pokerRowLast]}>
              <Row label={player.name} value={value} last />
              {cards.length > 0 ? (
                revealed && hand ? (
                  <HandCards cards={cards} hand={hand} />
                ) : (
                  <View style={styles.cardRow} accessible accessibilityLabel={`${cards.length} ${cards.length === 1 ? 'card' : 'cards'}, face down`}>
                    {cards.slice(0, 5).map((card, i) => (
                      <PokerCard key={`${card}-${i}`} card={card} flipped={false} />
                    ))}
                    {cards.length > 5 ? <Text style={styles.more}>+{cards.length - 5}</Text> : null}
                  </View>
                )
              ) : (
                <Body muted style={styles.small}>No cards yet</Body>
              )}
            </View>
          )
        })}
      </Card>

      {view.isComplete && !view.pokerRevealComplete && !onOpenShowdown && spotlight && (
        <Card style={styles.showdown}>
          <Eyebrow>SHOWDOWN</Eyebrow>
          <Heading size="md">{spotlight.name}</Heading>
          <View style={styles.cardRow}>
            {splitHand(spotlightCards, spotlightHand).best.map((card, i, arr) => (
              <PokerCard
                key={`${card}-${i}`}
                card={card}
                flipped={view.pokerSpotlightFlipped}
                delay={i * 0.12}
                size="lg"
                land={i === arr.length - 1 ? 'thump' : 'tick'}
              />
            ))}
          </View>
          {view.pokerSpotlightFlipped && spotlightHand ? (
            <Text style={styles.handName} accessibilityLiveRegion="polite">{spotlightHand.name}</Text>
          ) : (
            <Body muted>{plural(spotlightCards.length, 'card')} dealt · best five shown</Body>
          )}
          {view.pokerSpotlightFlipped && splitHand(spotlightCards, spotlightHand).rest.length > 0 ? (
            <View style={styles.unused} accessible accessibilityLabel={`Not used: ${splitHand(spotlightCards, spotlightHand).rest.map(spokenCard).join(', ')}`}>
              <Text style={styles.unusedLabel}>NOT USED</Text>
              <View style={styles.cardRow}>
                {splitHand(spotlightCards, spotlightHand).rest.map((card, i) => (
                  <PokerCard key={`${card}-${i}`} card={card} size="sm" />
                ))}
              </View>
            </View>
          ) : null}
          {showdownFooter}
        </Card>
      )}

      {view.isComplete && view.pokerRevealComplete && settlement?.outcome?.status === 'winner' && (
        <Pop>
        <Card style={styles.winnerCard}>
          <Eyebrow>🏆 POKER WINNER</Eyebrow>
          <Heading>{settlement.outcome.winner.player.name}</Heading>
          <Text style={styles.handName}>{settlement.outcome.winner.hand.name}</Text>
          <View style={styles.cardRow}>
            {settlement.outcome.winner.hand.cards.map((card, i) => (
              <PokerCard key={`${card}-${i}`} card={card} />
            ))}
          </View>
          <Eyebrow style={{ marginTop: space.sm }}>PAYMENT SUMMARY</Eyebrow>
          {settlement.payments.map(payment => (
            <Body key={payment.player.id}>
              {payment.player.name} owes <Text style={styles.gold}>{formatDollars(payment.total)}</Text>
            </Body>
          ))}
          <Body style={styles.gold}>Total received: {formatDollars(settlement.winnerReceives)}</Body>
        </Card>
        </Pop>
      )}

      {view.isComplete && view.pokerRevealComplete && view.pokerOutcome?.status === 'tie' && (
        <Body style={styles.warn}>
          Poker is tied between {view.pokerOutcome.winners.map(item => item.player.name).join(' and ')}. Settle the pot manually.
        </Body>
      )}
      {view.isComplete && view.pokerRevealComplete && view.pokerOutcome?.status === 'no-winner' && (
        <Body style={styles.warn}>No cards dealt this round, so there’s no Poker winner.</Body>
      )}
    </>
  )
}

const plural = (n, word) => `${n} ${n === 1 ? word : `${word}s`}`

// The best five face up, with any other cards shown small and dimmed.
function HandCards({ cards, hand }) {
  const { best, rest } = splitHand(cards, hand)
  return (
    <View style={styles.handRow}>
      <View style={styles.cardRow} accessible accessibilityLabel={`${hand.name}: ${best.map(spokenCard).join(', ')}`}>
        {best.map((card, i) => (
          <PokerCard key={`${card}-${i}`} card={card} />
        ))}
      </View>
      {rest.length > 0 ? (
        <View style={[styles.cardRow, styles.restRow]} accessible accessibilityLabel={`${rest.length} more not used`}>
          {rest.map((card, i) => (
            <PokerCard key={`${card}-${i}`} card={card} size="sm" />
          ))}
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  wolfBanner: { flexDirection: 'row', gap: space.sm },
  wolfSlot: {
    flex: 1,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.goldBorder,
    padding: space.md,
    backgroundColor: colors.forestCard,
    gap: 4
  },
  wolfSlotCurrent: { backgroundColor: colors.gold, borderColor: colors.gold },
  wolfLabel: { fontFamily: fonts.bodyBold, fontSize: 12, letterSpacing: 2, color: colors.creamMuted },
  wolfName: { fontFamily: fonts.heading, fontSize: 22, color: colors.cream },
  onGold: { color: colors.charcoal },
  pokerRow: { borderBottomWidth: 1, borderBottomColor: colors.divider, paddingBottom: space.sm },
  pokerRowLast: { borderBottomWidth: 0 },
  cardRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' },
  handRow: { gap: 6 },
  restRow: { opacity: 0.45 },
  more: { color: colors.creamMuted, fontFamily: fonts.bodyBold, fontSize: 15, marginLeft: 4 },
  unused: { alignItems: 'center', gap: 6, opacity: 0.55 },
  unusedLabel: { color: colors.creamMuted, fontFamily: fonts.bodyBold, fontSize: 11, letterSpacing: 2 },
  match: { gap: 4, paddingVertical: 6 },
  matchTeams: { color: colors.cream, fontFamily: fonts.bodyBold, fontSize: 16 },
  matchStatus: { color: colors.gold, fontFamily: fonts.heading, fontSize: 20 },
  center: { textAlign: 'center' },
  small: { fontSize: 13 },
  showdown: { alignItems: 'center', gap: space.md, paddingVertical: space.lg },
  showdownCta: { alignItems: 'center', gap: space.sm, paddingVertical: space.lg, borderColor: colors.gold },
  ctaButton: { alignSelf: 'stretch', marginTop: space.sm },
  handName: { color: colors.gold, fontFamily: fonts.heading, fontSize: 22 },
  winnerCard: { alignItems: 'center', gap: space.sm, paddingVertical: space.lg, borderColor: colors.gold },
  completeCard: { alignItems: 'center', paddingVertical: space.lg },
  gold: { color: colors.gold, fontFamily: fonts.bodyBold },
  warn: { color: colors.gold }
})
