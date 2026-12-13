import { Body, Eyebrow, Heading, Screen } from '../components/ui'
import { useProfile } from '../data/profile'
import { MyGolfers } from '../components/ProfileSections'

export default function MyGolfersScreen() {
  const { ready, profile } = useProfile()
  return (
    <Screen>
      <Eyebrow>MY PROFILE</Eyebrow>
      <Heading>My Golfers</Heading>
      {!ready ? <Body muted>Loading…</Body> : profile?.display_name ? <MyGolfers /> : <Body muted>Create your profile first.</Body>}
    </Screen>
  )
}
