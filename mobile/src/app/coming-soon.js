import { router, useLocalSearchParams } from 'expo-router'
import { Body, Button, Heading, Screen } from '../components/ui'

// Placeholder for screens still being ported from the web app.
export default function ComingSoon() {
  const { feature } = useLocalSearchParams()
  return (
    <Screen>
      <Heading>{feature || 'This screen'} is on the way</Heading>
      <Body muted>This part of the app is still being built. Use the web app for it for now.</Body>
      <Button title="Back" variant="secondary" onPress={() => router.back()} />
    </Screen>
  )
}
