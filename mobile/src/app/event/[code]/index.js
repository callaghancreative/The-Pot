import { useEffect, useState } from 'react'
import { router, useLocalSearchParams } from 'expo-router'
import { StyleSheet, Text, View } from 'react-native'
import { eventLink, shareLink } from '../../../lib/shareLink'
import { Body, Button, Card, ErrorText, Eyebrow, Heading, Screen, SectionTitle, goHome } from '../../../components/ui'
import { Loading } from '../../../components/Motion'
import { Segmented, Stepper, Toggle } from '../../../components/controls'
import { PlayerPicker } from '../../../components/PlayerPicker'
import { buildEventLeaderboard, enterEventGroup, formatToPar, useLiveEvent, validateGroupEntry } from '../../../data/events'
import { useProfile } from '../../../data/profile'
import { haptic } from '../../../lib/haptics'
import { formatDollars } from '../../../lib/format'
import { colors, fonts, space } from '../../../lib/theme'
import { reportError } from '../../../lib/monitor'

export default function EventLobby() {
  const { code, created } = useLocalSearchParams()
  const eventCode = String(code || '').toUpperCase()
  const { event, myGroup, error, loading, refreshing, refresh, reload } = useLiveEvent(eventCode)

  if (loading) return <Screen><Loading label={`Loading event ${eventCode}`} /></Screen>
  if (!event) {
    return (
      <Screen>
        <ErrorText>{error || 'Event not found.'}</ErrorText>
        <Button title="Back" variant="secondary" onPress={() => router.back()} />
      </Screen>
    )
  }

  const share = () => shareLink(eventLink(event.event_code), `${event.name} live leaderboard`)
  const board = buildEventLeaderboard(event)

  return (
    <Screen refreshing={refreshing} onRefresh={refresh}>
      <Eyebrow>EVENT · {event.event_code}</Eyebrow>
      <Heading>{event.name}</Heading>
      <Body muted>
        {event.groups.length} group{event.groups.length === 1 ? '' : 's'} entered · {event.scoring_basis === 'nett' ? 'Nett' : 'Gross'} scoring
      </Body>

      {created === '1' && (
        <Card style={styles.createdCard}>
          <Eyebrow>EVENT CREATED</Eyebrow>
          <Text style={styles.code} accessibilityLabel={`Event code ${event.event_code.split('').join(' ')}`}>{event.event_code}</Text>
          <Body muted style={{ textAlign: 'center' }}>Share this code with the group scorers. Each scorer enters their own group and the field builds itself.</Body>
        </Card>
      )}
      <Button title="Share Event" variant="secondary" onPress={share} />

      {myGroup ? (
        <Card>
          <Eyebrow>YOUR GROUP · GROUP {myGroup.group_number}</Eyebrow>
          <Body>{myGroup.players.map(p => p.display_name).join(' · ')}</Body>
          <Body muted>{myGroup.status === 'completed' ? 'Finished' : `On hole ${myGroup.current_hole || 1}`}</Body>
          <Button title={myGroup.status === 'completed' ? 'Review My Group' : 'Score My Group'} onPress={() => router.push(`/event/${event.event_code}/score`)} />
        </Card>
      ) : (
        <EnterGroup eventCode={event.event_code} onEntered={reload} />
      )}

      <SectionTitle title="Leaderboard" detail={event.scoring_basis === 'nett' ? 'Nett' : 'Gross'} />
      <Card>
        <View style={styles.header} importantForAccessibility="no-hide-descendants">
          <Text style={[styles.headerText, styles.pos]}>Pos</Text>
          <Text style={[styles.headerText, styles.name]}>Golfer</Text>
          <Text style={[styles.headerText, styles.num]}>Thru</Text>
          <Text style={[styles.headerText, styles.num]}>Score</Text>
        </View>
        {board.length === 0 && <Body muted>No groups entered yet.</Body>}
        {board.map((row, i) => (
          <View
            key={row.id}
            style={[styles.line, i === board.length - 1 && styles.last]}
            accessible
            accessibilityLabel={`${row.thru ? `Position ${row.position}` : 'Not started'}, ${row.display_name}, group ${row.group_number}, ${row.thru ? `${formatToPar(row.toPar, row.thru).replace('E', 'even').replace('+', 'plus ').replace('-', 'minus ')} through ${row.thru}` : ''}`}
          >
            <Text style={[styles.posText, styles.pos]}>{row.thru ? row.position : '—'}</Text>
            <View style={styles.name}>
              <Text style={styles.nameText}>{row.display_name}</Text>
              <Text style={styles.sub}>Group {row.group_number}</Text>
            </View>
            <Text style={[styles.numText, styles.num]}>{row.thru || '—'}</Text>
            <Text style={[styles.numText, styles.num, row.toPar < 0 && row.thru ? styles.under : null]}>{formatToPar(row.toPar, row.thru)}</Text>
          </View>
        ))}
      </Card>
      <Body muted style={{ fontSize: 13 }}>
        Each group scorer enters one {event.scoring_basis === 'nett' ? 'nett' : 'gross'} score per golfer. The table updates automatically.
      </Body>
      <Button title="Leave Event" variant="ghost" onPress={goHome} />
    </Screen>
  )
}

