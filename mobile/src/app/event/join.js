import { useState } from 'react'
import { router } from 'expo-router'
import { Body, Button, ErrorText, Eyebrow, Field, Heading, Screen } from '../../components/ui'
import { fetchEventByCode } from '../../data/events'
import { haptic } from '../../lib/haptics'

export default function JoinEvent() {
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function find() {
    const clean = code.trim().toUpperCase()
    if (clean.length !== 5) {
      haptic.error()
      setError('Enter the 5-character event code.')
      return
    }
    setError('')
    setBusy(true)
    try {
      const event = await fetchEventByCode(clean)
      if (!event) throw new Error('Event not found. Check the code and try again.')
      haptic.win()
      router.replace(`/event/${clean}`)
    } catch (err) {
      haptic.error()
      setError(err.message || 'Could not find the event.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Screen>
      <Eyebrow>JOIN EVENT</Eyebrow>
      <Heading>Enter your group.</Heading>
      <Body muted>Enter the event code, then add the golfers you are scoring.</Body>
      <Field
        label="EVENT CODE"
        value={code}
        onChangeText={v => setCode(v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5))}
        placeholder="ABCDE"
        autoCapitalize="characters"
        autoCorrect={false}
        autoFocus
        onSubmitEditing={find}
        style={{ fontSize: 30, letterSpacing: 10, textAlign: 'center' }}
      />
      <ErrorText>{error}</ErrorText>
      <Button title="Find Event" onPress={find} loading={busy} feedback="none" />
      <Button title="Back" variant="ghost" onPress={() => router.back()} />
    </Screen>
  )
}
