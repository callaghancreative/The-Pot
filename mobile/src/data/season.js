import { supabase } from '../lib/supabase'

export async function fetchSeasonRows(year) {
  const { data, error } = await supabase
    .from('season_results')
    .select(
      'round_id, profile_id, season_year, final_position, is_tie, pot_total, season_points, player_count, completed_at, profiles ( display_name, golfer_code ), rounds ( round_code )'
    )
    .eq('season_year', year)
    .order('completed_at', { ascending: false })
  if (error) throw error
  return data || []
}

export function aggregateSeasonRows(rows) {
  const byProfile = new Map()
  rows.forEach(row => {
    const profile = Array.isArray(row.profiles) ? row.profiles[0] : row.profiles
    const existing = byProfile.get(row.profile_id) || {
      profile_id: row.profile_id,
      display_name: profile?.display_name || 'THE POT golfer',
      rounds: 0,
      wins: 0,
      points: 0,
      netPot: 0
    }
    existing.rounds += 1
    if (Number(row.final_position) === 1) existing.wins += 1
    existing.points += Number(row.season_points || 0)
    existing.netPot += Number(row.pot_total || 0)
    byProfile.set(row.profile_id, existing)
  })
  return [...byProfile.values()]
    .map(item => ({ ...item, points: Math.round(item.points * 100) / 100, netPot: Math.round(item.netPot * 100) / 100 }))
    .sort((a, b) => b.points - a.points || b.netPot - a.netPot || a.display_name.localeCompare(b.display_name))
}

// A round counts toward a golf group's standings only when everyone in it
// belongs to the group (same rule as the web app).
export function getGroupRoundRows(rows, group) {
  const members = new Set(group.members.map(m => m.profile_id))
  const byRound = new Map()
  rows.forEach(row => {
    if (!byRound.has(row.round_id)) byRound.set(row.round_id, [])
    byRound.get(row.round_id).push(row)
  })
  const out = []
  byRound.forEach(roundRows => {
    if (roundRows.every(row => members.has(row.profile_id))) out.push(...roundRows)
  })
  return out
}

export function ordinal(n) {
  const num = Number(n)
  return `${num}${num === 1 ? 'st' : num === 2 ? 'nd' : num === 3 ? 'rd' : 'th'}`
}

export function formatPoints(points) {
  return points.toFixed(points % 1 ? 1 : 0)
}
