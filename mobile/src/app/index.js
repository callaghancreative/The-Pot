import { useCallback, useState } from 'react'
import { router, useFocusEffect } from 'expo-router'
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native'
import { Body, Button, Eyebrow, Heading, Screen } from '../components/ui'
import { isConfigured } from '../lib/supabase'
import { getHostedRound } from '../data/host'
import { useProfile } from '../data/profile'
import { wrappedLink } from '../lib/shareLink'
import { showsWrapped } from '../lib/wrapped'
import { colors, fonts, radius, space } from '../lib/theme'

export default function Opening() {
  const { opening, asksToLogIn } = useProfile()
  if (opening === 'checking') return <Screen logo="large" back={false} />
  return asksToLogIn ? <Welcome /> : <Home />
}

// The opening screen for anyone who isn't logged in.
function Welcome() {
  const { profile, skipLogin } = useProfile()
  const name = profile?.display_name
  return (
    <Screen logo="large" back={false}>
      <Tagline />
      <Body muted>
        {name
          ? `You’re playing as ${name}. Log in with your email to keep your rounds and standings safe, and use them on any phone.`
          : 'Log in and your rounds, golfers and standings follow you to any phone. New here? Your email sets you up. No password.'}
      </Body>
      <View style={styles.actions}>
        <Button title="Log In With Email" onPress={() => router.push('/login')} />
        <Button title="Continue Without Login" variant="ghost" onPress={skipLogin} />
      </View>
    </Screen>
  )
}

function Tagline() {
  return (
    <>
      <Eyebrow>GOLF SIDE GAMES</Eyebrow>
      <Heading size="xl" accessibilityLabel="Good golf. Bad decisions.">
        Good golf.{'\n'}
        <Text style={{ color: colors.gold }}>Bad decisions.</Text>
      </Heading>
    </>
  )
}

function Home() {
  const [hosted, setHosted] = useState(null)
  const { ready, profile, loggedIn, pendingName } = useProfile()
  // Once someone has a profile, nudge them to attach an email to it.
  const unfinished = pendingName || (loggedIn && profile === null)
  const askToLogIn = ready && (unfinished || (profile && !loggedIn))
  useFocusEffect(
    useCallback(() => {
      getHostedRound().then(setHosted)
    }, [])
  )

  return (
    <Screen logo="large" back={false}>
      <Tagline />
      <Body muted>Wolf. Skins. 3-Putt Poker.{'\n'}Keep the games running and the group honest.</Body>

      {!isConfigured && (
        <Body style={{ color: colors.danger }}>
          Not connected: add the Supabase URL and key to mobile/.env (see .env.example).
        </Body>
      )}

      {showsWrapped(profile?.display_name) && (
        <Pressable
          onPress={() => Linking.openURL(wrappedLink)}
          accessibilityRole="link"
          accessibilityLabel="The Pot Wrapped 2026. Your season is in."
          accessibilityHint="Opens in your browser"
          style={({ pressed }) => [styles.wrapped, pressed && styles.pressed]}
        >
          <Text style={styles.wrappedTitle}>The Pot Wrapped 2026</Text>
          <Text style={styles.wrappedNote}>Your season is in. Have a look.</Text>
        </Pressable>
      )}

      {askToLogIn ? (
        <Pressable
          onPress={() => router.push('/login')}
          accessibilityRole="button"
          accessibilityLabel={unfinished ? 'Finish logging in. One quick step left.' : 'Keep your profile safe. Add your email to use it on any phone.'}
          style={({ pressed }) => [styles.login, pressed && styles.pressed]}
        >
          <Text style={styles.loginTitle}>{unfinished ? 'Finish logging in' : 'Keep your profile safe'}</Text>
          <Text style={styles.loginNote}>{unfinished ? 'One quick step left.' : 'Add your email to use it on any phone.'}</Text>
        </Pressable>
      ) : null}

      <View style={styles.actions}>
        {hosted?.roundCode && (
          <Button
            title={`Resume Round ${hosted.roundCode}`}
            onPress={() => router.push(`/host/${hosted.roundCode}`)}
            accessibilityHint="Go back to scoring the round you started on this phone"
          />
        )}
        <Button title="Create Round" variant={hosted?.roundCode ? 'secondary' : 'primary'} onPress={() => router.push('/create')} />
        <Button title="Join Round" variant="secondary" onPress={() => router.push('/join')} />
      </View>

      <View style={styles.events}>
        <Eyebrow>MULTI-GROUP EVENTS</Eyebrow>
        <View style={styles.eventButtons}>
          <Button title="Create Event" variant="secondary" style={styles.flex} onPress={() => router.push('/event/create')} />
          <Button title="Join Event" variant="secondary" style={styles.flex} onPress={() => router.push('/event/join')} />
        </View>
      </View>

      <View style={styles.eventButtons}>
        <Button
          title={profile?.display_name ? 'My Profile' : 'Log In'}
          variant="ghost"
          style={styles.flex}
          onPress={() => router.push('/profile')}
          accessibilityHint={profile?.display_name ? `Signed in as ${profile.display_name}` : undefined}
        />
        <Button title="Standings" variant="ghost" style={styles.flex} onPress={() => router.push('/standings')} />
      </View>
    </Screen>
  )
}

const styles = StyleSheet.create({
  actions: { gap: space.md, marginTop: space.md },
  wrapped: { backgroundColor: colors.danger, borderRadius: radius.lg, paddingVertical: 18, paddingHorizontal: 20, gap: space.xs },
  pressed: { opacity: 0.85 },
  login: { backgroundColor: colors.goldTint, borderRadius: radius.lg, paddingVertical: 16, paddingHorizontal: 20, gap: space.xs },
  loginTitle: { fontFamily: fonts.heading, fontSize: 19, lineHeight: 24, color: colors.gold },
  loginNote: { fontFamily: fonts.body, fontSize: 15, lineHeight: 21, color: colors.cream },
  wrappedTitle: { fontFamily: fonts.heading, fontSize: 22, lineHeight: 26, color: '#1C0D08' },
  wrappedNote: { fontFamily: fonts.body, fontSize: 16, lineHeight: 22, color: '#1C0D08' },
  events: { marginTop: space.lg, gap: space.sm },
  eventButtons: { flexDirection: 'row', gap: space.sm },
  flex: { flex: 1 }
})
