import { useEffect, useMemo, useRef, useState } from 'react'
import { router, useLocalSearchParams } from 'expo-router'
import { Animated, LayoutAnimation, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useKeepAwake } from 'expo-keep-awake'
import { Body, Button, ErrorText, Eyebrow, Heading } from '../../components/ui'
import { FadeIn, Loading, Pop, PressScale } from '../../components/Motion'
import { PokerCard, spokenCard } from '../../components/PokerCard'
import { splitHand } from '../../components/RoundScoreboard'
import { useLiveRound } from '../../data/rounds'
import { revealNextPokerHand } from '../../data/host'
import { buildRoundView } from '../../lib/roundView'
import { formatDollars } from '../../lib/format'
import { haptic } from '../../lib/haptics'
import { duration, ease, isReduceMotion } from '../../lib/motion'
import { colors, fonts, radius, space } from '../../lib/theme'
import { comparePokerHands } from '../../../../shared/scoring.js'
import { reportError } from '../../lib/monitor'

const plural = (n, word) => `${n} ${n === 1 ? word : `${word}s`}`

// The 3-Putt Poker showdown as its own full-screen moment. Players are shown
// in playing order: their best five are dealt face down, the host taps to turn
// them one at a time, then moves on. Live viewers follow every step in sync.
export default function Showdown() {
  useKeepAwake()
  const { code, host } = useLocalSearchParams()
  const isHost = host === '1'
  const roundCode = String(code || '').toUpperCase()
  const { round: serverRound, results, error: loadError, loading, reload } = useLiveRound(roundCode)
  // Taps move the showdown on instantly; the step is saved in the background
  // (in order) and every other phone catches up through the live updates.
  const [localStep, setLocalStep] = useState(null)
  const serverStep = Number(serverRound?.poker_reveal_step) || 0
  const round = useMemo(
    () => (serverRound ? { ...serverRound, poker_reveal_step: Math.max(serverStep, localStep ?? 0) } : null),
    [serverRound, serverStep, localStep]
  )
  const view = useMemo(() => (round && results ? buildRoundView(round, results) : null), [round, results])
  const saveQueue = useRef(Promise.resolve())
  const [error, setError] = useState('')
  // Cards the host has turned by hand for the player in the spotlight.
  const [turned, setTurned] = useState(0)
  const spotlightIndex = view?.pokerSpotlightIndex ?? 0
  useEffect(() => setTurned(0), [spotlightIndex])

  // Big moments buzz on every phone watching: the winner, or a tie.
  const complete = view ? Boolean(view.pokerRevealComplete) : null
  const wasComplete = useRef(complete)
  useEffect(() => {
    if (complete === true && wasComplete.current === false) haptic.win()
    wasComplete.current = complete
  }, [complete])

  if (loading) {
    return (
      <Shell>
        <Loading label="Loading the showdown" />
      </Shell>
    )
  }
  if (!round || !view || !view.hasPoker) {
    return (
      <Shell>
        <ErrorText>{loadError || 'There’s no poker showdown for this round.'}</ErrorText>
        <Button title="Back" variant="secondary" onPress={() => router.back()} />
      </Shell>
    )
  }

  function advance() {
    const from = Number(round.poker_reveal_step) || 0
    if (from >= view.pokerRevealTotalSteps) return
    setError('')
    setLocalStep(from + 1)
    saveQueue.current = saveQueue.current
      .then(() => revealNextPokerHand({ ...serverRound, poker_reveal_step: from }))
      .catch(err => {
        reportError(err)
        // Put the showdown back where the saved state is and say why.
        haptic.error()
        setLocalStep(null)
        setError(err.message || 'Could not save that step. Check your signal and try again.')
        return reload()
      })
  }

  if (view.pokerRevealComplete) return <WinnerStage round={round} view={view} />

  const players = round.players
  const spotlight = players[spotlightIndex]
  const cards = view.pokerHands[spotlight.id] || []
  const hand = view.bestHandFor(cards)
  const { best, rest } = splitHand(cards, hand)
  const flippedOnServer = view.pokerSpotlightFlipped
  const isLast = spotlightIndex >= players.length - 1

  // The host turns cards one by one; once all are up, the flip is saved so
  // every phone shows the hand.
  const turnNext = () => {
    if (!isHost || flippedOnServer) return
    const next = turned + 1
    setTurned(next)
    if (next >= best.length) advance()
  }
  const turnAll = () => {
    if (!isHost || flippedOnServer) return
    setTurned(best.length)
    advance()
  }

  return (
    <Shell>
      <Progress players={players} index={spotlightIndex} view={view} />

      <FadeIn key={spotlight.id} style={styles.stage}>
        <Eyebrow>PLAYER {spotlightIndex + 1} OF {players.length}</Eyebrow>
        <Heading size="xl" style={styles.center}>{spotlight.name}</Heading>
        <Body muted style={styles.center}>
          {cards.length ? `${plural(cards.length, 'card')} dealt · best five count` : 'No cards this round'}
        </Body>

        {best.length > 0 ? (
          <Pressable
            onPress={turnNext}
            disabled={!isHost || flippedOnServer}
            accessibilityRole={isHost && !flippedOnServer ? 'button' : undefined}
            accessibilityLabel={
              flippedOnServer ? `${spotlight.name}'s cards: ${best.map(spokenCard).join(', ')}` : isHost ? 'Turn the next card' : 'Cards face down'
            }
            style={styles.table}
          >
            {best.map((card, i) => (
              <DealIn key={`${spotlight.id}-${card}-${i}`} index={i}>
                <PokerCard
                  card={card}
                  size="xl"
                  flipped={flippedOnServer || i < turned}
                  // A viewer sees the whole hand turn in a quick ripple.
                  delay={flippedOnServer && turned === 0 ? i * 0.14 : 0}
                  land={i === best.length - 1 ? 'thump' : 'tick'}
                />
              </DealIn>
            ))}
          </Pressable>
        ) : null}

        {flippedOnServer && hand ? (
          <Pop key={`hand-${spotlight.id}`}>
            <Text style={styles.handName} accessibilityLiveRegion="polite">{hand.name}</Text>
          </Pop>
        ) : (
          <Body muted style={styles.center}>
            {isHost ? (best.length ? 'Tap the cards to turn them one at a time' : '') : 'Waiting for the host to turn the cards…'}
          </Body>
        )}

        {flippedOnServer && rest.length > 0 ? (
          <View style={styles.unused} accessible accessibilityLabel={`Not used: ${rest.map(spokenCard).join(', ')}`}>
            <Text style={styles.unusedLabel}>NOT USED</Text>
            <View style={styles.cardRow}>
              {rest.map((card, i) => (
                <PokerCard key={`${card}-${i}`} card={card} size="sm" />
              ))}
            </View>
          </View>
        ) : null}
      </FadeIn>

      <Ladder round={round} view={view} />

      <ErrorText>{error}</ErrorText>
      {isHost ? (
        <View style={styles.actions}>
          {!flippedOnServer ? (
            best.length ? (
              <Button title="Turn All Cards" variant="secondary" onPress={turnAll} feedback="press" />
            ) : (
              <Button title="Next" onPress={advance} feedback="press" />
            )
          ) : (
            <Button
              title={isLast ? 'Reveal the Winner 🏆' : `Next: ${players[spotlightIndex + 1].name}`}
              onPress={advance}
             
              feedback="press"
            />
          )}
        </View>
      ) : null}
    </Shell>
  )
}

