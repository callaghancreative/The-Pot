// The 2026 season recap is a page on the website (/wrapped/). The home
// screen links to it for the three golfers it is about, until the end of January.
// Matched by name, because the same golfer has a different profile on each phone.
const GOLFERS = ['ben', 'ben callaghan', 'rhys', 'joe']
const LAST_DAY = new Date(2027, 0, 31, 23, 59, 59)

export function showsWrapped(displayName, now = new Date()) {
  return now <= LAST_DAY && GOLFERS.includes((displayName || '').trim().toLowerCase())
}
