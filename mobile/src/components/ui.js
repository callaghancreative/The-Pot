import { forwardRef } from 'react'
import {
  ActivityIndicator,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { colors, fonts, minTouch, space } from '../lib/theme'
import { haptic } from '../lib/haptics'

export function Screen({ children, logo = 'small', refreshing, onRefresh, footer }) {
  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          onRefresh ? (
            <RefreshControl refreshing={Boolean(refreshing)} onRefresh={onRefresh} tintColor={colors.gold} />
          ) : undefined
        }
      >
        {logo && <Logo size={logo} />}
        {children}
      </ScrollView>
      {footer ? <View style={styles.footer}>{footer}</View> : null}
    </SafeAreaView>
  )
}

export function Logo({ size = 'small' }) {
  const large = size === 'large'
  return (
    <Image
      source={require('../../assets/the-pot-logo.png')}
      style={large ? styles.logoLarge : styles.logoSmall}
      resizeMode="contain"
      accessibilityRole="image"
      accessibilityLabel="THE POT"
    />
  )
}

export function Eyebrow({ children, style }) {
  return (
    <Text style={[styles.eyebrow, style]} maxFontSizeMultiplier={1.6}>
      {children}
    </Text>
  )
}

export function Heading({ children, size = 'lg', style, ...rest }) {
  return (
    <Text accessibilityRole="header" style={[styles.heading, size === 'xl' && styles.headingXl, size === 'md' && styles.headingMd, style]} {...rest}>
      {children}
    </Text>
  )
}

export function Body({ children, muted, style, ...rest }) {
  return (
    <Text style={[styles.body, muted && styles.muted, style]} {...rest}>
      {children}
    </Text>
  )
}

export function Button({ title, onPress, variant = 'primary', disabled, loading, accessibilityHint, style, feedback = 'press' }) {
  const isDisabled = disabled || loading
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: Boolean(isDisabled), busy: Boolean(loading) }}
      disabled={isDisabled}
      onPress={() => {
        haptic[feedback]?.()
        onPress?.()
      }}
      style={({ pressed }) => [
        styles.button,
        variant === 'primary' && styles.buttonPrimary,
        variant === 'secondary' && styles.buttonSecondary,
        variant === 'ghost' && styles.buttonGhost,
        variant === 'danger' && styles.buttonDanger,
        pressed && styles.pressed,
        isDisabled && styles.disabled,
        style
      ]}
    >
      {loading ? (
        <ActivityIndicator color={variant === 'primary' ? colors.forest : colors.gold} />
      ) : (
        <Text
          style={[
            styles.buttonText,
            variant === 'primary' ? styles.buttonTextPrimary : styles.buttonTextSecondary,
            variant === 'danger' && styles.buttonTextDanger
          ]}
        >
          {title}
        </Text>
      )}
    </Pressable>
  )
}

export function Card({ children, style }) {
  return <View style={[styles.card, style]}>{children}</View>
}

export function SectionTitle({ title, detail }) {
  return (
    <View style={styles.sectionTitle} accessibilityRole="header">
      <Text style={styles.sectionTitleText}>{title}</Text>
      {detail ? <Text style={styles.sectionDetail}>{detail}</Text> : null}
    </View>
  )
}

// One label/value line in a scoreboard. accessibilityLabel lets a row be read
// as one sentence by VoiceOver/TalkBack instead of separate fragments.
export function Row({ label, note, value, accessibilityLabel, highlight, last }) {
  return (
    <View
      style={[styles.row, last && styles.rowLast]}
      accessible
      accessibilityLabel={accessibilityLabel || [label, note, value].filter(Boolean).join(', ')}
    >
      <View style={styles.rowLabelWrap}>
        <Text style={styles.rowLabel}>{label}</Text>
        {note ? <Text style={styles.rowNote}>{note}</Text> : null}
      </View>
      <Text style={[styles.rowValue, highlight && styles.rowValueHighlight]}>{value}</Text>
    </View>
  )
}

export const Field = forwardRef(function Field({ label, style, ...props }, ref) {
  return (
    <View style={styles.fieldWrap}>
      {label ? <Text style={styles.fieldLabel}>{label}</Text> : null}
      <TextInput
        ref={ref}
        placeholderTextColor="rgba(246, 240, 228, 0.35)"
        accessibilityLabel={label}
        style={[styles.field, style]}
        {...props}
      />
    </View>
  )
})

export function ErrorText({ children }) {
  if (!children) return null
  return (
    <Text style={styles.error} accessibilityRole="alert" accessibilityLiveRegion="assertive">
      {children}
    </Text>
  )
}