function EnterGroup({ eventCode, onEntered }) {
  const { profile } = useProfile()
  const [playerCount, setPlayerCount] = useState(4)
  const [names, setNames] = useState(() => [profile?.display_name || '', '', '', ''])
  const [profileIds, setProfileIds] = useState(() => [profile?.id || null, null, null, null])
  const [games, setGames] = useState({ wolf: false, skins: false, poker: false })
  const [wolf, setWolf] = useState({ dollarsPerPoint: 1, birdieMultiplier: 2, eagleMultiplier: 3 })
  const [skins, setSkins] = useState({ mode: 'individual', pairing: '12v34', dollarsPerSkin: 1, carryovers: true })
  const [poker, setPoker] = useState({ fineValue: 1, buyIn: 10 })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [showMissing, setShowMissing] = useState(false)

  useEffect(() => {
    setError('')
  }, [names, playerCount, games, skins.mode])

  async function submit() {
    const entry = { players: names.slice(0, playerCount).map((name, i) => ({ name, profileId: profileIds[i] })), games, wolf, skins, poker }
    const problem = validateGroupEntry(entry)
    if (problem) {
      haptic.error()
      setError(problem)
      setShowMissing(names.slice(0, playerCount).some(n => !n.trim()))
      return
    }
    setError('')
    setBusy(true)
    try {
      await enterEventGroup(eventCode, entry)
      haptic.win()
      await onEntered()
    } catch (err) {
      reportError(err)
      haptic.error()
      setError(err.message || 'Could not enter your group in the event.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <SectionTitle title="Enter your group" />
      <Body muted>Add the golfers you’re scoring.</Body>
      <PlayerPicker playerCount={playerCount} setPlayerCount={setPlayerCount} names={names} setNames={setNames} profileIds={profileIds} setProfileIds={setProfileIds} label="GOLFER" showMissing={showMissing} />

      <SectionTitle title="Your group’s games" detail="Optional" />
      <Body muted style={{ fontSize: 14 }}>These only affect your fourball’s pot, not the event leaderboard.</Body>
      <Card>
        <Toggle label="Wolf" value={games.wolf} onChange={v => setGames({ ...games, wolf: v })} />
        {games.wolf && (
          <View style={styles.settings}>
            <Stepper label="Per point" value={wolf.dollarsPerPoint} min={0} max={50} onChange={v => setWolf({ ...wolf, dollarsPerPoint: v })} format={formatDollars} />
            <Stepper label="Birdie multiplier" value={wolf.birdieMultiplier} min={1} max={5} onChange={v => setWolf({ ...wolf, birdieMultiplier: v })} format={v => `×${v}`} />
            <Stepper label="Eagle multiplier" value={wolf.eagleMultiplier} min={1} max={5} onChange={v => setWolf({ ...wolf, eagleMultiplier: v })} format={v => `×${v}`} />
          </View>
        )}
      </Card>
      <Card>
        <Toggle label="Skins" value={games.skins} onChange={v => setGames({ ...games, skins: v })} />
        {games.skins && (
          <View style={styles.settings}>
            <Segmented label="Skins format" value={skins.mode} onChange={mode => setSkins({ ...skins, mode })} options={[{ value: 'individual', label: 'Individual' }, { value: 'team', label: 'Team' }]} />
            {skins.mode === 'team' && (
              <Segmented
                label="Teams"
                value={skins.pairing}
                onChange={pairing => setSkins({ ...skins, pairing })}
                vertical
                options={[[0, 1, 2, 3], [0, 2, 1, 3], [0, 3, 1, 2]].map(([a, b, c, d], i) => {
                  const n = j => names[j]?.trim() || `Golfer ${j + 1}`
                  return { value: ['12v34', '13v24', '14v23'][i], label: `${n(a)} & ${n(b)}  v  ${n(c)} & ${n(d)}`, a11y: `${n(a)} and ${n(b)} versus ${n(c)} and ${n(d)}` }
                })}
              />
            )}
            <Stepper label="Per skin" value={skins.dollarsPerSkin} min={0} max={50} onChange={v => setSkins({ ...skins, dollarsPerSkin: v })} format={formatDollars} />
            <Toggle label="Carryovers" value={skins.carryovers} onChange={v => setSkins({ ...skins, carryovers: v })} />
          </View>
        )}
      </Card>
      <Card>
        <Toggle label="3-Putt Poker" value={games.poker} onChange={v => setGames({ ...games, poker: v })} />
        {games.poker && (
          <View style={styles.settings}>
            <Stepper label="Buy-in" value={poker.buyIn} min={0} max={200} step={5} onChange={v => setPoker({ ...poker, buyIn: v })} format={formatDollars} />
            <Stepper label="Per fine" value={poker.fineValue} min={0} max={50} onChange={v => setPoker({ ...poker, fineValue: v })} format={formatDollars} />
          </View>
        )}
      </Card>
      <ErrorText>{error}</ErrorText>
      <Button title="Enter My Group" onPress={submit} loading={busy} feedback="press" />
    </>
  )
}

const styles = StyleSheet.create({
  createdCard: { alignItems: 'center', paddingVertical: space.lg },
  code: { color: colors.gold, fontFamily: fonts.heading, fontSize: 52, letterSpacing: 10 },
  settings: { gap: space.md, marginTop: space.sm },
  header: { flexDirection: 'row', paddingBottom: 6, borderBottomWidth: 1, borderBottomColor: colors.divider },
  headerText: { color: colors.creamMuted, fontFamily: fonts.bodyBold, fontSize: 12 },
  line: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.divider, minHeight: 48 },
  last: { borderBottomWidth: 0 },
  pos: { width: 40 },
  name: { flex: 1 },
  num: { width: 56, textAlign: 'right' },
  posText: { color: colors.gold, fontFamily: fonts.heading, fontSize: 18 },
  nameText: { color: colors.cream, fontFamily: fonts.bodyBold, fontSize: 16 },
  sub: { color: colors.creamMuted, fontFamily: fonts.body, fontSize: 13 },
  numText: { color: colors.cream, fontFamily: fonts.heading, fontSize: 18 },
  under: { color: colors.gold }
})
