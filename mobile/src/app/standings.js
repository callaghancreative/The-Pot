import { useCallback, useEffect, useMemo, useState } from 'react'
import { router } from 'expo-router'
import { StyleSheet, Text, View } from 'react-native'
import { Body, Button, Card, ErrorText, Eyebrow, Heading, Screen } from '../components/ui'
import { Segmented, Stepper } from '../components/controls'
import { useProfile } from '../data/profile'
import { aggregateSeasonRows, fetchSeasonRows, formatPoints, getGroupRoundRows } from '../data/season'
import { colors, fonts, radius, space } from '../lib/theme'
import { reportError } from '../lib/monitor'

export default function Standings() {
  const { profile, golfGroups } = useProfile()
  const [year, setYear] = useState(new Date().getFullYear())
  const [groupId, setGroupId] = useState('')
  const [rows, setRows] = useState([])
  const [error, setError] = useState('')
  const [refreshing, setRefreshing] = useState(false)

  const load = useCallback(async () => {
    setRefreshing(true)
    try {
      setRows(await fetchSeasonRows(year))
      setError('')
    } catch (err) {
      reportError(err)
      setError(err.message || 'Could not load the standings.')
    } finally {
      setRefreshing(false)
    }
  }, [year])

  useEffect(() => {
    load()
  }, [load])

  const group = golfGroups.find(g => g.id === groupId) || null
  const standings = useMemo(() => aggregateSeasonRows(group ? getGroupRoundRows(rows, group) : rows), [rows, group])
  const mine = standings.find(s => s.profile_id === profile?.id)

  return (
    <Screen refreshing={refreshing} onRefresh={load}>
      <Eyebrow>THE POT SEASON</Eyebrow>
      <Heading>{group ? group.name : `${year} Standings.`}</Heading>
      <Body muted>Every round counts. Stack points across the season and see who finishes on top.</Body>
      <Stepper label="Season" value={year} min={2024} max={new Date().getFullYear()} onChange={setYear} />
      {golfGroups.length > 0 && (
        <Segmented
          label="Show standings for"
          value={groupId}
          onChange={setGroupId}
          options={[{ value: '', label: 'Everyone' }, ...golfGroups.map(g => ({ value: g.id, label: g.name }))]}
        />
      )}
      <ErrorText>{error}</ErrorText>

      {mine && (
        <View style={styles.summary}>
          <Stat label="Your position" value={`${standings.indexOf(mine) + 1}`} />
          <Stat label="Points" value={formatPoints(mine.points)} />
          <Stat label="Wins" value={String(mine.wins)} />
        </View>
      )}

      <Card>
        <View style={styles.header} importantForAccessibility="no-hide-descendants">
          <Text style={[styles.headerText, styles.nameCol]}>Golfer</Text>
          <Text style={styles.headerText}>Rnds</Text>
          <Text style={styles.headerText}>Pts</Text>
        </View>
        {standings.length === 0 && <Body muted>No completed rounds with linked golfers yet.</Body>}
        {standings.map((row, i) => (
          <View
            key={row.profile_id}
            style={[styles.line, i === standings.length - 1 && styles.last]}
            accessible
            accessibilityLabel={`${i + 1}, ${row.display_name}${row.profile_id === profile?.id ? ', you' : ''}, ${row.points} points, ${row.rounds} rounds, ${row.wins} wins`}
          >
            <Text style={styles.rank}>{i + 1}</Text>
            <View style={styles.nameCol}>
              <Text style={styles.name}>
                {row.display_name}
                {row.profile_id === profile?.id ? ' · You' : ''}
              </Text>
              <Text style={styles.sub}>{row.wins} {row.wins === 1 ? 'win' : 'wins'}</Text>
            </View>
            <Text style={styles.num}>{row.rounds}</Text>
            <Text style={[styles.num, styles.points]}>{formatPoints(row.points)}</Text>
          </View>
        ))}
      </Card>
      <Body muted style={{ fontSize: 13 }}>
        How points work: 4 players 100 / 70 / 50 / 30; 3 players 100 / 65 / 40; 2 players 100 / 50. Tied places split the points evenly.
      </Body>
      {profile && <Button title="View My Round History" variant="secondary" onPress={() => router.push('/history')} />}
    </Screen>
  )
}

function Stat({ label, value }) {
  return (
    <View style={styles.stat} accessible accessibilityLabel={`${label}: ${value}`}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={styles.statValue}>{value}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  summary: { flexDirection: 'row', gap: space.sm },
  stat: { flex: 1, backgroundColor: colors.forestCard, borderColor: colors.goldBorder, borderWidth: 1, borderRadius: radius.lg, padding: space.md, gap: 4 },
  statLabel: { color: colors.creamMuted, fontFamily: fonts.bodyBold, fontSize: 12 },
  statValue: { color: colors.gold, fontFamily: fonts.heading, fontSize: 26 },
  header: { flexDirection: 'row', paddingBottom: 6, borderBottomWidth: 1, borderBottomColor: colors.divider, paddingLeft: 32 },
  headerText: { color: colors.creamMuted, fontFamily: fonts.bodyBold, fontSize: 12, width: 48, textAlign: 'right' },
  nameCol: { flex: 1, textAlign: 'left' },
  line: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.divider, minHeight: 48 },
  last: { borderBottomWidth: 0 },
  rank: { width: 32, color: colors.gold, fontFamily: fonts.heading, fontSize: 18 },
  name: { color: colors.cream, fontFamily: fonts.bodyBold, fontSize: 16 },
  sub: { color: colors.creamMuted, fontFamily: fonts.body, fontSize: 13 },
  num: { width: 48, textAlign: 'right', color: colors.cream, fontFamily: fonts.heading, fontSize: 18 },
  points: { color: colors.gold }
})
