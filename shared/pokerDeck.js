// 3-Putt Poker card dealing. Pure functions with no React or Supabase, so the
// native app can share them.
//
// Cards are dealt from a seeded shuffle, so every device rebuilds the same
// deck from the round id and code, and the next card is found by counting
// the cards already dealt in the round.
//
// Running out of cards: the 52 dealt cards stay in the players' hands, so
// when the deck is used up a fresh 52-card deck is shuffled (with its own
// seed) and dealing carries on from it. In effect the round is played with
// as many decks as it needs, the way a casino shoe works. A player can then
// hold the same card twice, which the hand evaluator treats like any other
// pair. Hands stay standard: five of one rank scores as Four of a Kind.

export const POKER_DECK_SIZE = 52

function hashString(value) {
  let hash = 2166136261

  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }

  return hash >>> 0
}

function makeSeededRandom(seedValue) {
  let seed = hashString(seedValue) || 1

  return function seededRandom() {
    seed += 0x6D2B79F5

    let value = seed

    value = Math.imul(
      value ^ (value >>> 15),
      value | 1
    )

    value ^= value + Math.imul(
      value ^ (value >>> 7),
      value | 61
    )

    return (
      (value ^ (value >>> 14)) >>> 0
    ) / 4294967296
  }
}

export function createPokerDeck(seedValue) {
  const suits = ['S', 'H', 'D', 'C']
  const ranks = [
    '2', '3', '4', '5', '6', '7',
    '8', '9', 'T', 'J', 'Q', 'K', 'A'
  ]

  const deck = []

  suits.forEach(suit => {
    ranks.forEach(rank => {
      deck.push(`${rank}${suit}`)
    })
  })

  const random = makeSeededRandom(seedValue)

  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[deck[i], deck[j]] = [deck[j], deck[i]]
  }

  return deck
}

// Deck 0 keeps the original seed so rounds already in progress deal exactly
// the same cards as before. Later decks get their own seed.
function getDeckForIndex(seedValue, deckIndex, cache) {
  if (!cache.has(deckIndex)) {
    cache.set(
      deckIndex,
      createPokerDeck(
        deckIndex === 0 ? seedValue : `${seedValue}#deck-${deckIndex + 1}`
      )
    )
  }

  return cache.get(deckIndex)
}

// Deals each count in `counts` in order, starting after `startPosition`
// cards have already been dealt in the round. Never throws for running out:
// a new deck is shuffled in whenever one is used up.
// Returns { hands: string[][], nextPosition }.
export function dealPokerCards(seedValue, startPosition, counts) {
  const cache = new Map()
  let position = Math.max(0, Math.floor(Number(startPosition) || 0))

  const hands = counts.map(rawCount => {
    const count = Math.max(0, Math.floor(Number(rawCount) || 0))
    const hand = []

    for (let i = 0; i < count; i++) {
      const deckIndex = Math.floor(position / POKER_DECK_SIZE)
      const deck = getDeckForIndex(seedValue, deckIndex, cache)
      hand.push(deck[position % POKER_DECK_SIZE])
      position += 1
    }

    return hand
  })

  return { hands, nextPosition: position }
}
