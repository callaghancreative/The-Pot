export function formatMoney(value) {
  const amount = Number(value || 0)
  const sign = amount > 0 ? '+' : amount < 0 ? '-' : ''
  return `${sign}$${Math.abs(amount).toFixed(2)}`
}

export function formatDollars(value) {
  return `$${Number(value || 0).toFixed(2)}`
}

export function formatSigned(value) {
  const n = Number(value || 0)
  return `${n > 0 ? '+' : ''}${n}`
}

export const GAME_LABELS = {
  wolf: 'Wolf',
  skins: 'Skins',
  poker: '3-Putt Poker',
  matchplay: 'Team Matchplay'
}

// Spoken form for screen readers: "+3" reads as "plus 3", "-$5.00" as "minus 5 dollars".
export function spokenMoney(value) {
  const amount = Number(value || 0)
  const word = amount > 0 ? 'up' : amount < 0 ? 'down' : 'even'
  return amount === 0 ? 'even' : `${word} ${Math.abs(amount).toFixed(2)} dollars`
}
