import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { router, useLocalSearchParams } from 'expo-router'
import { Modal, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useKeepAwake } from 'expo-keep-awake'
import { Body, Button, Card, ErrorText, Eyebrow, Heading, Screen, SectionTitle, useToast } from '../../../components/ui'
import { Segmented, Stepper } from '../../../components/controls'
import { Choice, Loading, PressScale, SlideIn } from '../../../components/Motion'
import { RoundScoreboard } from '../../../components/RoundScoreboard'
import { fetchSideRound, holePar, saveEventHole, savedEventScores, useLiveEvent } from '../../../data/events'
import { buildRoundView } from '../../../lib/roundView'
import { OfflineBanner, describeSaveError, useOnline, useRetryWhenOnline } from '../../../lib/network'
import { haptic } from '../../../lib/haptics'
import { colors, fonts, minTouch, radius, space } from '../../../lib/theme'
import { getScheduledWolf } from '../../../../../shared/scoring.js'
import { savedHoleInputs, togglePokerFlag } from '../../../../../shared/hole.js'
import { reportError } from '../../../lib/monitor'

const POKER_FLAGS = [
  { key: 'onePutt', label: '1-putt', detail: '+1 card' },
  { key: 'chipIn', label: 'Chip-in', detail: '+2 cards' },
  { key: 'threePutt', label: '3-putt', detail: '1 fine' },
  { key: 'fourPutt', label: '4-putt', detail: '2 fines' }
]

