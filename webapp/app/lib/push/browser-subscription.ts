/**
 * This browser's one Web Push subscription and the wallet it was turned on for. A browser is shared by whoever signs in
 * on it, so the subscription ends with the wallet's sign-in: the next person must never see its notifications.
 */
const OWNER_KEY = "avana.push-wallet"

export function pushWallet(): string | null {
  try {
    return window.localStorage.getItem(OWNER_KEY)
  } catch {
    return null
  }
}

export function rememberPushWallet(wallet: string) {
  try {
    window.localStorage.setItem(OWNER_KEY, wallet.toLowerCase())
  } catch {
    // Storage blocked: the panel offers to turn notifications on again.
  }
}

/**
 * Ends the browser's subscription. The push service then refuses its address, so nothing sent to the wallet reaches
 * this browser, and the backend drops the row on the next send (404/410).
 */
export async function forgetPush(): Promise<void> {
  try {
    window.localStorage.removeItem(OWNER_KEY)
  } catch {
    // Storage blocked: there is no owner to forget.
  }
  try {
    const registration = await navigator.serviceWorker?.getRegistration("/sw.js")
    await (await registration?.pushManager?.getSubscription())?.unsubscribe()
  } catch {
    // No push in this browser, or it refused: there is nothing more the page can end.
  }
}

/** Another wallet signed in on this browser: the subscription of the one before it ends. */
export function endPushOfOtherWallet(wallet: string) {
  const owner = pushWallet()
  if (owner && owner !== wallet.toLowerCase()) void forgetPush()
}
