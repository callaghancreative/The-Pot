import { Body, Eyebrow, Heading, Screen } from '../components/ui'
import { Loading } from '../components/Motion'
import { useProfile } from '../data/profile'
import { MyGolfers } from '../components/ProfileSections'

export default function MyGolfersScreen() {
  const { ready, profile } = useProfile()
  return (
    <Screen>
      <Eyebrow>MY PROFILE</Eyebrow>
      <Heading>My Golfers</Heading>
      {!ready ? <Loading rows={2} /> : profile?.display_name ? <MyGolfers /> : <Body muted>Create your profile first.</Body>}
    </Screen>
  )
}
