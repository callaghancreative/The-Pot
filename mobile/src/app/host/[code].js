import { useEffect, useMemo, useRef, useState } from 'react'
import { router, useLocalSearchParams } from 'expo-router'
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { roundLink, shareLink } from '../../lib/shareLink'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useKeepAwake } from 'expo-keep-awake'
import { Body, Button, Card, ErrorText, Eyebrow, Heading, Screen, SectionTitle, goHome, useToast } from '../../components/ui'
import { Choice, FadeIn, Loading, PressScale, SlideIn } from '../../components/Motion'
import { Segmented, Stepper } from '../../components/controls'
import { RoundScoreboard, WolfBanner } from '../../components/RoundScoreboard'
import { useLiveRound } from '../../data/rounds'
import { clearHostedRound, setHostedRound } from '../../data/host'
import { useHoleQueue } from '../../data/holeQueue'
import { buildRoundView } from '../../lib/roundView'
import { OfflineBanner, SyncStatus, useOnline } from '../../lib/network'
import { ResultsCard, resultsText } from '../../components/ResultsCard'
import { shareViewAsImage } from '../../lib/shareImage'
import { haptic } from '../../lib/haptics'
import { colors, fonts, minTouch, radius, space } from '../../lib/theme'
import { buildHoleSequence, getScheduledWolf, getSkinsTeams, makePokerSelections } from '../../../../shared/scoring.js'
import { readRoundHole, savedHoleInputs, togglePokerFlag } from '../../../../shared/hole.js'
import { planHoleEdit, planHoleSave, planUndo } from '../../../../shared/holeSync.js'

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

// One line on what a saved hole did, for the confirmation toast.
function holeSummary(round, write, hole, edited) {
  const name = id => round.players.find(p => p.id === id)?.name
  const parts = [edited ? `Hole ${hole} updated` : `Hole ${hole} locked`]
  if (write?.wolfRow) {
    const wolf = name(write.wolfRow.wolf_player_id)
    if (write.wolfRow.result === 'win') parts.push(`${wolf} won the wolf`)
    else if (write.wolfRow.result === 'loss') parts.push(`${wolf} lost the wolf`)
    else parts.push('Wolf halved')
  }
  if (write?.skinsRow) {
    const winner = write.skinsRow.winner_player_id
      ? name(write.skinsRow.winner_player_id)
      : getSkinsTeams(round).find(team => team.id === write.skinsRow.winner_team)?.label
    const won = Number(write.skinsRow.skins_won || 0)
    if (winner && won) parts.push(`${winner} won ${won} ${won === 1 ? 'skin' : 'skins'}`)
    else parts.push('Skin carries over')
  }
  return parts.join(' · ')
}