export function Pill({ children, selected, onPress, accessibilityLabel }) {
  const content = <Text style={[styles.pillText, selected && styles.pillTextSelected]}>{children}</Text>
  if (!onPress) return <View style={styles.pill}>{content}</View>
  return (
    <Pressable
      onPress={() => {
        haptic.tap()
        onPress()
      }}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: Boolean(selected) }}
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => [styles.pill, styles.pillPressable, selected && styles.pillSelected, pressed && styles.pressed]}
    >
      {content}
    </Pressable>
  )
}

export const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.forest },
  scroll: { padding: space.lg, paddingBottom: 64, gap: space.md },
  footer: { padding: space.md, paddingBottom: space.lg, borderTopWidth: 1, borderTopColor: colors.divider, backgroundColor: colors.forest },
  logoSmall: { width: 120, height: 66, alignSelf: 'center', marginBottom: space.sm },
  logoLarge: { width: 220, height: 122, alignSelf: 'center', marginVertical: space.lg },
  eyebrow: { color: colors.gold, fontFamily: fonts.bodyBold, fontSize: 12, letterSpacing: 2.6 },
  heading: { color: colors.cream, fontFamily: fonts.heading, fontSize: 34, lineHeight: 38 },
  headingXl: { fontSize: 48, lineHeight: 50 },
  headingMd: { fontSize: 24, lineHeight: 28 },
  body: { color: colors.cream, fontFamily: fonts.body, fontSize: 16, lineHeight: 23 },
  muted: { color: colors.creamMuted },
  button: {
    minHeight: minTouch + 6,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.lg,
    paddingVertical: 14,
    borderWidth: 2
  },
  buttonPrimary: { backgroundColor: colors.gold, borderColor: colors.gold },
  buttonSecondary: { backgroundColor: 'rgba(16, 42, 35, 0.7)', borderColor: colors.gold },
  buttonGhost: { backgroundColor: 'transparent', borderColor: 'transparent' },
  buttonDanger: { backgroundColor: 'transparent', borderColor: colors.danger },
  buttonText: { fontFamily: fonts.bodyBold, fontSize: 17 },
  buttonTextPrimary: { color: colors.forest },
  buttonTextSecondary: { color: colors.gold },
  buttonTextDanger: { color: colors.danger },
  pressed: { opacity: 0.8, transform: [{ scale: 0.98 }] },
  disabled: { opacity: 0.45 },
  card: {
    backgroundColor: colors.forestCard,
    borderColor: colors.goldBorder,
    borderWidth: 1,
    borderRadius: 24,
    paddingHorizontal: 20,
    paddingVertical: 14,
    gap: space.sm
  },
  sectionTitle: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginTop: space.md, flexWrap: 'wrap', gap: space.sm },
  sectionTitleText: { color: colors.gold, fontFamily: fonts.heading, fontSize: 20 },
  sectionDetail: { color: colors.creamMuted, fontFamily: fonts.body, fontSize: 13 },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: colors.divider,
    gap: space.md,
    minHeight: minTouch
  },
  rowLast: { borderBottomWidth: 0 },
  rowLabelWrap: { flex: 1, gap: 2 },
  rowLabel: { color: colors.cream, fontFamily: fonts.bodyBold, fontSize: 16 },
  rowNote: { color: colors.creamMuted, fontFamily: fonts.body, fontSize: 13 },
  rowValue: { color: colors.cream, fontFamily: fonts.heading, fontSize: 20 },
  rowValueHighlight: { color: colors.gold },
  fieldWrap: { gap: 6 },
  fieldLabel: { color: colors.creamMuted, fontFamily: fonts.bodyBold, fontSize: 13, letterSpacing: 1 },
  field: {
    minHeight: minTouch + 6,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.goldBorder,
    backgroundColor: colors.forestDeep,
    color: colors.cream,
    fontFamily: fonts.body,
    fontSize: 18,
    paddingHorizontal: space.md
  },
  error: { color: colors.danger, fontFamily: fonts.bodyBold, fontSize: 15 },
  pill: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.goldBorder,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: colors.forestDeep
  },
  pillPressable: { minHeight: minTouch, justifyContent: 'center' },
  pillSelected: { backgroundColor: colors.gold, borderColor: colors.gold },
  pillText: { color: colors.cream, fontFamily: fonts.bodyBold, fontSize: 15 },
  pillTextSelected: { color: colors.forest }
})
