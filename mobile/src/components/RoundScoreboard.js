import { StyleSheet, Text, View } from 'react-native'
import { Body, Card, Eyebrow, Heading, Row, SectionTitle } from './ui'
import { PokerCard } from './PokerCard'
import { colors, fonts, space } from '../lib/theme'
import { formatDollars, formatMoney, formatSigned, spokenMoney } from '../lib/format'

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

export function RoundScoreboard({ round, view, showdownFooter }) {
  const players = round.players
  return (
    <View style={{ gap: space.sm }}>
      {view.hasWolf && (
        <>
          <SectionTitle title="Wolf Standings" detail={`${view.wolfResults.length} holes scored`} />
          <Card>
            {players.map((player, i) => (
              <Row
                key={player.id}
                label={player.name}
                value={formatSigned(view.wolfTotals[player.id])}
                accessibilityLabel={`${player.name}, ${formatSigned(view.wolfTotals[player.id])} Wolf points`}
                last={i === players.length - 1}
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
              : players.map((player, i) => (
                  <Row key={player.id} label={player.name} value={String(view.skinsTotals[player.id] || 0)} accessibilityLabel={`${player.name}, ${view.skinsTotals[player.id] || 0} skins`} last={i === players.length - 1} />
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
                      key={result.id}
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
            <Row label={view.matchplay.teamLabel || 'Match'} value={view.matchplay.statusText} highlight last />
          </Card>
        </>
      )}

      {view.hasPoker && <PokerSection round={round} view={view} showdownFooter={showdownFooter} />}

      <SectionTitle title={view.isComplete ? 'Final Pot' : 'Live Pot'} detail={view.isComplete ? 'Final balance' : 'Current position'} />
      <Card>
        {players.map((player, i) => {
          const pos = view.combinedPositions[player.id] || { wolf: 0, skins: 0, poker: 0, total: 0 }
          const parts = [
            view.hasWolf && `Wolf ${formatMoney(pos.wolf)}`,
            view.hasSkins && `Skins ${formatMoney(pos.skins)}`,
            view.hasPoker && `Poker ${formatMoney(pos.poker)}`
          ].filter(Boolean)
          return (
            <Row
              key={player.id}
              label={player.name}
              note={parts.join(' · ')}
              value={formatMoney(pos.total)}
              highlight={pos.total > 0}
              accessibilityLabel={`${player.name}, ${spokenMoney(pos.total)}`}
              last={i === players.length - 1}
            />
          )
        })}
      </Card>

      {view.isComplete && (
        <>
          <Card style={styles.completeCard}>
            <Eyebrow>ROUND COMPLETE</Eyebrow>
            <Heading size="md">The pot is settled.</Heading>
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

function PokerSection({ round, view, showdownFooter }) {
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
          const value = `${revealed && hand ? hand.name : `${total.cards} cards`} · ${total.fines} fines`
          return (
            <View key={player.id} style={[styles.pokerRow, index === round.players.length - 1 && styles.pokerRowLast]}>
              <Row label={player.name} value={value} last />
              {cards.length > 0 ? (
                <View style={styles.cardRow}>
                  {cards.map((card, i) => (
                    <PokerCard key={`${card}-${i}`} card={card} flipped={revealed} />
                  ))}
                </View>
              ) : (
                <Body muted style={styles.small}>No cards yet</Body>
              )}
            </View>
          )
        })}
      </Card>

      {view.isComplete && !view.pokerRevealComplete && spotlight && (
        <Card style={styles.showdown}>
          <Eyebrow>SHOWDOWN</Eyebrow>
          <Heading size="md">{spotlight.name}</Heading>
          <View style={styles.cardRow}>
            {spotlightCards.map((card, i) => (
              <PokerCard key={`${card}-${i}`} card={card} flipped={view.pokerSpotlightFlipped} delay={i * 0.12} size="lg" />
            ))}
          </View>
          {view.pokerSpotlightFlipped && spotlightHand ? (
            <Text style={styles.handName} accessibilityLiveRegion="polite">{spotlightHand.name}</Text>
          ) : null}
          {showdownFooter}
        </Card>
      )}

      {view.isComplete && view.pokerRevealComplete && settlement?.outcome?.status === 'winner' && (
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

const styles = StyleSheet.create({
  wolfBanner: { flexDirection: 'row', gap: space.sm },
  wolfSlot: {
    flex: 1,
    borderRadius: 18,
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
  cardRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  small: { fontSize: 13 },
  showdown: { alignItems: 'center', gap: space.md, paddingVertical: space.lg },
  handName: { color: colors.gold, fontFamily: fonts.heading, fontSize: 22 },
  winnerCard: { alignItems: 'center', gap: space.sm, paddingVertical: space.lg, borderColor: colors.gold },
  completeCard: { alignItems: 'center', paddingVertical: space.lg },
  gold: { color: colors.gold, fontFamily: fonts.bodyBold },
  warn: { color: colors.gold }
})
