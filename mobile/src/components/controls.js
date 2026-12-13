import { Pressable, StyleSheet, Switch, Text, View } from 'react-native'
import { haptic } from '../lib/haptics'
import { colors, fonts, minTouch, radius, space } from '../lib/theme'

// A row of mutually exclusive choices (radio group).
export function Segmented({ options, value, onChange, label, vertical }) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={[styles.segmented, vertical && styles.vertical]}>
      {options.map(option => {
        const selected = option.value === value
        return (
          <Pressable
            key={String(option.value)}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            accessibilityLabel={option.a11y || String(option.label)}
            onPress={() => {
              if (!selected) haptic.tap()
              onChange(option.value)
            }}
            style={({ pressed }) => [styles.segment, vertical && styles.segmentVertical, selected && styles.segmentActive, pressed && styles.pressed]}
          >
            <Text style={[styles.segmentText, selected && styles.segmentTextActive]} numberOfLines={vertical ? undefined : 2}>
              {option.label}
            </Text>
          </Pressable>
        )
      })}
    </View>
  )
}

// −/+ number control. Easier than a keyboard with gloves on or in the sun.
export function Stepper({ label, value, onChange, min = 0, max = 100, step = 1, format = v => String(v), large, hideLabel }) {
  const set = next => {
    const clamped = Math.min(max, Math.max(min, next))
    if (clamped !== value) {
      haptic.tap()
      onChange(clamped)
    } else {
      haptic.warn()
    }
  }
  return (
    <View
      style={styles.stepperRow}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityValue={{ text: format(value) }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={e => set(value + (e.nativeEvent.actionName === 'increment' ? step : -step))}
    >
      {label && !hideLabel ? <Text style={styles.stepperLabel}>{label}</Text> : null}
      <View style={styles.stepper}>
        <StepButton symbol="−" onPress={() => set(value - step)} disabled={value <= min} large={large} />
        <Text style={[styles.stepperValue, large && styles.stepperValueLarge]}>{format(value)}</Text>
        <StepButton symbol="+" onPress={() => set(value + step)} disabled={value >= max} large={large} />
      </View>
    </View>
  )
}

function StepButton({ symbol, onPress, disabled, large }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      importantForAccessibility="no"
      accessibilityElementsHidden
      hitSlop={6}
      style={({ pressed }) => [styles.stepButton, large && styles.stepButtonLarge, pressed && styles.pressed, disabled && styles.disabled]}
    >
      <Text style={[styles.stepSymbol, large && styles.stepSymbolLarge]}>{symbol}</Text>
    </Pressable>
  )
}

export function Toggle({ label, detail, value, onChange }) {
  return (
    <Pressable
      onPress={() => {
        haptic.tap()
        onChange(!value)
      }}
      accessibilityRole="switch"
      accessibilityState={{ checked: Boolean(value) }}
      accessibilityLabel={label}
      accessibilityHint={detail}
      style={styles.toggleRow}
    >
      <View style={{ flex: 1 }}>
        <Text style={styles.toggleLabel}>{label}</Text>
        {detail ? <Text style={styles.toggleDetail}>{detail}</Text> : null}
      </View>
      <Switch
        value={Boolean(value)}
        onValueChange={next => {
          haptic.tap()
          onChange(next)
        }}
        trackColor={{ true: colors.gold, false: 'rgba(246,240,228,0.2)' }}
        thumbColor={colors.cream}
        importantForAccessibility="no"
        accessibilityElementsHidden
      />
    </Pressable>
  )
}

const styles = StyleSheet.create({
  segmented: { flexDirection: 'row', gap: space.sm, flexWrap: 'wrap' },
  segment: {
    flexGrow: 1,
    flexBasis: 0,
    minWidth: 64,
    minHeight: minTouch,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.goldBorder,
    backgroundColor: colors.forestDeep,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.sm,
    paddingVertical: 8
  },
  vertical: { flexDirection: 'column', flexWrap: 'nowrap' },
  segmentVertical: { flexBasis: 'auto', flexGrow: 0, alignSelf: 'stretch', paddingVertical: 12 },
  segmentActive: { backgroundColor: colors.gold, borderColor: colors.gold },
  segmentText: { color: colors.cream, fontFamily: fonts.bodyBold, fontSize: 15, textAlign: 'center' },
  segmentTextActive: { color: colors.forest },
  pressed: { opacity: 0.75 },
  disabled: { opacity: 0.35 },
  stepperRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md, minHeight: minTouch },
  stepperLabel: { flex: 1, color: colors.cream, fontFamily: fonts.bodyBold, fontSize: 16 },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  stepButton: {
    width: minTouch,
    height: minTouch,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.gold,
    alignItems: 'center',
    justifyContent: 'center'
  },
  stepButtonLarge: { width: 60, height: 60, borderRadius: radius.md },
  stepSymbol: { color: colors.gold, fontFamily: fonts.heading, fontSize: 24, lineHeight: 28 },
  stepSymbolLarge: { fontSize: 32, lineHeight: 36 },
  stepperValue: { color: colors.cream, fontFamily: fonts.heading, fontSize: 22, minWidth: 56, textAlign: 'center' },
  stepperValueLarge: { fontSize: 36, minWidth: 64 },
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: minTouch },
  toggleLabel: { color: colors.cream, fontFamily: fonts.heading, fontSize: 20 },
  toggleDetail: { color: colors.creamMuted, fontFamily: fonts.body, fontSize: 13 }
})
