import { useEffect, useMemo, useRef } from 'react'
import { router, useLocalSearchParams } from 'expo-router'
import { Share, StyleSheet, Text, View } from 'react-native'
import { Body, Button, ErrorText, Eyebrow, Heading, Pill, Screen, SectionTitle } from '../../components/ui'
import { RoundScoreboard, WolfBanner } from '../../components/RoundScoreboard'
import { useLiveRound } from '../../data/rounds'
import { buildRoundView } from '../../lib/roundView'
import { ResultsCard, resultsText } from '../../components/ResultsCard'
import { shareViewAsImage } from '../../lib/shareImage'
import { GAME_LABELS } from '../../lib/format'
import { haptic } from '../../lib/haptics'
import { colors, fonts, space } from '../../lib/theme'

export default function LiveRound() {
  const { code } = useLocalSearchParams()
  const roundCode = String(code || '').toUpperCase()
  const { round, results, error, loading, refreshing, refresh } = useLiveRound(roundCode)
  const view = useMemo(() => (round && results ? buildRoundView(round, results) : null), [round, results])
  const cardRef = useRef(null)

  useLiveHaptics(round, view)

  if (loading) {
    return (
      <Screen>
        <Body muted>Loading round {roundCode}…</Body>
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
      <View style={styles.topbar}>
        <View style={{ flex: 1 }}>
          <Eyebrow>LIVE · {round.round_code}</Eyebrow>
          <Heading accessibilityLiveRegion="polite">{view.isComplete ? 'Finished' : `Hole ${round.current_hole}`}</Heading>
        </View>
        <View style={styles.liveBadge} accessibilityLabel="Live, updates automatically">
          <View style={styles.liveDot} />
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
        showdownFooter={
          <Body muted accessibilityLiveRegion="polite">
            {view.pokerSpotlightIndex >= round.players.length - 1 && view.pokerSpotlightFlipped
              ? 'Waiting for the host to announce the winner…'
              : 'Waiting for the host…'}
          </Body>
        }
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
          Share.share({ message: `Follow our round live on THE POT. Code: ${round.round_code}\nhttps://the-pot-golf.netlify.app/?round=${round.round_code}` })
        }
      />
      <Button title="Leave Round" variant="ghost" onPress={() => router.replace('/')} />
      <Body muted style={{ textAlign: 'center', fontSize: 13 }}>Live view · Pull down to refresh</Body>
    </Screen>
  )
}

// A buzz when something happens in the round you're watching: a new hole
// scored, a poker card flipped, the round finishing.
function useLiveHaptics(round, view) {
  const last = useRef(null)
  useEffect(() => {
    if (!round || !view) return
    const snapshot = { holes: view.holesScored, reveal: view.pokerRevealStep, complete: view.isComplete }
    const prev = last.current
    last.current = snapshot
    if (!prev) return
    if (snapshot.complete && !prev.complete) haptic.win()
    else if (snapshot.reveal > prev.reveal) haptic.flip()
    else if (snapshot.holes !== prev.holes) haptic.confirm()
  }, [round, view])
}

const styles = StyleSheet.create({
  topbar: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  liveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: colors.gold,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6
  },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#E5484D' },
  liveText: { color: colors.gold, fontFamily: fonts.bodyBold, fontSize: 12, letterSpacing: 2 },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }
})
