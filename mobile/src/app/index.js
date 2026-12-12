import { router } from 'expo-router'
import { StyleSheet, Text, View } from 'react-native'
import { Body, Button, Eyebrow, Heading, Screen } from '../components/ui'
import { isConfigured } from '../lib/supabase'
import { colors, space } from '../lib/theme'

export default function Home() {
  return (
    <Screen logo="large">
      <Eyebrow>GOLF SIDE GAMES</Eyebrow>
      <Heading size="xl" accessibilityLabel="Good golf. Bad decisions.">
        Good golf.{'\n'}
        <Text style={{ color: colors.gold }}>Bad decisions.</Text>
      </Heading>
      <Body muted>Wolf. Skins. 3-Putt Poker.{'\n'}Keep the games running and the group honest.</Body>

      {!isConfigured && (
        <Body style={{ color: colors.danger }}>
          Not connected: add the Supabase URL and key to mobile/.env (see .env.example).
        </Body>
      )}

      <View style={styles.actions}>
        <Button title="Create Round" onPress={() => router.push('/create')} />
        <Button title="Join Round" variant="secondary" onPress={() => router.push('/join')} />
      </View>

      <View style={styles.events}>
        <Eyebrow>MULTI-GROUP EVENTS</Eyebrow>
        <View style={styles.eventButtons}>
          <Button title="Create Event" variant="secondary" style={styles.flex} onPress={() => router.push('/coming-soon?feature=Events')} />
          <Button title="Join Event" variant="secondary" style={styles.flex} onPress={() => router.push('/coming-soon?feature=Events')} />
        </View>
      </View>

      <Button title="My Profile" variant="ghost" onPress={() => router.push('/coming-soon?feature=Profiles')} />
    </Screen>
  )
}

const styles = StyleSheet.create({
  actions: { gap: space.md, marginTop: space.md },
  events: { marginTop: space.lg, gap: space.sm },
  eventButtons: { flexDirection: 'row', gap: space.sm },
  flex: { flex: 1 }
})
