import { useState } from 'react'
import { router } from 'expo-router'
import { Alert, Pressable, Share, StyleSheet, Text, View } from 'react-native'
import * as Clipboard from 'expo-clipboard'
import { Body, Button, Card, ErrorText, Eyebrow, Field, Heading, Screen, SectionTitle, goHome } from '../components/ui'
import { Loading } from '../components/Motion'
import { useProfile } from '../data/profile'
import { useAction } from '../components/ProfileSections'
import { haptic } from '../lib/haptics'
import { colors, fonts, space } from '../lib/theme'

export default function ProfileScreen() {
  const p = useProfile()
  if (!p.ready) return <Screen><Loading rows={2} /></Screen>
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
      <Button title="Create My Profile" loading={busy} onPress={() => run(() => saveProfile(name), { success: 'win' })} feedback="press" />
      <Body muted style={styles.small}>Your profile is kept on this phone.</Body>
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
            if (ok) goHome()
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
        <Button title="History" variant="secondary" style={styles.flex} onPress={() => router.push('/history')} />
        <Button title="Standings" variant="secondary" style={styles.flex} onPress={() => router.push('/standings')} />
      </View>

      <SectionTitle title="Your golf people" />
      <Card style={styles.linkCard}>
        <LinkRow
          title="My Golfers"
          detail={p.savedGolfers.length ? `${p.savedGolfers.length} saved · ready to pick for a round` : 'Add friends by golfer code, or guests'}
          onPress={() => router.push('/golfers')}
        />
        <LinkRow
          title="Line-ups"
          detail={p.savedGroups.length ? `${p.savedGroups.length} saved · load a whole group in one tap` : 'Save your usual group for quick setup'}
          onPress={() => router.push('/lineups')}
        />
        <LinkRow
          title="Crews"
          detail={p.golfGroups.length ? `${p.golfGroups.length} · filters for Standings` : 'Groups you compare on the Standings table'}
          onPress={() => router.push('/crews')}
          last
        />
      </Card>

      <SectionTitle title="Account" />
      <ErrorText>{del.error}</ErrorText>
      <Button title="Delete My Profile" variant="danger" onPress={confirmDelete} loading={del.busy} />
    </Screen>
  )
}

function LinkRow({ title, detail, onPress, last }) {
  return (
    <Pressable
      onPress={() => {
        haptic.tap()
        onPress()
      }}
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${detail}`}
      style={({ pressed }) => [styles.linkRow, last && styles.lastRow, pressed && { opacity: 0.7 }]}
    >
      <View style={{ flex: 1 }}>
        <Text style={styles.linkTitle}>{title}</Text>
        <Text style={styles.linkDetail}>{detail}</Text>
      </View>
      <Text style={styles.chevron}>›</Text>
    </Pressable>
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
  chevron: { color: colors.gold, fontFamily: fonts.body, fontSize: 30 }
})