export default function HostRound() {
  useKeepAwake()
  const { code, created } = useLocalSearchParams()
  const roundCode = String(code || '').toUpperCase()
  const live = useLiveRound(roundCode)
  const { error: loadError, loading, refreshing, refresh, reload } = live
  const online = useOnline()
  // Locked holes show at once and save in the background; `round` and
  // `results` are the saved round with any not-yet-sent holes laid over it.
  const queue = useHoleQueue({ round: live.round, results: live.results, fetchedAt: live.fetchedAt, online, onSynced: reload })
  const { round, results } = queue
  const view = useMemo(() => (round && results ? buildRoundView(round, results) : null), [round, results])
  const cardRef = useRef(null)
  const scrollRef = useRef(null)
  const [toast, showToast] = useToast()

  // How many holes are scored, and which one is on screen. `viewIndex` is
  // null for the next hole to play, or the index of an earlier hole being edited.
  const playedCount = view ? (view.isComplete ? 18 : view.holeIndex) : 0
  const [viewIndex, setViewIndex] = useState(null)
  const holeIndex = viewIndex ?? playedCount
  const editing = holeIndex < playedCount
  const sequence = round ? buildHoleSequence(round.starting_hole) : []
  const hole = sequence[holeIndex]
  const onHole = holeIndex < 18

  const [scores, setScores] = useState({})
  const [par, setPar] = useState(4)
  const [wolfId, setWolfId] = useState('')
  const [partnerId, setPartnerId] = useState('')
  const [poker, setPoker] = useState({})
  const lastLockAt = useRef(0)
  const [showdownWaiting, setShowdownWaiting] = useState(false)
  const [error, setError] = useState('')
  const [showStandings, setShowStandings] = useState(false)
  const [bannerClosed, setBannerClosed] = useState(false)

  // Fresh inputs whenever a different hole is on screen: a saved hole shows
  // exactly what was entered, the next hole starts at par with the scheduled wolf.
  const holeKey = round ? `${round.id}-${holeIndex}-${playedCount}` : ''
  // Which way the hole card slides in: forward from the right, back from the left.
  const lastHole = useRef(holeIndex)
  const slideDirection = useRef(1)
  if (lastHole.current !== holeIndex) {
    slideDirection.current = holeIndex > lastHole.current ? 1 : -1
    lastHole.current = holeIndex
  }

  useEffect(() => {
    if (!round || !results || !onHole) return
    if (editing) {
      const saved = savedHoleInputs(round, results, hole)
      setScores(saved.holeScores)
      setPar(saved.holePar)
      setWolfId(saved.wolfPlayerId)
      setPartnerId(saved.partnerPlayerId)
      setPoker(saved.pokerSelections)
    } else {
      const saved = readRoundHole(results.scores, hole)
      setScores(saved.scores)
      setPar(saved.par)
      setPartnerId('')
      setPoker(makePokerSelections(round.players))
      setWolfId(getScheduledWolf(round, holeIndex, results.wolf)?.id || '')
    }
    setError('')
    // A new hole always starts at the top, so the hole number and wolf are in view.
    scrollRef.current?.scrollTo({ y: 0, animated: false })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [holeKey])

  useEffect(() => {
    if (!showdownWaiting || queue.pendingCount || !round) return
    setShowdownWaiting(false)
    router.push(`/showdown/${round.round_code}?host=1`)
  }, [showdownWaiting, queue.pendingCount, round])

  useEffect(() => {
    if (round) setHostedRound({ roundId: round.id, roundCode: round.round_code })
  }, [round?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  if (loading || (live.round && !queue.ready)) {
    return (
      <Screen backLabel="Home">
        <Loading label={`Loading round ${roundCode}`} />
      </Screen>
    )
  }
  if (!round || !view) {
    return (
      <Screen backLabel="Home">
        <ErrorText>{loadError || 'Round not found.'}</ErrorText>
        <Button title="Home" variant="secondary" onPress={goHome} />
      </Screen>
    )
  }

  const shareRound = () =>
    shareLink(roundLink(round.round_code), 'THE POT live leaderboard')

  const inputs = { holeScores: scores, holePar: par, wolfPlayerId: wolfId, partnerPlayerId: partnerId, pokerSelections: poker }

  function lockHole() {
    // The next hole opens straight away, so a quick second tap would land on
    // it and lock it at par. Ignore taps for a moment after a lock.
    const now = Date.now()
    if (now - lastLockAt.current < 900) return
    setError('')
    const plan = editing
      ? planHoleEdit({ round, results, editIndex: holeIndex, playedCount, inputs })
      : planHoleSave({ round, results, holeIndex, inputs })
    if (plan.error) {
      haptic.error()
      setError(plan.error)
      return
    }
    lastLockAt.current = now
    queue.enqueue(plan.op)
    if (plan.finished) haptic.win()
    else haptic.confirm()
    if (editing) {
      setViewIndex(null)
      showToast(holeSummary(round, plan.write, plan.hole, true))
    } else {
      showToast(plan.finished ? 'Round finished' : holeSummary(round, plan.write, plan.hole, false))
      // The finished view (standings and the showdown) starts at the top.
      if (plan.finished) scrollRef.current?.scrollTo({ y: 0, animated: true })
    }
  }

  function confirmUndo() {
    if (playedCount <= 0) return
    const undoHole = sequence[playedCount - 1]
    haptic.warn()
    Alert.alert(`Undo hole ${undoHole}?`, 'Its Wolf, Skins, Poker and Matchplay results will be removed so you can score it again.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Undo',
        style: 'destructive',
        onPress: () => {
          const plan = planUndo({ round, playedCount })
          if (plan.error) {
            setError(plan.error)
            return
          }
          queue.enqueue(plan.op)
          setViewIndex(null)
        }
      }
    ])
  }

  // The showdown screen reads the round from the server, so hole 18 has to
  // be saved first. If it's still on its way, open the showdown once it lands.
  function openShowdown() {
    if (!queue.pendingCount) {
      router.push(`/showdown/${round.round_code}?host=1`)
      return
    }
    haptic.warn()
    if (!online) {
      Alert.alert('No signal', 'The last holes are kept on this phone. The showdown opens once they’ve saved, so the group can watch along.')
      return
    }
    setShowdownWaiting(true)
    showToast('Saving the last hole, then the showdown opens…')
  }

  function leave() {
    if (queue.pendingCount) {
      haptic.warn()
      Alert.alert(
        'Still saving',
        online
          ? 'Some holes are still being sent. Stay on this screen for a moment so the group sees every hole.'
          : 'No signal, so some holes are only on this phone. Stay on this screen until you’re back in range and they’ve saved.'
      )
      return
    }
    Alert.alert('Leave this round?', 'The round stays saved, but this phone will stop reopening it.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Leave',
        style: 'destructive',
        onPress: async () => {
          await clearHostedRound()
          goHome()
        }
      }
    ])
  }

  const goToHole = index => {
    haptic.tap()
    setViewIndex(index >= playedCount ? null : index)
  }
  const swipeHole = way => goToHole(holeIndex + (way === 'next' ? 1 : -1))
  const canSwipeHole = way => (way === 'next' ? holeIndex < playedCount : holeIndex > 0)

  const others = round.players.filter(p => p.id !== wolfId)
  const showBanner = created === '1' && view.holesScored === 0 && !bannerClosed
  const saveTitle = editing ? `Save Hole ${hole}` : holeIndex === 17 ? 'Lock & Settle' : `Lock Hole ${hole}`

  const holeNav = (
    <View style={styles.holeNav}>
      <NavButton direction="previous" disabled={holeIndex <= 0} onPress={() => goToHole(holeIndex - 1)} />
      <View style={styles.holeTitle}>
        <Eyebrow>SCORING · {round.round_code}</Eyebrow>
        <Heading accessibilityLiveRegion="polite" style={{ textAlign: 'center' }}>
          {onHole ? `Hole ${hole}` : 'Finished'}
        </Heading>
        <Body muted style={styles.small}>
          {!onHole ? '18 holes scored' : editing ? 'Editing a saved hole' : `${holeIndex + 1} of 18`}
        </Body>
        <SyncStatus status={queue.status} online={online} holes={queue.unsentHoles} onRetry={queue.retryNow} />
      </View>
      <NavButton direction="next" disabled={holeIndex >= playedCount || (view.isComplete && holeIndex >= 18)} onPress={() => goToHole(holeIndex + 1)} />
    </View>
  )

  return (
    <Screen
      ref={scrollRef}
      backLabel="Home"
      refreshing={refreshing}
      onRefresh={refresh}
      toast={toast}
      footer={
        onHole ? (
          <View style={{ gap: space.sm }}>
            <ErrorText>{error}</ErrorText>
            <View style={styles.footerRow}>
              <Button
                title="Standings"
                variant="secondary"
                onPress={() => setShowStandings(true)}
                style={styles.footerStandings}
                accessibilityHint="Opens the live pot and every game's standings"
              />
              <Button
                title={saveTitle}
                onPress={() => lockHole()}
                style={styles.footerLock}
                accessibilityHint={editing ? 'Saves the changes and re-scores the holes after it' : 'Saves these scores and moves to the next hole'}
              />
            </View>
            {editing ? <Button title="Back to Current Hole" variant="ghost" onPress={() => goToHole(playedCount)} style={styles.footerGhost} /> : null}
          </View>
        ) : null
      }
    >
      {showBanner && (
        <View style={styles.banner}>
          <View style={{ flex: 1 }} accessible accessibilityLabel={`Round code ${round.round_code.split('').join(' ')}. Share it so the group can follow live.`}>
            <Text style={styles.bannerCode}>{round.round_code}</Text>
            <Text style={styles.bannerText}>Share this code so the group can follow live.</Text>
          </View>
          <Button title="Share" variant="secondary" onPress={shareRound} style={styles.bannerShare} />
          <Pressable onPress={() => setBannerClosed(true)} accessibilityRole="button" accessibilityLabel="Hide round code" hitSlop={8} style={styles.bannerClose}>
            <Text style={styles.bannerCloseText}>✕</Text>
          </Pressable>
        </View>
      )}

      <OfflineBanner online={online} waiting={queue.pendingCount > 0} holes={queue.unsentHoles} />
      {holeNav}

      {onHole && (
        <SlideIn slideKey={holeIndex} direction={slideDirection.current} onSwipe={swipeHole} canSwipe={canSwipeHole} style={styles.slide}>
          {!editing && <WolfBanner view={{ ...view, currentWolf: round.players.find(p => p.id === wolfId) || view.currentWolf }} />}
          {editing && view.hasPoker && (
            <Body muted style={styles.small}>Saving changes re-scores every hole after this one, and may change the poker cards dealt after it.</Body>
          )}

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
                    format={v => String(v)}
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
                {round.players.map((player, i) => (
                  <View key={player.id} style={[styles.pokerPlayer, i === round.players.length - 1 && styles.last]}>
                    <Text style={styles.pokerName}>{player.name}</Text>
                    <View style={styles.flags}>
                      {POKER_FLAGS.map(flag => {
                        const selected = Boolean(poker[player.id]?.[flag.key])
                        return (
                          <Choice
                            key={flag.key}
                            selected={selected}
                            onPress={() => {
                              haptic.tap()
                              setPoker(current => ({ ...current, [player.id]: togglePokerFlag(current[player.id], flag.key) }))
                            }}
                            accessibilityRole="checkbox"
                            accessibilityState={{ checked: selected }}
                            accessibilityLabel={`${player.name} ${flag.label}, ${flag.detail}`}
                            style={styles.flag}
                            label={flag.label}
                            textStyle={styles.flagText}
                            selectedTextStyle={styles.flagTextOn}
                            numberOfLines={1}
                            adjustsFontSizeToFit
                          />
                        )
                      })}
                    </View>
                  </View>
                ))}
              </Card>
            </>
          )}

        </SlideIn>
      )}

      {!onHole && (
        <FadeIn style={styles.slide}>
          <RoundScoreboard round={round} view={view} onOpenShowdown={openShowdown} />
          {view.pokerRevealComplete && (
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
          <Body muted style={[styles.small, { textAlign: 'center' }]}>Spotted a mistake? Use the ‹ arrow to go back and fix any hole.</Body>
        </FadeIn>
      )}

      {!editing && playedCount > 0 && <Button title="Undo Last Hole" variant="ghost" onPress={confirmUndo} />}
      {!editing && <Button title={view.isComplete ? 'Done' : 'Leave Round'} variant="ghost" onPress={leave} />}
      <Button title="Share Round Code" variant="ghost" onPress={shareRound} />

      <Modal visible={showStandings} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setShowStandings(false)}>
        <SafeAreaView style={styles.sheet} edges={['top', 'bottom', 'left', 'right']}>
          <View style={styles.sheetHeader}>
            <Heading size="md">Standings · after {view.holesScored} {view.holesScored === 1 ? 'hole' : 'holes'}</Heading>
            <Button title="Done" variant="ghost" onPress={() => setShowStandings(false)} style={styles.sheetDone} />
          </View>
          <ScrollView contentContainerStyle={styles.sheetBody}>
            <RoundScoreboard round={round} view={view} />
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </Screen>
  )
}

