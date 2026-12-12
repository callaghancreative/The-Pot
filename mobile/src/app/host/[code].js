import { useEffect, useMemo, useRef, useState } from 'react'
import { router, useLocalSearchParams } from 'expo-router'
import { Alert, Share, StyleSheet, Text, View } from 'react-native'
import { useKeepAwake } from 'expo-keep-awake'
import { Body, Button, Card, ErrorText, Eyebrow, Heading, Pill, Screen, SectionTitle } from '../../components/ui'
import { Segmented, Stepper } from '../../components/controls'
import { RoundScoreboard, WolfBanner } from '../../components/RoundScoreboard'
import { useLiveRound } from '../../data/rounds'
import { clearHostedRound, revealNextPokerHand, saveHole, setHostedRound, undoLastHole } from '../../data/host'
import { buildRoundView } from '../../lib/roundView'
import { OfflineBanner, useOnline, useRetryWhenOnline } from '../../lib/network'
import { ResultsCard, resultsText } from '../../components/ResultsCard'
import { shareViewAsImage } from '../../lib/shareImage'
import { haptic } from '../../lib/haptics'
import { colors, fonts, space } from '../../lib/theme'
import { buildHoleSequence, getScheduledWolf, makePokerSelections } from '../../../../shared/scoring.js'
import { readRoundHole, togglePokerFlag } from '../../../../shared/hole.js'

const POKER_FLAGS = [
  { key: 'onePutt', label: '1-putt', detail: '+1 card' },
  { key: 'chipIn', label: 'Chip-in', detail: '+2 cards' },
  { key: 'threePutt', label: '3-putt', detail: '1 fine' },
  { key: 'fourPutt', label: '4-putt', detail: '2 fines' }
]

function scoreName(score, par) {
  const diff = score - par
  if (diff <= -3) return 'Albatross'
  if (diff === -2) return 'Eagle'
  if (diff === -1) return 'Birdie'
  if (diff === 0) return 'Par'
  if (diff === 1) return 'Bogey'
  if (diff === 2) return 'Double bogey'
  return `+${diff}`
}

