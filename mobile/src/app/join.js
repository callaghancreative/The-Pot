import { useState } from 'react'
import { router } from 'expo-router'
import { Body, Button, ErrorText, Eyebrow, Field, Heading, Screen } from '../components/ui'
import { fetchRoundByCode } from '../data/rounds'
import { haptic } from '../lib/haptics'
import { reportError } from '../lib/monitor'

export default function JoinRound() {
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  async function join() {
    const clean = code.trim().toUpperCase()
    if (clean.length !== 4) {
      haptic.error()
      setError('Enter the 4-character round code.')
      return
    }
    setError('')
    setLoading(true)
    try {
      const round = await fetchRoundByCode(clean)
      if (!round) {
        haptic.error()
        setError('Round not found.')
        return
      }
      haptic.win()
      router.replace(`/round/${clean}`)
    } catch (err) {
      reportError(err)
      haptic.error()
      setError(err.message || 'Could not join the round.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <Screen>
      <Eyebrow>JOIN ROUND</Eyebrow>
      <Heading>Follow along live</Heading>
      <Body muted>Enter the 4-character code from the scorer’s phone.</Body>
      <Field
        label="ROUND CODE"
        value={code}
        onChangeText={value => setCode(value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4))}
        autoCapitalize="characters"
        autoCorrect={false}
        autoFocus
        maxLength={4}
        returnKeyType="go"
        onSubmitEditing={join}
        style={{ fontSize: 32, letterSpacing: 12, textAlign: 'center' }}
      />
      <ErrorText>{error}</ErrorText>
      <Button title="Join Round" onPress={join} loading={loading} feedback="press" />
    </Screen>
  )
}