function Shell({ children }) {
  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right', 'bottom']}>
      <View style={styles.topBar}>
        <PressScale onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Close the showdown" hitSlop={8} style={styles.close}>
          <Text style={styles.closeText}>✕</Text>
        </PressScale>
        <Eyebrow>3-PUTT POKER · SHOWDOWN</Eyebrow>
        <View style={styles.close} />
      </View>
      <ScrollView contentContainerStyle={styles.scroll}>{children}</ScrollView>
    </SafeAreaView>
  )
}

// A dot per player: gold once their hand is shown, ringed while in the spotlight.
function Progress({ players, index, view }) {
  return (
    <View style={styles.dots} accessibilityLabel={`Player ${index + 1} of ${players.length}`}>
      {players.map((p, i) => (
        <View key={p.id} style={[styles.dot, view.isPokerHandRevealed(i) && styles.dotDone, i === index && styles.dotCurrent]} />
      ))}
    </View>
  )
}

// Each card slides down onto the table, one after another.
function DealIn({ index, children }) {
  const t = useRef(new Animated.Value(isReduceMotion() ? 1 : 0)).current
  useEffect(() => {
    if (isReduceMotion()) return
    Animated.timing(t, { toValue: 1, duration: duration.slide, delay: index * 70, easing: ease.out, useNativeDriver: true }).start()
  }, [t, index])
  return (
    <Animated.View
      style={{
        opacity: t,
        transform: [
          { translateY: t.interpolate({ inputRange: [0, 1], outputRange: [-40, 0] }) },
          { rotate: t.interpolate({ inputRange: [0, 1], outputRange: [`${(index - 2) * 6}deg`, '0deg'] }) }
        ]
      }}
    >
      {children}
    </Animated.View>
  )
}

