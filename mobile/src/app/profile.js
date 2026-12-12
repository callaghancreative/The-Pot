import { useState } from 'react'
import { router } from 'expo-router'
import { Alert, Share, StyleSheet, Text, View } from 'react-native'
import * as Clipboard from 'expo-clipboard'
import { Body, Button, Card, ErrorText, Eyebrow, Field, Heading, Pill, Row, Screen, SectionTitle } from '../components/ui'
import { useProfile } from '../data/profile'
import { haptic } from '../lib/haptics'
import { colors, fonts, space } from '../lib/theme'

// Runs an action, showing its error and buzzing on success or failure.
function useAction() {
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
      haptic.error()
      setError(err.message || 'Something went wrong.')
      return false
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, run }
}

export default function ProfileScreen() {
  const p = useProfile()
  if (!p.ready) return <Screen><Body muted>Loading…</Body></Screen>
  return p.profile?.display_name ? <MyProfile /> : <ProfileSetup />
}

function ProfileSetup() {
  const { saveProfile } = useProfile()
  const [name, setName] = useState('')
  const { busy, error, run } = useAction()
  return (
    <Screen>
      <Eyebrow>MY PROFILE</Eyebrow>
      <Heading>Make it official.</Heading>
      <Body muted>Add your name and you’re in. No login required.</Body>
      <Field label="YOUR NAME" value={name} onChangeText={setName} placeholder="Ben" autoCapitalize="words" autoFocus textContentType="givenName" returnKeyType="done" onSubmitEditing={() => run(() => saveProfile(name), { success: 'win' })} />
      <ErrorText>{error}</ErrorText>
      <Button title="Create My Profile" loading={busy} onPress={() => run(() => saveProfile(name), { success: 'win' })} feedback="none" />
      <Body muted style={styles.small}>Your profile is kept on this phone.</Body>
      <Button title="Back" variant="ghost" onPress={() => router.back()} />
    </Screen>
  )
}

function MyProfile() {
  const p = useProfile()
  const code = p.profile.golfer_code
  const del = useAction()

  function confirmDelete() {
    haptic.warn()
    Alert.alert(
      'Delete your profile?',
      'This removes your profile, your saved golfers and your saved groups from THE POT. It can’t be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            const ok = await del.run(() => p.deleteProfile())
            if (ok) router.replace('/')
          }
        }
      ]
    )
  }

  return (
    <Screen>
      <Eyebrow>MY PROFILE</Eyebrow>
      <Heading>{p.profile.display_name}</Heading>
      <Body muted>Your rounds, your regulars and your place on the table.</Body>

      <Card style={styles.codeCard}>
        <Eyebrow>YOUR GOLFER CODE</Eyebrow>
        <Text style={styles.code} selectable accessibilityLabel={`Golfer code ${String(code || '').split('').join(' ')}`}>{code || '—'}</Text>
        <Body muted style={styles.center}>Share your code with the group once. After that, your rounds and results follow you no matter who keeps score.</Body>
        {code ? (
          <View style={styles.rowButtons}>
            <Button title="Copy" variant="secondary" style={styles.flex} onPress={async () => { await Clipboard.setStringAsync(code); haptic.win() }} />
            <Button title="Share" variant="secondary" style={styles.flex} onPress={() => Share.share({ message: `Add me on THE POT. My golfer code is ${code}` })} />
          </View>
        ) : null}
      </Card>

      <View style={styles.rowButtons}>
        <Button title="Round History" variant="secondary" style={styles.flex} onPress={() => router.push('/history')} />
        <Button title="Standings" variant="secondary" style={styles.flex} onPress={() => router.push('/standings')} />
      </View>

      <MyGolfers />
      <SavedGroups />
      <GolfGroups />

      <SectionTitle title="Account" />
      <ErrorText>{del.error}</ErrorText>
      <Button title="Delete My Profile" variant="danger" onPress={confirmDelete} loading={del.busy} feedback="none" />
    </Screen>
  )
}

function MyGolfers() {
  const p = useProfile()
  const [code, setCode] = useState('')
  const [guest, setGuest] = useState('')
  const { busy, error, run } = useAction()
  return (
    <>
      <SectionTitle title="My Golfers" detail={`${p.savedGolfers.length}`} />
      <Body muted style={styles.small}>Link a THE POT golfer with their code, or add a guest, so they’re ready to pick for a round.</Body>
      <Card>
        {p.savedGolfers.length === 0 && <Body muted>No golfers yet.</Body>}
        {p.savedGolfers.map((g, i) => (
          <Row key={g.id} label={g.display_name} value={g.linked_profile_id ? 'Linked' : 'Guest'} last={i === p.savedGolfers.length - 1} />
        ))}
      </Card>
      <Field label="GOLFER CODE" value={code} onChangeText={v => setCode(v.toUpperCase())} autoCapitalize="characters" autoCorrect={false} placeholder="Golfer code" />
      <Button title="Link Golfer" variant="secondary" loading={busy} onPress={() => run(async () => { await p.linkByCode(code); setCode('') })} feedback="none" />
      <Field label="GUEST NAME" value={guest} onChangeText={setGuest} autoCapitalize="words" placeholder="Guest golfer name" />
      <Button title="Add Guest" variant="secondary" loading={busy} onPress={() => run(async () => { await p.addGuest(guest); setGuest('') })} feedback="none" />
      <ErrorText>{error}</ErrorText>
    </>
  )
}

function SavedGroups() {
  const p = useProfile()
  const [name, setName] = useState('')
  const [picked, setPicked] = useState([])
  const { busy, error, run } = useAction()
  const toggle = key => setPicked(cur => (cur.includes(key) ? cur.filter(k => k !== key) : cur.length >= 4 ? cur : [...cur, key]))

  return (
    <>
      <SectionTitle title="Saved Groups" detail="Round line-ups" />
      <Body muted style={styles.small}>Save the usual line-up and load everyone in one tap.</Body>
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
        <Field label="NEW GROUP NAME" value={name} onChangeText={setName} placeholder="e.g. Saturday Crew" autoCapitalize="words" />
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
          title="Save Group"
          variant="secondary"
          loading={busy}
          feedback="none"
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

function GolfGroups() {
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
      <SectionTitle title="Golf Groups" detail="Crews for standings" />
      <Body muted style={styles.small}>Each crew shows up as a filter on the Standings screen. Only linked golfers can join.</Body>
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
                  <Button title="Remove" variant="ghost" style={styles.inlineButton} onPress={() => run(() => p.removeGolfGroupMember(group, m.profile_id))} />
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
          feedback="none"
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
  inlineButton: { minHeight: 40, paddingVertical: 4, paddingHorizontal: 8 }
})
