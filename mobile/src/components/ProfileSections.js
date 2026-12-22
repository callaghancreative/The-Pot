import { useState } from 'react'
import { Alert, StyleSheet, Text, View } from 'react-native'
import { Body, Button, Card, ErrorText, Field, Pill } from './ui'
import { useProfile } from '../data/profile'
import { haptic } from '../lib/haptics'
import { colors, fonts, space } from '../lib/theme'
import { reportError } from '../lib/monitor'

// The profile's people screens: My Golfers, Line-ups and Crews.

// Runs an action, showing its error and buzzing on success or failure.
export function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = async (fn, { success } = {}) => {
    setError('')
    setBusy(true)
    try {
      await fn()
      haptic[success || 'confirm']()
      return true
    } catch (err) {
      reportError(err)
      haptic.error()
      setError(err.message || 'Something went wrong.')
      return false
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, run }
}

export function MyGolfers() {
  const p = useProfile()
  const [code, setCode] = useState('')
  const [guest, setGuest] = useState('')
  const { busy, error, run } = useAction()
  return (
    <>
      <Body muted style={styles.small}>Add a friend by their golfer code, or add a guest, so they’re ready to pick for a round.</Body>
      <Card>
        {p.savedGolfers.length === 0 && <Body muted>No golfers yet.</Body>}
        {p.savedGolfers.map((g, i) => (
          <View key={g.id} style={[styles.memberRow, styles.golferRow, i === p.savedGolfers.length - 1 && styles.lastRow]}>
            <View style={{ flex: 1 }}>
              <Text style={styles.golferName}>{g.display_name}</Text>
              <Text style={styles.golferKind}>{g.linked_profile_id ? 'Linked by golfer code' : 'Guest'}</Text>
            </View>
            <Button
              title="Remove"
              variant="ghost"
              style={styles.inlineButton}
              accessibilityHint={`Removes ${g.display_name} from My Golfers`}
              onPress={() =>
                Alert.alert(`Remove ${g.display_name}?`, 'They’ll stay in rounds you’ve already played.', [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Remove', style: 'destructive', onPress: () => run(() => p.removeGolfer(g)) }
                ])
              }
            />
          </View>
        ))}
      </Card>
      <Field label="FRIEND’S GOLFER CODE" value={code} onChangeText={v => setCode(v.toUpperCase())} autoCapitalize="characters" autoCorrect={false} placeholder="Golfer code" />
      <Button title="Add Friend" variant="secondary" loading={busy} onPress={() => run(async () => { await p.linkByCode(code); setCode('') })} feedback="press" />
      <Field label="GUEST NAME" value={guest} onChangeText={setGuest} autoCapitalize="words" placeholder="Guest golfer name" />
      <Button title="Add Guest" variant="secondary" loading={busy} onPress={() => run(async () => { await p.addGuest(guest); setGuest('') })} feedback="press" />
      <ErrorText>{error}</ErrorText>
    </>
  )
}

export function SavedGroups() {
  const p = useProfile()
  const [name, setName] = useState('')
  const [picked, setPicked] = useState([])
  const { busy, error, run } = useAction()
  const toggle = key => setPicked(cur => (cur.includes(key) ? cur.filter(k => k !== key) : cur.length >= 4 ? cur : [...cur, key]))

  return (
    <>
      <Body muted style={styles.small}>Save your usual line-up, then load everyone in one tap when you create a round.</Body>
      {p.savedGroups.map(group => (
        <Card key={group.id}>
          <Text style={styles.groupName}>{group.name}</Text>
          <Body muted>{group.members.map(m => m.display_name).join(' · ')}</Body>
          <Button
            title="Remove"
            variant="ghost"
            onPress={() =>
              Alert.alert(`Remove ${group.name}?`, '', [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Remove', style: 'destructive', onPress: () => run(() => p.removeSavedGroup(group)) }
              ])
            }
          />
        </Card>
      ))}
      <Card>
        <Field label="NEW LINE-UP NAME" value={name} onChangeText={setName} placeholder="e.g. Saturday Crew" autoCapitalize="words" />
        <Body muted style={styles.small}>Pick 2 to 4 golfers ({picked.length} picked)</Body>
        <View style={styles.chips}>
          {p.golferChoices.map(choice => (
            <Pill key={choice.key} selected={picked.includes(choice.key)} onPress={() => toggle(choice.key)} accessibilityLabel={`${choice.display_name}, ${choice.label}`}>
              {choice.display_name} · {choice.label}
            </Pill>
          ))}
        </View>
        <ErrorText>{error}</ErrorText>
        <Button
          title="Save Line-up"
          variant="secondary"
          loading={busy}
          feedback="press"
          onPress={() =>
            run(async () => {
              await p.createSavedGroup(name, picked.map(key => p.golferChoices.find(c => c.key === key)).filter(Boolean))
              setName('')
              setPicked([])
            })
          }
        />
      </Card>
    </>
  )
}