// Hands shown so far, best first. Rows glide when a new hand takes the lead.
function Ladder({ round, view, title = 'HANDS SO FAR' }) {
  const shown = round.players
    .map((player, i) => ({ player, i, hand: view.isPokerHandRevealed(i) ? view.bestHandFor(view.pokerHands[player.id] || []) : null }))
    .filter(entry => view.isPokerHandRevealed(entry.i))
  const sorted = [...shown].sort((a, b) => {
    if (a.hand?.category != null && b.hand?.category != null) return comparePokerHands(b.hand, a.hand)
    if (a.hand && !b.hand) return -1
    if (!a.hand && b.hand) return 1
    return a.i - b.i
  })
  const key = sorted.map(e => e.player.id).join()
  const last = useRef(key)
  if (last.current !== key) {
    last.current = key
    if (!isReduceMotion()) LayoutAnimation.configureNext({ duration: 360, create: { type: 'easeOut', property: 'opacity' }, update: { type: 'spring', springDamping: 0.82 } })
  }
  if (!sorted.length) return null
  return (
    <View style={styles.ladder}>
      <Eyebrow>{title}</Eyebrow>
      {sorted.map((entry, rank) => (
        <View key={entry.player.id} style={[styles.ladderRow, rank === 0 && styles.ladderLead]} accessible accessibilityLabel={`${rank + 1}, ${entry.player.name}, ${entry.hand?.name || 'no hand'}`}>
          <Text style={styles.ladderRank}>{rank === 0 ? '👑' : rank + 1}</Text>
          <Text style={styles.ladderName}>{entry.player.name}</Text>
          <Text style={[styles.ladderHand, rank === 0 && styles.gold]}>{entry.hand?.name || 'No hand'}</Text>
        </View>
      ))}
    </View>
  )
}

// The finale: gold burst, the winner, their hand and who owes what.
function WinnerStage({ round, view }) {
  const settlement = view.pokerSettlement
  const outcome = view.pokerOutcome
  const winner = settlement?.outcome?.status === 'winner' ? settlement.outcome.winner : null
  return (
    <Shell>
      {winner ? (
        <View style={styles.stage}>
          <Burst />
          <Pop>
            <View style={styles.winnerHead}>
              <Eyebrow>🏆 POKER WINNER</Eyebrow>
              <Heading size="xl" style={styles.center}>{winner.player.name}</Heading>
              <Text style={styles.handName}>{winner.hand.name}</Text>
            </View>
          </Pop>
          <View style={styles.table}>
            {winner.hand.cards.map((card, i) => (
              <DealIn key={`${card}-${i}`} index={i}>
                <PokerCard card={card} size="xl" />
              </DealIn>
            ))}
          </View>
          <FadeIn style={styles.payCard}>
            <Eyebrow>PAYMENT SUMMARY</Eyebrow>
            {settlement.payments.map(payment => (
              <View key={payment.player.id} style={styles.payRow}>
                <Text style={styles.payName}>{payment.player.name}</Text>
                <Text style={styles.payAmount}>owes {formatDollars(payment.total)}</Text>
              </View>
            ))}
            <Text style={[styles.payTotal]}>Total to {winner.player.name}: {formatDollars(settlement.winnerReceives)}</Text>
          </FadeIn>
        </View>
      ) : (
        <View style={styles.stage}>
          <Heading style={styles.center}>{outcome?.status === 'tie' ? 'It’s a tie' : 'No winner'}</Heading>
          <Body muted style={styles.center}>
            {outcome?.status === 'tie'
              ? `${outcome.winners.map(item => item.player.name).join(' and ')} share the best hand. Settle the pot between yourselves.`
              : 'No cards were dealt this round, so nobody wins the poker pot.'}
          </Body>
        </View>
      )}
      <Ladder round={round} view={view} title="FINAL HANDS" />
      <View style={styles.actions}>
        <Button title="See Final Results" onPress={() => router.back()} />
      </View>
    </Shell>
  )
}

