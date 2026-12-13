import { StyleSheet, View } from 'react-native'
import { Field, Pill } from './ui'
import { Segmented } from './controls'
import { useProfile } from '../data/profile'
import { haptic } from '../lib/haptics'
import { space } from '../lib/theme'

const pad = (list, filler) => [...list, ...Array(4).fill(filler)].slice(0, 4)

// Player count, quick-pick chips (saved groups and golfers) and name fields.
// names/profileIds are always 4 long; only the first playerCount are used.
export function PlayerPicker({ playerCount, setPlayerCount, names, setNames, profileIds, setProfileIds, minPlayers = 2, label = 'PLAYER', showMissing = false }) {
  const { golferChoices, savedGroups } = useProfile()

  function toggleGolfer(choice) {
    const active = names.slice(0, playerCount)
    const at = choice.profile_id
      ? profileIds.slice(0, playerCount).indexOf(choice.profile_id)
      : active.findIndex(n => n.trim().toLowerCase() === choice.display_name.toLowerCase())
    if (at >= 0) {
      const keep = [0, 1, 2, 3].filter(i => i < playerCount && i !== at)
      setNames(pad(keep.map(i => names[i]), ''))
      setProfileIds(pad(keep.map(i => profileIds[i]), null))
      return
    }
    const empty = active.findIndex(n => !n.trim())
    if (empty < 0) {
      haptic.warn()
      return
    }
    setNames(names.map((n, i) => (i === empty ? choice.display_name : n)))
    setProfileIds(profileIds.map((id, i) => (i === empty ? choice.profile_id : id)))
  }

  function loadGroup(group) {
    const members = group.members.slice(0, 4)
    if (members.length < minPlayers) return
    setPlayerCount(members.length)
    setNames(pad(members.map(m => m.display_name), ''))
    setProfileIds(pad(members.map(m => m.profile_id || null), null))
  }

  return (
    <View style={styles.wrap}>
      <Segmented
        label="Number of players"
        value={playerCount}
        onChange={setPlayerCount}
        options={[2, 3, 4].filter(n => n >= minPlayers).map(n => ({ value: n, label: String(n), a11y: `${n} players` }))}
      />
      {savedGroups.length > 0 && (
        <View style={styles.chips}>
          {savedGroups.map(group => (
            <Pill key={group.id} onPress={() => loadGroup(group)} accessibilityLabel={`Load ${group.name}: ${group.members.map(m => m.display_name).join(', ')}`}>
              {group.name}
            </Pill>
          ))}
        </View>
      )}
      {golferChoices.length > 0 && (
        <View style={styles.chips}>
          {golferChoices.map(choice => {
            const selected = choice.profile_id
              ? profileIds.slice(0, playerCount).includes(choice.profile_id)
              : names.slice(0, playerCount).some(n => n.trim().toLowerCase() === choice.display_name.toLowerCase())
            return (
              <Pill key={choice.key} selected={selected} onPress={() => toggleGolfer(choice)} accessibilityLabel={`${choice.display_name}, ${choice.label}`}>
                {choice.display_name}
                {choice.label === 'You' ? ' · You' : ''}
              </Pill>
            )
          })}
        </View>
      )}
      {names.slice(0, playerCount).map((name, index) => (
        <Field
          key={index}
          label={`${label} ${index + 1}`}
          value={name}
          invalid={showMissing && !name.trim()}
          placeholder={`Player ${index + 1}`}
          onChangeText={value => {
            setNames(names.map((n, i) => (i === index ? value : n)))
            setProfileIds(profileIds.map((id, i) => (i === index ? null : id)))
          }}
          autoCapitalize="words"
          returnKeyType="next"
        />
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { gap: space.md },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }
})