function NavButton({ direction, disabled, onPress }) {
  const previous = direction === 'previous'
  return (
    <PressScale
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={previous ? 'Previous hole' : 'Next hole'}
      accessibilityState={{ disabled: Boolean(disabled) }}
      hitSlop={6}
      scaleTo={0.9}
      restingOpacity={disabled ? 0.3 : 1}
      style={styles.navButton}
    >
      <Text style={styles.navText}>{previous ? '‹' : '›'}</Text>
    </PressScale>
  )
}

const styles = StyleSheet.create({
  small: { fontSize: 13 },
  slide: { gap: space.md },
  holeNav: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  holeTitle: { flex: 1, alignItems: 'center', gap: 2 },
  navButton: {
    width: minTouch + 4,
    height: minTouch + 4,
    borderRadius: radius.md,
    backgroundColor: colors.goldTint,
    alignItems: 'center',
    justifyContent: 'center'
  },
  navDisabled: { opacity: 0.3 },
  navText: { color: colors.gold, fontFamily: fonts.body, fontSize: 34, lineHeight: 38, marginTop: -4 },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    backgroundColor: colors.forestCard,
    borderColor: colors.gold,
    borderWidth: 1,
    borderRadius: radius.lg,
    paddingVertical: space.sm,
    paddingLeft: space.md,
    paddingRight: space.xs
  },
  bannerCode: { color: colors.gold, fontFamily: fonts.heading, fontSize: 26, letterSpacing: 4 },
  bannerText: { color: colors.creamMuted, fontFamily: fonts.body, fontSize: 13 },
  bannerShare: { minHeight: 44, paddingHorizontal: space.md, paddingVertical: 8 },
  bannerClose: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  bannerCloseText: { color: colors.creamMuted, fontSize: 18 },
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
  pokerPlayer: { gap: 6, paddingVertical: space.sm, borderBottomWidth: 1, borderBottomColor: colors.divider },
  pokerName: { color: colors.cream, fontFamily: fonts.bodyBold, fontSize: 16 },
  flags: { flexDirection: 'row', gap: 6 },
  flag: {
    flex: 1,
    minHeight: minTouch,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: 'transparent',
    backgroundColor: colors.creamTint,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4
  },
  flagOn: { backgroundColor: colors.gold, borderColor: colors.gold },
  flagText: { color: colors.cream, fontFamily: fonts.bodyBold, fontSize: 14 },
  flagTextOn: { color: colors.forest },
  footerRow: { flexDirection: 'row', gap: space.sm },
  footerStandings: { flex: 1, paddingHorizontal: space.sm },
  footerLock: { flex: 2, paddingHorizontal: space.sm },
  footerGhost: { minHeight: 44, paddingVertical: 6 },
  sheet: { flex: 1, backgroundColor: colors.forest },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.lg, paddingTop: space.md, gap: space.sm },
  sheetDone: { minHeight: 44, paddingHorizontal: space.sm },
  sheetBody: { padding: space.lg, paddingBottom: 64 }
})
