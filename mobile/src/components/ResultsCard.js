import { forwardRef } from 'react'
import { Image, StyleSheet, Text, View } from 'react-native'
import { colors, fonts, radius, space } from '../lib/theme'
import { formatDollars, formatMoney } from '../lib/format'

const dateFormat = new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })

// A self-contained card designed to be snapshotted and shared as an image.
export const ResultsCard = forwardRef(function ResultsCard({ round, view }, ref) {
  const standings = [...round.players]
    .map(p => ({ player: p, total: view.combinedPositions[p.id]?.total || 0 }))
    .sort((a, b) => b.total - a.total)
  const poker = view.pokerSettlement?.outcome?.status === 'winner' ? view.pokerSettlement.outcome.winner : null
  const games = round.games.map(g => ({ wolf: 'Wolf', skins: 'Skins', poker: '3-Putt Poker', matchplay: 'Matchplay' })[g.game_type]).filter(Boolean)

  return (
    <View ref={ref} collapsable={false} style={styles.card}>
      <Image source={require('../../assets/the-pot-logo.png')} style={styles.logo} resizeMode="contain" />
      <Text style={styles.eyebrow}>
        {round.completed_at ? `${dateFormat.format(new Date(round.completed_at)).toUpperCase()} · ` : ''}{games.join(' · ').toUpperCase()}
      </Text>
      {standings.map((s, i) => (
        <View key={s.player.id} style={[styles.line, i === 0 && styles.winnerLine]}>
          <Text style={[styles.pos, i === 0 && styles.winnerText]}>{i + 1}</Text>
          <Text style={[styles.name, i === 0 && styles.winnerText]}>{s.player.name}</Text>
          <Text style={[styles.total, i === 0 && styles.winnerText]}>{formatMoney(s.total)}</Text>
        </View>
      ))}
      {view.hasMatchplay && view.matchplay?.winnerTeam && (
        <Text style={styles.note}>🥪 {view.matchplay.teamLabel} {view.matchplay.statusText.toLowerCase()}</Text>
      )}
      {poker && <Text style={styles.note}>🃏 {poker.player.name} took the poker pot with {poker.hand.name}</Text>}
      {view.settlementPayments.length > 0 && (
        <View style={styles.settle}>
          <Text style={styles.eyebrow}>SETTLE UP</Text>
          {view.settlementPayments.map((pay, i) => (
            <Text key={i} style={styles.settleLine}>
              {pay.from.name} → {pay.to.name} {formatDollars(pay.amount)}
            </Text>
          ))}
        </View>
      )}
      <Text style={styles.footer}>Good golf. Bad decisions.</Text>
    </View>
  )
})

const styles = StyleSheet.create({
  card: { backgroundColor: colors.forest, borderRadius: radius.lg, borderWidth: 2, borderColor: colors.gold, padding: space.lg, gap: space.sm },
  logo: { width: 140, height: 78, alignSelf: 'center' },
  eyebrow: { color: colors.gold, fontFamily: fonts.bodyBold, fontSize: 11, letterSpacing: 2, textAlign: 'center' },
  line: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8, paddingHorizontal: 12, borderRadius: radius.md },
  winnerLine: { backgroundColor: colors.gold },
  pos: { width: 28, color: colors.gold, fontFamily: fonts.heading, fontSize: 20 },
  name: { flex: 1, color: colors.cream, fontFamily: fonts.heading, fontSize: 20 },
  total: { color: colors.cream, fontFamily: fonts.heading, fontSize: 20 },
  winnerText: { color: colors.forest },
  note: { color: colors.cream, fontFamily: fonts.body, fontSize: 14, textAlign: 'center' },
  settle: { gap: 4, marginTop: space.sm },
  settleLine: { color: colors.cream, fontFamily: fonts.body, fontSize: 15, textAlign: 'center' },
  footer: { color: colors.creamMuted, fontFamily: fonts.heading, fontSize: 14, textAlign: 'center', marginTop: space.sm }
})

export function resultsText(round, view) {
  const lines = [`THE POT · Round ${round.round_code}`]
  ;[...round.players]
    .map(p => ({ name: p.name, total: view.combinedPositions[p.id]?.total || 0 }))
    .sort((a, b) => b.total - a.total)
    .forEach((s, i) => lines.push(`${i + 1}. ${s.name} ${formatMoney(s.total)}`))
  if (view.settlementPayments.length) {
    lines.push('', 'Settle up:')
    view.settlementPayments.forEach(p => lines.push(`${p.from.name} → ${p.to.name} ${formatDollars(p.amount)}`))
  }
  return lines.join('\n')
}
