import { useState } from 'react'
import { router } from 'expo-router'
import { StyleSheet, View } from 'react-native'
import { Body, Button, Card, ErrorText, Eyebrow, Field, Heading, Pill, Screen, SectionTitle } from '../components/ui'
import { Segmented, Stepper, Toggle } from '../components/controls'
import { createRound, validateRoundSetup } from '../data/host'
import { useProfile } from '../data/profile'
import { haptic } from '../lib/haptics'
import { formatDollars } from '../lib/format'
import { space } from '../lib/theme'

const PAIRINGS = [
  { value: '12v34', a: [0, 1], b: [2, 3] },
  { value: '13v24', a: [0, 2], b: [1, 3] },
  { value: '14v23', a: [0, 3], b: [1, 2] }
]

export default function CreateRound() {
  const [playerCount, setPlayerCount] = useState(4)
  const { profile, golferChoices, savedGroups } = useProfile()
  // Player 1 defaults to you when you have a profile.
  const [names, setNames] = useState(() => [profile?.display_name || '', '', '', ''])
  const [profileIds, setProfileIds] = useState(() => [profile?.id || null, null, null, null])
  const [startingHole, setStartingHole] = useState(1)
  const [games, setGames] = useState({ wolf: true, skins: false, poker: false, matchplay: false })
  const [wolf, setWolf] = useState({ dollarsPerPoint: 1, birdieMultiplier: 2, eagleMultiplier: 3 })
  const [skins, setSkins] = useState({ mode: 'individual', pairing: '12v34', dollarsPerSkin: 1, carryovers: true })
  const [poker, setPoker] = useState({ fineValue: 1, buyIn: 10, revealMode: 'end' })
  const [matchplay, setMatchplay] = useState({ pairing: '12v34' })
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const playerName = i => names[i]?.trim() || `Player ${i + 1}`
  const pairingOptions = PAIRINGS.map(p => ({
    value: p.value,
    label: `${playerName(p.a[0])} + ${playerName(p.a[1])}\nv ${playerName(p.b[0])} + ${playerName(p.b[1])}`,
    a11y: `${playerName(p.a[0])} and ${playerName(p.a[1])} versus ${playerName(p.b[0])} and ${playerName(p.b[1])}`
  }))
  const setGame = (key, value) => setGames(current => ({ ...current, [key]: value }))

  // Tap a golfer to put them in the next empty slot, tap again to take them out.
  function toggleGolfer(choice) {
    const active = names.slice(0, playerCount)
    const at = choice.profile_id
      ? profileIds.slice(0, playerCount).indexOf(choice.profile_id)
      : active.findIndex(n => n.trim().toLowerCase() === choice.display_name.toLowerCase())
    if (at >= 0) {
      // Remove and shuffle the rest up so the empty slot is at the end.
      const keep = [0, 1, 2, 3].filter(i => i < playerCount && i !== at)
      const pad = (list, filler) => [...list, ...Array(4).fill(filler)].slice(0, 4)
      setNames(pad(keep.map(i => names[i]), ''))
      setProfileIds(pad(keep.map(i => profileIds[i]), null))
      return
    }
    const empty = active.findIndex(n => !n.trim())
    if (empty < 0) {
      haptic.warn()
      return
    }
    setNames(cur => cur.map((n, i) => (i === empty ? choice.display_name : n)))
    setProfileIds(cur => cur.map((id, i) => (i === empty ? choice.profile_id : id)))
  }

  function loadGroup(group) {
    const members = group.members.slice(0, 4)
    if (members.length < 2) return
    setPlayerCount(members.length)
    setNames([0, 1, 2, 3].map(i => members[i]?.display_name || ''))
    setProfileIds([0, 1, 2, 3].map(i => members[i]?.profile_id || null))
  }

  async function submit() {
    const setup = {
      players: names.slice(0, playerCount).map((name, i) => ({ name, profileId: profileIds[i] })),
      startingHole,
      games,
      wolf,
      skins,
      poker,
      matchplay
    }
    const problem = validateRoundSetup(setup)
    if (problem) {
      haptic.error()
      setError(problem)
      return
    }
    setError('')
    setLoading(true)
    try {
      const round = await createRound(setup)
      haptic.win()
      router.replace(`/host/${round.round_code}?created=1`)
    } catch (err) {
      haptic.error()
      setError(err.message || 'Something went wrong creating the round.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <Screen
      footer={
        <View style={{ gap: space.sm }}>
          <ErrorText>{error}</ErrorText>
          <Button title="Create Round" onPress={submit} loading={loading} feedback="confirm" />
        </View>
      }
    >
      <Eyebrow>NEW ROUND</Eyebrow>
      <Heading>Create the pot.</Heading>

      <SectionTitle title="Players" />
      <Segmented
        label="Number of players"
        value={playerCount}
        onChange={setPlayerCount}
        options={[2, 3, 4].map(n => ({ value: n, label: String(n), a11y: `${n} players` }))}
      />
      {savedGroups.length > 0 && (
        <View style={styles.chips}>
          {savedGroups.map(group => (
            <Pill key={group.id} onPress={() => loadGroup(group)} accessibilityLabel={`Load ${group.name}: ${group.members.map(m => m.display_name).join(', ')}`}>
              {group.name}
            </Pill>
          ))}
        </View>
      )}
      {golferChoices.length > 0 && (
        <View style={styles.chips}>
          {golferChoices.map(choice => {
            const selected = choice.profile_id
              ? profileIds.slice(0, playerCount).includes(choice.profile_id)
              : names.slice(0, playerCount).some(n => n.trim().toLowerCase() === choice.display_name.toLowerCase())
            return (
              <Pill key={choice.key} selected={selected} onPress={() => toggleGolfer(choice)} accessibilityLabel={`${choice.display_name}, ${choice.label}`}>
                {choice.display_name}{choice.label === 'You' ? ' · You' : ''}
              </Pill>
            )
          })}
        </View>
      )}
      {names.slice(0, playerCount).map((name, index) => (
        <Field
          key={index}
          label={`PLAYER ${index + 1}`}
          value={name}
          placeholder={`Player ${index + 1}`}
          onChangeText={value => {
            setNames(current => current.map((n, i) => (i === index ? value : n)))
            setProfileIds(current => current.map((id, i) => (i === index ? null : id)))
          }}
          autoCapitalize="words"
          returnKeyType="next"
          textContentType="name"
        />
      ))}

      <SectionTitle title="Starting hole" />
      <Stepper label="Tee off on" value={startingHole} onChange={setStartingHole} min={1} max={18} format={v => `Hole ${v}`} />

      <SectionTitle title="Games" />
      <Card>
        <Toggle label="Wolf" detail="3 or 4 players" value={games.wolf} onChange={v => setGame('wolf', v)} />
        {games.wolf && (
          <View style={styles.settings}>
            <Stepper label="Per point" value={wolf.dollarsPerPoint} min={0} max={50} onChange={v => setWolf({ ...wolf, dollarsPerPoint: v })} format={formatDollars} />
            <Stepper label="Birdie multiplier" value={wolf.birdieMultiplier} min={1} max={5} onChange={v => setWolf({ ...wolf, birdieMultiplier: v })} format={v => `×${v}`} />
            <Stepper label="Eagle multiplier" value={wolf.eagleMultiplier} min={1} max={5} onChange={v => setWolf({ ...wolf, eagleMultiplier: v })} format={v => `×${v}`} />
          </View>
        )}
      </Card>

      <Card>
        <Toggle label="Skins" detail="Lowest unique score wins the hole" value={games.skins} onChange={v => setGame('skins', v)} />
        {games.skins && (
          <View style={styles.settings}>
            <Segmented
              label="Skins format"
              value={skins.mode}
              onChange={mode => setSkins({ ...skins, mode })}
              options={[{ value: 'individual', label: 'Individual' }, { value: 'team', label: 'Team' }]}
            />
            {skins.mode === 'team' &&
              (playerCount === 4 ? (
                <Segmented label="Teams" value={skins.pairing} onChange={pairing => setSkins({ ...skins, pairing })} options={pairingOptions} />
              ) : (
                <Body muted>Team Skins requires 4 players.</Body>
              ))}
            <Stepper label="Per skin" value={skins.dollarsPerSkin} min={0} max={50} onChange={v => setSkins({ ...skins, dollarsPerSkin: v })} format={formatDollars} />
            <Toggle label="Carryovers" detail="Tied holes roll into the next" value={skins.carryovers} onChange={v => setSkins({ ...skins, carryovers: v })} />
          </View>
        )}
      </Card>

      <Card>
        <Toggle label="3-Putt Poker" detail="Earn cards, pay fines, best hand wins" value={games.poker} onChange={v => setGame('poker', v)} />
        {games.poker && (
          <View style={styles.settings}>
            <Stepper label="Buy-in" value={poker.buyIn} min={0} max={200} step={5} onChange={v => setPoker({ ...poker, buyIn: v })} format={formatDollars} />
            <Stepper label="Per fine" value={poker.fineValue} min={0} max={50} onChange={v => setPoker({ ...poker, fineValue: v })} format={formatDollars} />
            <Segmented
              label="Reveal hands"
              value={poker.revealMode}
              onChange={revealMode => setPoker({ ...poker, revealMode })}
              options={[{ value: 'live', label: 'As you go' }, { value: 'end', label: 'At the end' }]}
            />
          </View>
        )}
      </Card>

      <Card>
        <Toggle label="Team Matchplay" detail="Best ball decides who buys lunch" value={games.matchplay} onChange={v => setGame('matchplay', v)} />
        {games.matchplay &&
          (playerCount !== 4 ? (
            <Body muted>Team Matchplay requires 4 players.</Body>
          ) : games.skins && skins.mode === 'team' ? (
            <Body muted>Uses the same teams as Team Skins.</Body>
          ) : (
            <View style={styles.settings}>
              <Segmented label="Teams" value={matchplay.pairing} onChange={pairing => setMatchplay({ pairing })} options={pairingOptions} />
            </View>
          ))}
      </Card>
    </Screen>
  )
}

const styles = StyleSheet.create({
  settings: { gap: space.md, marginTop: space.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }
})