export default function HostRound() {
  useKeepAwake()
  const { code, created } = useLocalSearchParams()
  const roundCode = String(code || '').toUpperCase()
  const { round, results, error: loadError, loading, refreshing, refresh, reload } = useLiveRound(roundCode)
  const view = useMemo(() => (round && results ? buildRoundView(round, results) : null), [round, results])
  const cardRef = useRef(null)

  const holeIndex = view ? (view.isComplete ? 18 : view.holeIndex) : 0
  const sequence = round ? buildHoleSequence(round.starting_hole) : []
  const hole = sequence[holeIndex]

  const [scores, setScores] = useState({})
  const [par, setPar] = useState(4)
  const [wolfId, setWolfId] = useState('')
  const [partnerId, setPartnerId] = useState('')
  const [poker, setPoker] = useState({})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const online = useOnline()
  const retry = useRetryWhenOnline(online)

  // Fresh inputs whenever we land on a new hole (pre-filled if it was scored before).
  const holeKey = round ? `${round.id}-${holeIndex}` : ''
  useEffect(() => {
    if (!round || !results || holeIndex >= 18) return
    const saved = readRoundHole(results.scores, hole)
    setScores(saved.scores)
    setPar(saved.par)
    setPartnerId('')
    setPoker(makePokerSelections(round.players))
    setWolfId(getScheduledWolf(round, holeIndex, results.wolf)?.id || '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [holeKey])

  useEffect(() => {
    if (round) setHostedRound({ roundId: round.id, roundCode: round.round_code })
  }, [round?.id]) // eslint-disable-line react-hooks/exhaustive-deps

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
        <ErrorText>{loadError || 'Round not found.'}</ErrorText>
        <Button title="Home" variant="secondary" onPress={() => router.replace('/')} />
      </Screen>
    )
  }

  const shareRound = () =>
    Share.share({ message: `Follow our round live on THE POT. Code: ${round.round_code}\nhttps://the-pot-golf.netlify.app/?round=${round.round_code}` })

  async function lockHole() {
    setError('')
    if (!online) {
      haptic.warn()
      retry.queue(lockHole)
      return
    }
    setSaving(true)
    try {
      const outcome = await saveHole({
        round,
        results,
        holeIndex,
        inputs: { holeScores: scores, holePar: par, wolfPlayerId: wolfId, partnerPlayerId: partnerId, pokerSelections: poker }
      })
      if (outcome.finished) haptic.win()
      else haptic.confirm()
      await reload()
    } catch (err) {
      haptic.error()
      setError(err.message || 'Could not save the hole.')
    } finally {
      setSaving(false)
    }
  }

  function confirmUndo() {
    const played = holeIndex >= 18 ? 18 : holeIndex
    if (played <= 0) return
    const undoHole = sequence[played - 1]
    haptic.warn()
    Alert.alert(`Undo hole ${undoHole}?`, 'Its Wolf, Skins, Poker and Matchplay results will be removed so you can score it again.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Undo',
        style: 'destructive',
        onPress: async () => {
          setSaving(true)
          try {
            await undoLastHole({ round, holeIndex })
            await reload()
          } catch (err) {
            setError(err.message || 'Could not undo the last hole.')
          } finally {
            setSaving(false)
          }
        }
      }
    ])
  }

  async function revealNext() {
    setSaving(true)
    try {
      await revealNextPokerHand(round)
      haptic.flip()
      await reload()
    } catch (err) {
      setError(err.message || 'Could not reveal the next hand.')
    } finally {
      setSaving(false)
    }
  }

  function leave() {
    Alert.alert('Leave this round?', 'The round stays saved, but this phone will stop reopening it.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Leave',
        style: 'destructive',
        onPress: async () => {
          await clearHostedRound()
          router.replace('/')
        }
      }
    ])
  }

  const others = round.players.filter(p => p.id !== wolfId)
  const isLastSpotlight = view.pokerSpotlightIndex >= round.players.length - 1 && view.pokerSpotlightFlipped

  return (
    <Screen
      refreshing={refreshing}
      onRefresh={refresh}
      footer={
        !view.isComplete ? (
          <View style={{ gap: space.sm }}>
            <ErrorText>{error}</ErrorText>
            <Button
              title={holeIndex === 17 ? 'Lock Hole & Settle the Pot' : `Lock Hole ${hole}`}
              onPress={lockHole}
              loading={saving}
              feedback="none"
              accessibilityHint="Saves these scores and moves to the next hole"
            />
          </View>
        ) : null
      }
    >
      {created === '1' && view.holesScored === 0 && (
        <Card style={styles.createdCard}>
          <Eyebrow>ROUND CREATED</Eyebrow>
          <Text style={styles.code} accessibilityLabel={`Round code ${round.round_code.split('').join(' ')}`}>{round.round_code}</Text>
          <Body muted style={{ textAlign: 'center' }}>Share the code so the group can follow live.</Body>
          <Button title="Share Code" variant="secondary" onPress={shareRound} />
        </Card>
      )}

      <OfflineBanner online={online} waiting={retry.waiting} />
      <View style={styles.topbar}>
        <View style={{ flex: 1 }}>
          <Eyebrow>SCORING · {round.round_code}</Eyebrow>
          <Heading accessibilityLiveRegion="polite">{view.isComplete ? 'Finished' : `Hole ${hole}`}</Heading>
          {!view.isComplete && <Body muted>{holeIndex + 1} of 18</Body>}
        </View>
        <Button title="Share" variant="secondary" onPress={shareRound} style={styles.shareButton} />
      </View>

      {!view.isComplete && (
        <>
          <WolfBanner view={{ ...view, currentWolf: round.players.find(p => p.id === wolfId) || view.currentWolf }} />

          <Card>
            <Stepper label="Par" value={par} min={3} max={5} onChange={setPar} />
          </Card>

          <SectionTitle title="Nett scores" detail="Blank counts as par" />
          <Card>
            {round.players.map((player, i) => {
              const raw = scores[player.id]
              const value = raw === '' || raw == null ? par : Number(raw)
              return (
                <View key={player.id} style={[styles.scoreRow, i === round.players.length - 1 && styles.last]}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.playerName}>{player.name}</Text>
                    <Text style={[styles.scoreName, value < par && styles.under]}>{scoreName(value, par)}</Text>
                  </View>
                  <Stepper
                    label={`${player.name} score`}
                    value={value}
                    min={1}
                    max={20}
                    large
                    hideLabel
                    onChange={next => setScores(current => ({ ...current, [player.id]: String(next) }))}
                  />
                </View>
              )
            })}
          </Card>

          {view.hasWolf && (
            <>
              <SectionTitle title="Wolf" detail="Choose a partner or go alone" />
              <Card>
                <Body muted>Wolf this hole</Body>
                <Segmented
                  label="Wolf this hole"
                  value={wolfId}
                  onChange={id => {
                    setWolfId(id)
                    if (id === partnerId) setPartnerId('')
                  }}
                  options={round.players.map(p => ({ value: p.id, label: p.name }))}
                />
                <Body muted>Partner</Body>
                <Segmented
                  label="Wolf partner"
                  value={partnerId}
                  onChange={setPartnerId}
                  options={[{ value: '', label: 'Lone Wolf' }, ...others.map(p => ({ value: p.id, label: p.name }))]}
                />
              </Card>
            </>
          )}

          {view.hasPoker && (
            <>
              <SectionTitle title="3-Putt Poker" detail="Birdies, eagles and wipes come from the score" />
              <Card>
                {round.players.map(player => (
                  <View key={player.id} style={styles.pokerPlayer}>
                    <Text style={styles.playerName}>{player.name}</Text>
                    <View style={styles.flags}>
                      {POKER_FLAGS.map(flag => (
                        <Pill
                          key={flag.key}
                          selected={poker[player.id]?.[flag.key]}
                          accessibilityLabel={`${player.name} ${flag.label}, ${flag.detail}`}
                          onPress={() => setPoker(current => ({ ...current, [player.id]: togglePokerFlag(current[player.id], flag.key) }))}
                        >
                          {flag.label}
                        </Pill>
                      ))}
                    </View>
                  </View>
                ))}
              </Card>
            </>
          )}
        </>
      )}

      <RoundScoreboard
        round={round}
        view={view}
        showdownFooter={
          <Button
            title={
              view.pokerSpotlightFlipped
                ? isLastSpotlight
                  ? 'Announce the Winner'
                  : 'Next Player'
                : 'Flip Cards'
            }
            onPress={revealNext}
            loading={saving}
            feedback="none"
          />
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
      {view.isComplete && <ErrorText>{error}</ErrorText>}
      {holeIndex > 0 && <Button title="Undo Last Hole" variant="ghost" onPress={confirmUndo} disabled={saving} />}
      <Button title={view.isComplete ? 'Done' : 'Leave Round'} variant="ghost" onPress={leave} />
    </Screen>
  )
}

const styles = StyleSheet.create({
  topbar: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  shareButton: { paddingHorizontal: space.md, minHeight: 44 },
  createdCard: { alignItems: 'center', paddingVertical: space.lg },
  code: { color: colors.gold, fontFamily: fonts.heading, fontSize: 56, letterSpacing: 10 },
  scoreRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: space.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.divider,
    gap: space.sm
  },
  last: { borderBottomWidth: 0 },
  playerName: { color: colors.cream, fontFamily: fonts.bodyBold, fontSize: 18 },
  scoreName: { color: colors.creamMuted, fontFamily: fonts.body, fontSize: 14 },
  under: { color: colors.gold },
  pokerPlayer: { gap: space.sm, paddingVertical: space.sm },
  flags: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }
})
