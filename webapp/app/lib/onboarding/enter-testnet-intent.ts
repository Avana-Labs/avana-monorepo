/**
 * The "Enter the testnet" click made before sign-in: the welcome page marks it, and the onboarding page enters the
 * testnet by itself once the wallet is signed in. Kept apart from the funding store so the guest welcome page, which
 * every route can show, carries no more than this.
 */

const ENTER_INTENT_KEY = "avana.enter-testnet-intent"
/** A connect abandoned in the modal should not enter the testnet much later. */
const ENTER_INTENT_TTL_MS = 10 * 60 * 1000

/** The welcome page's button for a wallet not signed in yet: connect and sign in first, then enter. */
export function markEnterTestnetIntent(now = Date.now()) {
  try {
    window.sessionStorage.setItem(ENTER_INTENT_KEY, String(now))
  } catch {
    // Storage blocked: the welcome page asks for the click again after sign-in.
  }
}

/** Read once after sign-in: true when the click was made, and recently. */
export function consumeEnterTestnetIntent(now = Date.now()): boolean {
  try {
    const at = Number(window.sessionStorage.getItem(ENTER_INTENT_KEY))
    window.sessionStorage.removeItem(ENTER_INTENT_KEY)
    return Number.isFinite(at) && at > 0 && now - at < ENTER_INTENT_TTL_MS
  } catch {
    return false
  }
}
