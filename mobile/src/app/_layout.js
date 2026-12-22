import { withCrashReports } from '../lib/monitor'
import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { Platform, View } from 'react-native'
import { useFonts, BricolageGrotesque_700Bold } from '@expo-google-fonts/bricolage-grotesque'
import { Inter_400Regular, Inter_600SemiBold } from '@expo-google-fonts/inter'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { colors } from '../lib/theme'
import { ProfileProvider } from '../data/profile'
import { useReducedMotion } from '../lib/motion'

function RootLayout() {
  const [fontsLoaded] = useFonts({ BricolageGrotesque_700Bold, Inter_400Regular, Inter_600SemiBold })
  // Native iOS push (with edge swipe back); a quick fade when Reduce Motion is on.
  const reduceMotion = useReducedMotion()

  if (!fontsLoaded) return <View style={{ flex: 1, backgroundColor: colors.forest }} />

  return (
    <SafeAreaProvider>
      <ProfileProvider>
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.forest },
          animation: reduceMotion ? 'fade' : Platform.OS === 'ios' ? 'default' : 'slide_from_right',
          animationDuration: reduceMotion ? 200 : undefined
        }}
      >
        {/* The poker showdown rises over the round as its own moment. */}
        <Stack.Screen
          name="showdown/[code]"
          options={{ presentation: 'fullScreenModal', animation: reduceMotion ? 'fade' : 'slide_from_bottom', contentStyle: { backgroundColor: colors.forestDeep } }}
        />
      </Stack>
      </ProfileProvider>
    </SafeAreaProvider>
  )
}

export default withCrashReports(RootLayout)
