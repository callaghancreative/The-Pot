import { useCallback, useEffect, useMemo, useState } from 'react'
import { router, useLocalSearchParams } from 'expo-router'
import { StyleSheet, Text, View } from 'react-native'
import { useKeepAwake } from 'expo-keep-awake'
import { Body, Button, Card, ErrorText, Eyebrow, Heading, Pill, Screen, SectionTitle } from '../../../components/ui'
import { Segmented, Stepper } from '../../../components/controls'
import { RoundScoreboard } from '../../../components/RoundScoreboard'
import { fetchSideRound, holePar, saveEventHole, savedEventScores, useLiveEvent } from '../../../data/events'
import { buildRoundView } from '../../../lib/roundView'
import { OfflineBanner, useOnline, useRetryWhenOnline } from '../../../lib/network'
import { haptic } from '../../../lib/haptics'
import { colors, fonts, space } from '../../../lib/theme'
import { getScheduledWolf, makePokerSelections } from '../../../../../shared/scoring.js'
import { togglePokerFlag } from '../../../../../shared/hole.js'

const POKER_FLAGS = [
  { key: 'onePutt', label: '1-putt' },
  { key: 'chipIn', label: 'Chip-in' },
  { key: 'threePutt', label: '3-putt' },
  { key: 'fourPutt', label: '4-putt' }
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
  const [error, setError] = useState('')
  const online = useOnline()
  const retry = useRetryWhenOnline(online)

  const loadSide = useCallback(async () => {
    if (!myGroup?.round_id) return null
    const fresh = await fetchSideRound(myGroup.round_id)
    setSide(fresh)
    return fresh
  }, [myGroup?.round_id])

  useEffect(() => {
    loadSide().catch(err => setError(err.message))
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
    setPartnerId('')
    if (side?.round) {
      setWolfId(getScheduledWolf(side.round, hole - 1, side.results.wolf)?.id || '')
      setPoker(makePokerSelections(side.round.players))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hole, myGroup?.id, side?.round?.id])

  const sideView = useMemo(() => (side?.round?.games.length ? buildRoundView(side.round, side.results) : null), [side])

  if (loading) return <Screen><Body muted>Loading…</Body></Screen>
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

  async function save() {
    setError('')
    if (!online) {
      haptic.warn()
      retry.queue(save)
      return
    }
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
      if (outcome.finished) router.replace(`/event/${event.event_code}`)
      else setHole(outcome.nextHole)
    } catch (err) {
      haptic.error()
      setError(err.message || 'Could not save the hole.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Screen
      footer={
        <View style={{ gap: space.sm }}>
          <ErrorText>{error}</ErrorText>
          <Button title={hole === 18 ? 'Save Hole 18 & Finish' : `Save Hole ${hole}`} onPress={save} loading={saving} feedback="none" />
        </View>
      }
    >
      <OfflineBanner online={online} waiting={retry.waiting} />
      <Eyebrow>{event.name.toUpperCase()} · GROUP {myGroup.group_number}</Eyebrow>
      <View style={styles.holeNav}>
        <Button title="‹" variant="secondary" style={styles.navButton} disabled={hole <= 1} onPress={() => setHole(h => Math.max(1, h - 1))} accessibilityHint="Previous hole" />
        <View style={{ alignItems: 'center', flex: 1 }}>
          <Heading accessibilityLiveRegion="polite">Hole {hole}</Heading>
          {hole < progress && <Body muted style={{ fontSize: 13 }}>Editing a saved hole</Body>}
        </View>
        <Button title="›" variant="secondary" style={styles.navButton} disabled={hole >= progress} onPress={() => setHole(h => Math.min(progress, h + 1))} accessibilityHint="Next hole" />
      </View>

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
                    {POKER_FLAGS.map(flag => (
                      <Pill key={flag.key} selected={poker[rp.id]?.[flag.key]} accessibilityLabel={`${player.display_name} ${flag.label}`} onPress={() => setPoker(cur => ({ ...cur, [rp.id]: togglePokerFlag(cur[rp.id], flag.key) }))}>
                        {flag.label}
                      </Pill>
                    ))}
                  </View>
                </View>
              )
            })}
          </Card>
        </>
      )}

      {sideView && (
        <>
          <SectionTitle title="Your group’s pot" detail="Not part of the event table" />
          <RoundScoreboard round={sideRound} view={sideView} />
        </>
      )}

      <Button title="Event Leaderboard" variant="ghost" onPress={() => router.replace(`/event/${event.event_code}`)} />
    </Screen>
  )
}

const styles = StyleSheet.create({
  holeNav: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  navButton: { width: 56, paddingHorizontal: 0 },
  scoreRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: space.sm, borderBottomWidth: 1, borderBottomColor: colors.divider, gap: space.sm },
  last: { borderBottomWidth: 0 },
  playerName: { color: colors.cream, fontFamily: fonts.bodyBold, fontSize: 18, flex: 1 },
  flags: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }
})
