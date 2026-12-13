import { Body, Eyebrow, Heading, Screen } from '../components/ui'
import { useProfile } from '../data/profile'
import { SavedGroups } from '../components/ProfileSections'

export default function SavedGroupsScreen() {
  const { ready, profile } = useProfile()
  return (
    <Screen>
      <Eyebrow>MY PROFILE</Eyebrow>
      <Heading>Line-ups</Heading>
      {!ready ? <Body muted>Loading…</Body> : profile?.display_name ? <SavedGroups /> : <Body muted>Create your profile first.</Body>}
    </Screen>
  )
}
