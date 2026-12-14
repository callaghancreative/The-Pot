// Light haptics for the web app, mirroring the iPhone app's vocabulary
// (mobile/src/lib/haptics.js) as far as a browser allows.
//
// Android browsers support navigator.vibrate. iPhone Safari does not, but on
// iOS 18+ toggling a native switch control (<input type="checkbox" switch>)
// plays the system selection tick, so we toggle a hidden one. That only gives
// one light tick, and only inside a tap, so it is used for taps and choices.
// Haptics mark changes of state, never navigation.

let iosLabel = null

function iosTick() {
  if (typeof document === 'undefined') return
  try {
    if (!iosLabel) {
      iosLabel = document.createElement('label')
      iosLabel.setAttribute('aria-hidden', 'true')
      iosLabel.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none'
      const input = document.createElement('input')
      input.type = 'checkbox'
      input.setAttribute('switch', '')
      input.tabIndex = -1
      iosLabel.appendChild(input)
      document.body.appendChild(iosLabel)
    }
    iosLabel.click()
  } catch {
    // Haptics are a nicety; never let them break a tap.
  }
}

const canVibrate = () => typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function'
const isIOS = () =>
  typeof navigator !== 'undefined' &&
  (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1))

function buzz(pattern) {
  if (canVibrate()) {
    try {
      navigator.vibrate(pattern)
    } catch {
      // ignore
    }
  } else if (isIOS()) {
    iosTick()
  }
}

export const haptic = {
  tap: () => buzz(8),
  press: () => buzz(12),
  limit: () => buzz(18),
  confirm: () => buzz(20),
  win: () => buzz([14, 70, 22]),
  error: () => buzz([30, 60, 30])
}