export function GolfGroups() {
  const p = useProfile()
  const [name, setName] = useState('')
  const [picked, setPicked] = useState([])
  const { busy, error, run } = useAction()
  const linked = [
    { profile_id: p.profile.id, display_name: p.profile.display_name },
    ...p.savedGolfers.filter(g => g.linked_profile_id).map(g => ({ profile_id: g.linked_profile_id, display_name: g.display_name }))
  ]

  return (
    <>
      <Body muted style={styles.small}>Each crew shows up as a filter on the Standings screen. Only friends added by golfer code can join.</Body>
      {p.golfGroups.map(group => {
        const mine = group.created_by === p.profile.id
        const addable = linked.filter(c => !group.members.some(m => m.profile_id === c.profile_id))
        return (
          <Card key={group.id}>
            <Text style={styles.groupName}>{group.name}</Text>
            {group.members.map(m => (
              <View key={m.profile_id} style={styles.memberRow}>
                <Text style={styles.memberName}>
                  {m.display_name}
                  {m.profile_id === group.created_by ? ' · Owner' : ''}
                </Text>
                {mine && m.profile_id !== group.created_by && (
                  <Button title="Remove" variant="ghost" style={styles.inlineButton} feedback="press" onPress={() => run(() => p.removeGolfGroupMember(group, m.profile_id))} />
                )}
              </View>
            ))}
            {mine && addable.length > 0 && (
              <View style={styles.chips}>
                {addable.map(c => (
                  <Pill key={c.profile_id} onPress={() => run(() => p.addGolfGroupMember(group, c.profile_id))} accessibilityLabel={`Add ${c.display_name}`}>
                    + {c.display_name}
                  </Pill>
                ))}
              </View>
            )}
            {mine && (
              <Button
                title="Remove Group"
                variant="ghost"
                onPress={() =>
                  Alert.alert(`Remove ${group.name}?`, 'This can’t be undone.', [
                    { text: 'Cancel', style: 'cancel' },
                    { text: 'Remove', style: 'destructive', onPress: () => run(() => p.removeGolfGroup(group)) }
                  ])
                }
              />
            )}
          </Card>
        )
      })}
      <Card>
        <Field label="NEW CREW NAME" value={name} onChangeText={setName} placeholder="e.g. Saturday Morning Group" autoCapitalize="words" />
        <View style={styles.chips}>
          {linked
            .filter(c => c.profile_id !== p.profile.id)
            .map(c => (
              <Pill
                key={c.profile_id}
                selected={picked.includes(c.profile_id)}
                onPress={() => setPicked(cur => (cur.includes(c.profile_id) ? cur.filter(x => x !== c.profile_id) : [...cur, c.profile_id]))}
              >
                {c.display_name}
              </Pill>
            ))}
        </View>
        <ErrorText>{error}</ErrorText>
        <Button
          title="Create Crew"
          variant="secondary"
          loading={busy}
          feedback="press"
          onPress={() =>
            run(async () => {
              await p.createGolfGroup(name, picked)
              setName('')
              setPicked([])
            })
          }
        />
      </Card>
    </>
  )
}

const styles = StyleSheet.create({
  small: { fontSize: 14 },
  center: { textAlign: 'center' },
  codeCard: { alignItems: 'center', paddingVertical: space.lg },
  code: { color: colors.gold, fontFamily: fonts.heading, fontSize: 40, letterSpacing: 6 },
  rowButtons: { flexDirection: 'row', gap: space.sm, alignSelf: 'stretch' },
  flex: { flex: 1 },
  groupName: { color: colors.cream, fontFamily: fonts.heading, fontSize: 20 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  memberRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44 },
  memberName: { color: colors.cream, fontFamily: fonts.body, fontSize: 16, flex: 1 },
  inlineButton: { minHeight: 44, paddingVertical: 4, paddingHorizontal: 8 },
  golferRow: { borderBottomWidth: 1, borderBottomColor: colors.divider, paddingVertical: 6 },
  lastRow: { borderBottomWidth: 0 },
  golferName: { color: colors.cream, fontFamily: fonts.bodyBold, fontSize: 16 },
  golferKind: { color: colors.creamMuted, fontFamily: fonts.body, fontSize: 13 },
  linkCard: { paddingVertical: 4 },
  linkRow: { flexDirection: 'row', alignItems: 'center', minHeight: 64, gap: space.sm, borderBottomWidth: 1, borderBottomColor: colors.divider, paddingVertical: 10 },
  linkTitle: { color: colors.cream, fontFamily: fonts.heading, fontSize: 19 },
  linkDetail: { color: colors.creamMuted, fontFamily: fonts.body, fontSize: 13 },
  chevron: { color: colors.gold, fontFamily: fonts.heading, fontSize: 28 }
})
