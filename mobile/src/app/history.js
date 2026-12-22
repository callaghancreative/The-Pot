import { useCallback, useEffect, useState } from 'react'
import { Pressable } from 'react-native'
import { router } from 'expo-router'
import { Body, Button, Card, ErrorText, Eyebrow, Heading, Row, Screen } from '../components/ui'
import { Stepper } from '../components/controls'
import { useProfile } from '../data/profile'
import { fetchSeasonRows, formatPoints, ordinal } from '../data/season'
import { formatMoney, spokenMoney } from '../lib/format'
import { reportError } from '../lib/monitor'

const dateFormat = new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })

export default function History() {
  const { profile } = useProfile()
  const [year, setYear] = useState(new Date().getFullYear())
  const [rows, setRows] = useState([])
  const [error, setError] = useState('')
  const [refreshing, setRefreshing] = useState(false)

  const load = useCallback(async () => {
    if (!profile?.id) return
    setRefreshing(true)
    try {
      const all = await fetchSeasonRows(year)
      setRows(all.filter(row => row.profile_id === profile.id))
      setError('')
    } catch (err) {
      reportError(err)
      setError(err.message || 'Could not load your rounds.')
    } finally {
      setRefreshing(false)
    }
  }, [profile, year])

  useEffect(() => {
    load()
  }, [load])

  return (
    <Screen refreshing={refreshing} onRefresh={load}>
      <Eyebrow>ROUND HISTORY</Eyebrow>
      <Heading>{year} rounds.</Heading>
      <Body muted>Every completed round. Every win, loss and dollar.</Body>
      <Stepper label="Season" value={year} min={2024} max={new Date().getFullYear()} onChange={setYear} />
      <ErrorText>{error}</ErrorText>
      <Card>
        {rows.length === 0 && <Body muted>Nothing on the card yet. Finish a round and it’ll show up here.</Body>}
        {rows.map((row, i) => {
          const place = `${row.is_tie ? 'T' : ''}${ordinal(row.final_position)}`
          const roundCode = (Array.isArray(row.rounds) ? row.rounds[0] : row.rounds)?.round_code
          return (
            <Pressable
              key={row.round_id}
              disabled={!roundCode}
              onPress={() => router.push(`/round/${roundCode}`)}
              accessibilityRole="button"
              accessibilityHint="Opens this round's results"
              style={({ pressed }) => pressed && { opacity: 0.7 }}
            >
            <Row
              label={`${place} · ${formatMoney(row.pot_total)}`}
              note={`${dateFormat.format(new Date(row.completed_at))} · ${row.player_count} players${roundCode ? ` · ${roundCode}` : ''}`}
              value={`${formatPoints(Number(row.season_points))} pts${roundCode ? '  ›' : ''}`}
              highlight={Number(row.final_position) === 1}
              accessibilityLabel={`${place} place, ${spokenMoney(row.pot_total)}, ${row.season_points} points, ${dateFormat.format(new Date(row.completed_at))}`}
              last={i === rows.length - 1}
            />
            </Pressable>
          )
        })}
      </Card>
      <Button title={`View ${year} Standings`} variant="secondary" onPress={() => router.push('/standings')} />
    </Screen>
  )
}
