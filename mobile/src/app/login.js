import { Screen } from '../components/ui'
import { Loading } from '../components/Motion'
import { LoginFlow } from '../components/LoginFlow'
import { useProfile } from '../data/profile'

export default function LoginScreen() {
  const { ready } = useProfile()
  return <Screen>{ready ? <LoginFlow /> : <Loading rows={2} />}</Screen>
}
