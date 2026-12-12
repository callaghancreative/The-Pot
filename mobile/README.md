# THE POT — native app (iOS and Android)

Built with Expo (SDK 58) and Expo Router. Game scoring comes from `../shared/`,
the same code the web app uses, so both score every game identically. Data lives
in the same Supabase project as the web app.

## Try it on your phone (no developer accounts needed)

1. Install **Expo Go** from the App Store or Google Play.
2. On a computer with Node 20+:
   ```bash
   cd mobile
   cp .env.example .env   # then paste in the two Supabase values
   npm install
   npx expo start
   ```
3. Scan the QR code with your phone's camera (iPhone) or the Expo Go app (Android).

To look around without touching real data, run `EXPO_PUBLIC_DEMO=1 npx expo start`
instead: the app then uses a temporary in-memory database.

## What's here so far

- Home, Create Round, hole-by-hole scoring for the host (Wolf, Skins, 3-Putt
  Poker, Team Matchplay), undo last hole, poker showdown, final pot and settle-up
- Join Round and a live view that follows the host in real time
- Haptics, VoiceOver/TalkBack labels, Reduce Motion support, larger tap targets,
  screen kept awake while scoring

Still to come: events, profiles and saved golfers, history and season standings,
shareable results image, offline score queue.

## Tests

`npm test` runs the shared scoring tests.
