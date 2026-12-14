import { Body, Eyebrow, Heading, Screen } from '../components/ui'
import { Loading } from '../components/Motion'
import { useProfile } from '../data/profile'
import { GolfGroups } from '../components/ProfileSections'

export default function GolfGroupsScreen() {
  const { ready, profile } = useProfile()
  return (
    <Screen>
      <Eyebrow>MY PROFILE</Eyebrow>
      <Heading>Crews</Heading>
      {!ready ? <Loading rows={2} /> : profile?.display_name ? <GolfGroups /> : <Body muted>Create your profile first.</Body>}
    </Screen>
  )
}
