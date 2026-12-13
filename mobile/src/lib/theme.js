// Brand tokens, matching the web app's App.css (:root) palette.
export const colors = {
  gold: '#F5A900',
  forest: '#102A23',
  forestCard: 'rgba(16, 42, 35, 0.92)',
  forestDeep: '#0B1F1A',
  cream: '#F6F0E4',
  creamMuted: 'rgba(246, 240, 228, 0.68)',
  charcoal: '#171816',
  sage: '#6C8A74',
  goldBorder: 'rgba(245, 169, 0, 0.22)',
  divider: 'rgba(246, 240, 228, 0.08)',
  // Soft fills for controls: buttons and choices sit on a tint, not an outline.
  goldTint: 'rgba(245, 169, 0, 0.14)',
  creamTint: 'rgba(246, 240, 228, 0.08)',
  dangerTint: 'rgba(229, 115, 92, 0.14)',
  danger: '#E5735C',
  positive: '#8FCB9B'
}

export const fonts = {
  heading: 'BricolageGrotesque_700Bold',
  body: 'Inter_400Regular',
  bodyBold: 'Inter_600SemiBold'
}

// Corner sizes. Every box, button and field uses radius.lg; anything sitting
// inside a box (choices, chips, ± buttons) uses radius.md so the curves nest.
export const radius = { lg: 20, md: 14 }

export const space = { xs: 4, sm: 8, md: 16, lg: 24, xl: 32 }

// Minimum touch target (Apple HIG 44pt, Android 48dp): use 48 for both.
export const minTouch = 48
