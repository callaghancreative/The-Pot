import { useState } from 'react'
import { router } from 'expo-router'
import { Body, Button, ErrorText, Eyebrow, Field, Heading, Screen, SectionTitle } from '../../components/ui'
import { Segmented } from '../../components/controls'
import { createEvent } from '../../data/events'
import { haptic } from '../../lib/haptics'

export default function CreateEvent() {
  const [name, setName] = useState('')
  const [basis, setBasis] = useState('nett')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit() {
    setError('')
    setBusy(true)
    try {
      const event = await createEvent({ name, scoringBasis: basis })
      haptic.win()
      router.replace(`/event/${event.event_code}?created=1`)
    } catch (err) {
      haptic.error()
      setError(err.message || 'Could not create the event.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Screen>
      <Eyebrow>NEW EVENT</Eyebrow>
      <Heading>Start the event.</Heading>
      <Body muted>Create the event and share the code. Each group scorer enters their own group.</Body>
      <Field label="EVENT NAME" value={name} onChangeText={setName} placeholder="e.g. THE POT Invitational" autoCapitalize="words" autoFocus />
      <SectionTitle title="Scoring basis" />
      <Body muted>Every group uses the same basis for the event and side games.</Body>
      <Segmented label="Scoring basis" value={basis} onChange={setBasis} options={[{ value: 'nett', label: 'Nett' }, { value: 'gross', label: 'Gross' }]} />
      <ErrorText>{error}</ErrorText>
      <Button title="Create Event" onPress={submit} loading={busy} feedback="none" />
      <Button title="Back" variant="ghost" onPress={() => router.back()} />
    </Screen>
  )
}