// Rings of gold that pulse out behind the winner, three times.
function Burst() {
  const rings = [useRef(new Animated.Value(0)).current, useRef(new Animated.Value(0)).current, useRef(new Animated.Value(0)).current]
  useEffect(() => {
    if (isReduceMotion()) return
    Animated.stagger(
      260,
      rings.map(r => Animated.timing(r, { toValue: 1, duration: 1400, easing: ease.out, useNativeDriver: true }))
    ).start()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return (
    <View pointerEvents="none" style={styles.burst}>
      {rings.map((r, i) => (
        <Animated.View
          key={i}
          style={[
            styles.ring,
            {
              opacity: r.interpolate({ inputRange: [0, 0.1, 1], outputRange: [0, 0.6, 0] }),
              transform: [{ scale: r.interpolate({ inputRange: [0, 1], outputRange: [0.3, 2.6] }) }]
            }
          ]}
        />
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.forestDeep },
  topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.md, paddingTop: space.xs },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  closeText: { color: colors.creamMuted, fontSize: 20 },
  scroll: { padding: space.lg, paddingBottom: 48, gap: space.lg },
  center: { textAlign: 'center' },
  stage: { alignItems: 'center', gap: space.md, paddingVertical: space.md },
  table: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: space.lg,
    paddingHorizontal: 4,
    alignSelf: 'stretch',
    borderRadius: radius.lg,
    backgroundColor: 'rgba(245, 169, 0, 0.06)',
    borderWidth: 1,
    borderColor: colors.goldBorder
  },
  handName: { color: colors.gold, fontFamily: fonts.heading, fontSize: 30, textAlign: 'center' },
  unused: { alignItems: 'center', gap: 6, opacity: 0.55 },
  unusedLabel: { color: colors.creamMuted, fontFamily: fonts.bodyBold, fontSize: 11, letterSpacing: 2 },
  cardRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, justifyContent: 'center' },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 8 },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.creamTint },
  dotDone: { backgroundColor: colors.gold },
  dotCurrent: { borderWidth: 2, borderColor: colors.gold, transform: [{ scale: 1.3 }] },
  ladder: { gap: 6, padding: space.md, borderRadius: radius.lg, backgroundColor: colors.forestCard, borderWidth: 1, borderColor: colors.goldBorder },
  ladderRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: 8, paddingHorizontal: space.sm, borderRadius: radius.md },
  ladderLead: { backgroundColor: colors.goldTint },
  ladderRank: { width: 26, color: colors.gold, fontFamily: fonts.heading, fontSize: 18, textAlign: 'center' },
  ladderName: { flex: 1, color: colors.cream, fontFamily: fonts.bodyBold, fontSize: 16 },
  ladderHand: { color: colors.creamMuted, fontFamily: fonts.bodyBold, fontSize: 15 },
  gold: { color: colors.gold },
  actions: { gap: space.sm },
  winnerHead: { alignItems: 'center', gap: space.xs },
  burst: { position: 'absolute', top: 0, left: 0, right: 0, height: 220, alignItems: 'center', justifyContent: 'center' },
  ring: { position: 'absolute', width: 160, height: 160, borderRadius: 80, borderWidth: 3, borderColor: colors.gold },
  payCard: { alignSelf: 'stretch', gap: 8, padding: space.md, borderRadius: radius.lg, backgroundColor: colors.forestCard, borderWidth: 1, borderColor: colors.goldBorder },
  payRow: { flexDirection: 'row', justifyContent: 'space-between' },
  payName: { color: colors.cream, fontFamily: fonts.bodyBold, fontSize: 16 },
  payAmount: { color: colors.creamMuted, fontFamily: fonts.body, fontSize: 16 },
  payTotal: { color: colors.gold, fontFamily: fonts.bodyBold, fontSize: 16, marginTop: 4 }
})
