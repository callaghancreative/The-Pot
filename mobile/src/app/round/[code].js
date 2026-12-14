import { useEffect, useMemo, useRef } from 'react'
import { router, useLocalSearchParams } from 'expo-router'
import { StyleSheet, Text, View } from 'react-native'
import { roundLink, shareLink } from '../../lib/shareLink'
import { Body, Button, ErrorText, Eyebrow, Heading, Pill, Screen, SectionTitle, goHome } from '../../components/ui'
import { FadeIn, Loading, LiveDot } from '../../components/Motion'
import { RoundScoreboard, WolfBanner } from '../../components/RoundScoreboard'
import { useLiveRound } from '../../data/rounds'
import { buildRoundView } from '../../lib/roundView'
import { ResultsCard, resultsText } from '../../components/ResultsCard'
import { shareViewAsImage } from '../../lib/shareImage'
import { GAME_LABELS } from '../../lib/format'
import { haptic } from '../../lib/haptics'
import { colors, fonts, radius, space } from '../../lib/theme'

export default function LiveRound() {
  const { code } = useLocalSearchParams()
  const roundCode = String(code || '').toUpperCase()
  const { round, results, error, loading, refreshing, refresh } = useLiveRound(roundCode)
  const view = useMemo(() => (round && results ? buildRoundView(round, results) : null), [round, results])
  const cardRef = useRef(null)

  useLiveHaptics(round, view)

  // When the host turns the first cards, followers are taken to the showdown
  // so nobody misses it. Only once, and never on opening the page.
  const openShowdown = () => router.push(`/showdown/${roundCode}`)
  const lastStep = useRef(null)
  useEffect(() => {
    if (!view) return
    const step = view.pokerRevealStep
    if (lastStep.current === 0 && step > 0 && !view.pokerRevealComplete) openShowdown()
    lastStep.current = step
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view?.pokerRevealStep])

  if (loading) {
    return (
      <Screen>
        <Loading label={`Loading round ${roundCode}`} />
      </Screen>
    )
  }

  if (!round || !view) {
    return (
      <Screen>
        <ErrorText>{error || 'Round not found.'}</ErrorText>
        <Button title="Back" variant="secondary" onPress={() => router.back()} />
      </Screen>
    )
  }

  return (
    <Screen refreshing={refreshing} onRefresh={refresh}>
      <FadeIn style={styles.content}>
      <View style={styles.topbar}>
        <View style={{ flex: 1 }}>
          <Eyebrow>LIVE · {round.round_code}</Eyebrow>
          <Heading accessibilityLiveRegion="polite">{view.isComplete ? 'Finished' : `Hole ${round.current_hole}`}</Heading>
        </View>
        <View style={styles.liveBadge} accessibilityLabel="Live, updates automatically">
          <LiveDot style={styles.liveDot} />
          <Text style={styles.liveText}>LIVE</Text>
        </View>
      </View>

      <View style={styles.pills}>
        {round.games.map(game => (
          <Pill key={game.id}>{GAME_LABELS[game.game_type] || game.game_type}</Pill>
        ))}
      </View>

      <WolfBanner view={view} />
      <RoundScoreboard
        round={round}
        view={view}
        onOpenShowdown={openShowdown}
        showdownLabel={view.pokerRevealStep > 0 ? 'Watch the Showdown' : 'Open the Showdown'}
      />

      {view.isComplete && view.pokerRevealComplete && (
        <>
          <SectionTitle title="Share the results" />
          <ResultsCard ref={cardRef} round={round} view={view} />
          <Button
            title="Share Results"
            onPress={() => shareViewAsImage(cardRef, { title: 'THE POT results', fallbackText: resultsText(round, view) })}
            accessibilityHint="Shares a picture of the final results"
          />
        </>
      )}
      <ErrorText>{error}</ErrorText>
      <Button
        title="Share Round"
        variant="secondary"
        onPress={() =>
          shareLink(roundLink(round.round_code), 'THE POT live leaderboard')
        }
      />
      <Button title="Leave Round" variant="ghost" onPress={goHome} />
      <Body muted style={{ textAlign: 'center', fontSize: 13 }}>Live view · Pull down to refresh</Body>
      </FadeIn>
    </Screen>
  )
}

// A buzz when something happens in the round you're watching: a new hole
// scored, a poker card flipped, the round finishing.
function useLiveHaptics(round, view) {
  const last = useRef(null)
  useEffect(() => {
    if (!round || !view) return
    const snapshot = { holes: view.holesScored, complete: view.isComplete, revealed: Boolean(view.pokerRevealComplete) }
    const prev = last.current
    last.current = snapshot
    if (!prev) return
    // The showdown screen buzzes for the poker winner and its cards.
    if (snapshot.complete && !prev.complete) haptic.win()
    else if (snapshot.holes !== prev.holes) haptic.confirm()
  }, [round, view])
}

const styles = StyleSheet.create({
  content: { gap: space.md },
  topbar: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  liveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.goldTint,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    paddingVertical: 6
  },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#E5484D' },
  liveText: { color: colors.gold, fontFamily: fonts.bodyBold, fontSize: 12, letterSpacing: 2 },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }
})