export default function EventScoring() {
  useKeepAwake()
  const { code } = useLocalSearchParams()
  const eventCode = String(code || '').toUpperCase()
  const { event, myGroup, error: loadError, loading, reload } = useLiveEvent(eventCode)

  const [side, setSide] = useState(null)
  const [hole, setHole] = useState(null)
  const [par, setPar] = useState(4)
  const [scores, setScores] = useState({})
  const [wolfId, setWolfId] = useState('')
  const [partnerId, setPartnerId] = useState('')
  const [poker, setPoker] = useState({})
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const [error, setError] = useState('')
  const [showPot, setShowPot] = useState(false)
  // Which way the hole card slides in: forward from the right, back from the left.
  const lastHole = useRef(hole)
  const slideDirection = useRef(1)
  if (lastHole.current !== hole) {
    slideDirection.current = (hole ?? 0) > (lastHole.current ?? 0) ? 1 : -1
    lastHole.current = hole
  }
  const scrollRef = useRef(null)
  const [toast, showToast] = useToast()
  const online = useOnline()
  const retry = useRetryWhenOnline(online)

  const loadSide = useCallback(async () => {
    if (!myGroup?.round_id) return null
    const fresh = await fetchSideRound(myGroup.round_id)
    setSide(fresh)
    return fresh
  }, [myGroup?.round_id])

  useEffect(() => {
    loadSide().catch(err => {
      reportError(err)
      setError(err.message)
    })
  }, [loadSide])

  // Start on the group's current hole.
  useEffect(() => {
    if (myGroup && hole == null) setHole(Math.min(18, Number(myGroup.current_hole) || 1))
  }, [myGroup, hole])

  // Fill the inputs for the hole being scored.
  useEffect(() => {
    if (!event || !myGroup || hole == null) return
    setPar(holePar(event, hole))
    setScores(savedEventScores(event, myGroup, hole))
    scrollRef.current?.scrollTo({ y: 0, animated: false })
    if (side?.round) {
      // A hole that is already saved opens with everything entered for it.
      const saved = savedHoleInputs(side.round, side.results, hole)
      setWolfId(saved.wolfPlayerId || getScheduledWolf(side.round, hole - 1, side.results.wolf)?.id || '')
      setPartnerId(saved.partnerPlayerId)
      setPoker(saved.pokerSelections)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hole, myGroup?.id, side?.round?.id])

  const sideView = useMemo(() => (side?.round?.games.length ? buildRoundView(side.round, side.results) : null), [side])

  if (loading) return <Screen><Loading label="Loading your group" /></Screen>
  if (!event || !myGroup) {
    return (
      <Screen>
        <ErrorText>{loadError || 'Your event group could not be found on this phone.'}</ErrorText>
        <Button title="Back" variant="secondary" onPress={() => router.back()} />
      </Screen>
    )
  }

  const progress = Math.min(18, Number(myGroup.current_hole) || 1)
  const sideRound = side?.round
  const hasGame = type => Boolean(sideRound?.games.some(g => g.game_type === type))
  const roundPlayerFor = p => sideRound?.players.find(rp => rp.id === p.round_player_id || Number(rp.player_order) === Number(p.player_order))

  async function save({ fromQueue = false } = {}) {
    // A second tap before the button shows as busy must not start a second save.
    if (savingRef.current) return
    setError('')
    // The queued save is replayed once the phone is back online; this
    // closure's `online` is still the old offline value, so skip the check.
    if (!online && !fromQueue) {
      haptic.warn()
      retry.queue(() => save({ fromQueue: true }))
      return
    }
    savingRef.current = true
    setSaving(true)
    try {
      // Side-game poker flags are keyed by side-round player.
      const outcome = await saveEventHole({
        event,
        group: myGroup,
        side,
        hole,
        par,
        scores,
        wolfPlayerId: wolfId,
        partnerPlayerId: partnerId,
        pokerSelections: poker
      })
      if (outcome.finished) haptic.win()
      else haptic.confirm()
      await Promise.all([reload(), loadSide()])
      if (outcome.finished) router.dismissTo(`/event/${event.event_code}`)
      else {
        showToast(hole < progress ? `Hole ${hole} updated` : `Hole ${hole} saved`)
        setHole(outcome.nextHole)
      }
    } catch (err) {
      reportError(err)
      haptic.error()
      setError(describeSaveError(err))
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  return (
    <Screen
      ref={scrollRef}
      toast={toast}
      footer={
        <View style={{ gap: space.sm }}>
          <ErrorText>{error}</ErrorText>
          <View style={styles.footerRow}>
            {sideView ? (
              <Button title="Group Pot" variant="secondary" onPress={() => setShowPot(true)} style={styles.footerSide} accessibilityHint="Opens your group's side-game standings" />
            ) : null}
            <Button title={hole === 18 ? 'Save & Finish' : `Save Hole ${hole}`} onPress={() => save()} loading={saving} feedback="press" style={styles.footerMain} />
          </View>
        </View>
      }
    >
      <OfflineBanner online={online} waiting={retry.waiting} />
      <Eyebrow>{event.name.toUpperCase()} · GROUP {myGroup.group_number}</Eyebrow>
      <View style={styles.holeNav}>
        <NavButton previous disabled={hole <= 1} onPress={() => setHole(h => Math.max(1, h - 1))} />
        <View style={{ alignItems: 'center', flex: 1 }}>
          <Heading accessibilityLiveRegion="polite">Hole {hole}</Heading>
          {hole < progress && <Body muted style={{ fontSize: 13 }}>Editing a saved hole</Body>}
        </View>
        <NavButton disabled={hole >= progress} onPress={() => setHole(h => Math.min(progress, h + 1))} />
      </View>

      <SlideIn
        slideKey={hole}
        direction={slideDirection.current}
        style={styles.slide}
        onSwipe={way => {
          haptic.tap()
          setHole(h => (way === 'next' ? Math.min(progress, h + 1) : Math.max(1, h - 1)))
        }}
        canSwipe={way => (way === 'next' ? hole < progress : hole > 1)}
      >
      <Card>
        <Stepper label="Par" value={par} min={3} max={5} onChange={setPar} />
      </Card>

      <SectionTitle title={`${event.scoring_basis === 'nett' ? 'Nett' : 'Gross'} scores`} detail="Blank counts as par" />
      <Card>
        {myGroup.players.map((player, i) => {
          const raw = scores[player.id]
          const value = raw === '' || raw == null ? par : Number(raw)
          return (
            <View key={player.id} style={[styles.scoreRow, i === myGroup.players.length - 1 && styles.last]}>
              <Text style={styles.playerName}>{player.display_name}</Text>
              <Stepper label={`${player.display_name} score`} hideLabel large value={value} min={1} max={20} onChange={next => setScores(cur => ({ ...cur, [player.id]: String(next) }))} />
            </View>
          )
        })}
      </Card>

      {hasGame('wolf') && (
        <>
          <SectionTitle title="Wolf" />
          <Card>
            <Body muted>Wolf this hole</Body>
            <Segmented label="Wolf this hole" value={wolfId} onChange={id => { setWolfId(id); if (id === partnerId) setPartnerId('') }} options={sideRound.players.map(p => ({ value: p.id, label: p.name }))} />
            <Body muted>Partner</Body>
            <Segmented
              label="Wolf partner"
              value={partnerId}
              onChange={setPartnerId}
              options={[{ value: '', label: 'Lone Wolf' }, ...sideRound.players.filter(p => p.id !== wolfId).map(p => ({ value: p.id, label: p.name }))]}
            />
          </Card>
        </>
      )}

      {hasGame('poker') && (
        <>
          <SectionTitle title="3-Putt Poker" />
          <Card>
            {myGroup.players.map(player => {
              const rp = roundPlayerFor(player)
              if (!rp) return null
              return (
                <View key={player.id} style={{ gap: space.sm, paddingVertical: space.sm }}>
                  <Text style={styles.playerName}>{player.display_name}</Text>
                  <View style={styles.flags}>
                    {POKER_FLAGS.map(flag => {
                      const selected = Boolean(poker[rp.id]?.[flag.key])
                      return (
                        <Choice
                          key={flag.key}
                          selected={selected}
                          onPress={() => {
                            haptic.tap()
                            setPoker(cur => ({ ...cur, [rp.id]: togglePokerFlag(cur[rp.id], flag.key) }))
                          }}
                          accessibilityRole="checkbox"
                          accessibilityState={{ checked: selected }}
                          accessibilityLabel={`${player.display_name} ${flag.label}, ${flag.detail}`}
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
              )
            })}
          </Card>
        </>
      )}

      </SlideIn>

      {sideView && (
        <Modal visible={showPot} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setShowPot(false)}>
          <SafeAreaView style={styles.sheet} edges={['top', 'bottom', 'left', 'right']}>
            <View style={styles.sheetHeader}>
              <Heading size="md">Your group’s pot</Heading>
              <Button title="Done" variant="ghost" onPress={() => setShowPot(false)} style={styles.sheetDone} />
            </View>
            <ScrollView contentContainerStyle={styles.sheetBody}>
              <Body muted>Side games only. Not part of the event leaderboard.</Body>
              <RoundScoreboard round={sideRound} view={sideView} />
            </ScrollView>
          </SafeAreaView>
        </Modal>
      )}

      <Button title="Event Leaderboard" variant="ghost" onPress={() => router.dismissTo(`/event/${event.event_code}`)} />
    </Screen>
  )
}

function NavButton({ previous, disabled, onPress }) {
  return (
    <PressScale
      onPress={() => {
        haptic.tap()
        onPress()
      }}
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
  holeNav: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  slide: { gap: space.md },
  footerRow: { flexDirection: 'row', gap: space.sm },
  footerSide: { flex: 1, paddingHorizontal: space.sm },
  footerMain: { flex: 2, paddingHorizontal: space.sm },
  navButton: { width: minTouch + 4, height: minTouch + 4, borderRadius: radius.md, backgroundColor: colors.goldTint, alignItems: 'center', justifyContent: 'center' },
  navText: { color: colors.gold, fontFamily: fonts.body, fontSize: 34, lineHeight: 38, marginTop: -4 },
  flag: { flex: 1, minHeight: minTouch, borderRadius: radius.md, borderWidth: 1, borderColor: 'transparent', backgroundColor: colors.creamTint, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  flagOn: { backgroundColor: colors.gold, borderColor: colors.gold },
  flagText: { color: colors.cream, fontFamily: fonts.bodyBold, fontSize: 14 },
  flagTextOn: { color: colors.forest },
  sheet: { flex: 1, backgroundColor: colors.forest },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.lg, paddingTop: space.md, gap: space.sm },
  sheetDone: { minHeight: 44, paddingHorizontal: space.sm },
  sheetBody: { padding: space.lg, paddingBottom: 64, gap: space.sm },
  scoreRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: space.sm, borderBottomWidth: 1, borderBottomColor: colors.divider, gap: space.sm },
  last: { borderBottomWidth: 0 },
  playerName: { color: colors.cream, fontFamily: fonts.bodyBold, fontSize: 18, flex: 1 },
  flags: { flexDirection: 'row', gap: 6 }
})
