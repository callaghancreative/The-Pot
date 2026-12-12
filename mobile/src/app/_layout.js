import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { View } from 'react-native'
import { useFonts, BricolageGrotesque_700Bold } from '@expo-google-fonts/bricolage-grotesque'
import { Inter_400Regular, Inter_600SemiBold } from '@expo-google-fonts/inter'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { colors } from '../lib/theme'
import { ProfileProvider } from '../data/profile'

export default function RootLayout() {
  const [fontsLoaded] = useFonts({ BricolageGrotesque_700Bold, Inter_400Regular, Inter_600SemiBold })

  if (!fontsLoaded) return <View style={{ flex: 1, backgroundColor: colors.forest }} />

  return (
    <SafeAreaProvider>
      <ProfileProvider>
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.forest },
          animation: 'slide_from_right'
        }}
      />
      </ProfileProvider>
    </SafeAreaProvider>
  )
}
