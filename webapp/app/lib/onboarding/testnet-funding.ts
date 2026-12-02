import { useSyncExternalStore } from "react"
import { refreshBorrowAccountsAfterFunding } from "@/app/lib/borrow-system/chain-refs"

/**
 * Test funds for a wallet entering the testnet ("Enter the testnet", one click). The grant runs in the background
 * while the app opens, so its state lives here, outside the onboarding page that starts it; the site chrome shows it
 * (`TestnetFundingToast`).
 *
 * One call asks the faucet for every network it serves: `POST /api/faucet/grant` with no chain, which the webapp
 * forwards to the faucet's `POST /v1/grant` for the session's wallet. The faucet grants each network once and is safe
 * to repeat: 201 when the call granted a network, 200 when all were granted already, 500 when one failed (the next
 * call retries only that one), 404 from the webapp when this deployment has no faucet.
 *
 * A grant that is running or failed is remembered in this browser (localStorage), so a reload resumes it or offers
 * Retry again.
 */

export type TestnetFunding =
  | { status: "idle" }
  | { status: "funding"; wallet: string }
  | { status: "funded"; wallet: string }
  | { status: "unavailable"; wallet: string }
  | { status: "failed"; wallet: string }

export const TESTNET_FUNDING_STORAGE_KEY = "avana.testnet-funding"
export const TESTNET_GRANT_URL = "/api/faucet/grant"

const IDLE: TestnetFunding = { status: "idle" }

let state: TestnetFunding = IDLE
let inFlight: { wallet: string; done: Promise<TestnetFunding> } | null = null
const listeners = new Set<() => void>()

function persist(next: TestnetFunding) {
  try {
    if (next.status === "funding" || next.status === "failed") {
      window.localStorage.setItem(
        TESTNET_FUNDING_STORAGE_KEY,
        JSON.stringify({ wallet: next.wallet, status: next.status }),
      )
    } else {
      window.localStorage.removeItem(TESTNET_FUNDING_STORAGE_KEY)
    }
  } catch {
    // Storage blocked: the grant still runs; only a reload forgets it.
  }
}

function setState(next: TestnetFunding) {
  state = next
  persist(next)
  for (const listener of [...listeners]) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function testnetFundingState(): TestnetFunding {
  return state
}

/** The background grant's state, for the toast and the onboarding page. */
export function useTestnetFunding(): TestnetFunding {
  return useSyncExternalStore(subscribe, testnetFundingState, () => IDLE)
}

/** Balances and positions read again once the grant landed, so the app shows the new funds without a reload. */
function refreshAfterFunding(wallet: string) {
  refreshBorrowAccountsAfterFunding(wallet)
  void import("@/app/lib/lend-system/use-chain-lend-positions")
    .then((mod) => mod.requestLendPositionsRefresh())
    .catch(() => undefined)
  void import("@/app/lib/swap-system/use-convex-wallet-balances")
    .then((mod) => mod.refreshWalletBalances())
    .catch(() => undefined)
}

async function grantOutcome(response: Response, wallet: string): Promise<TestnetFunding> {
  if (response.status === 404) return { status: "unavailable", wallet }
  if (!response.ok) return { status: "failed", wallet }
  const body = (await response.json().catch(() => null)) as { failed?: unknown } | null
  const failed = Array.isArray(body?.failed) ? body.failed.length : 0
  return failed > 0 ? { status: "failed", wallet } : { status: "funded", wallet }
}

/**
 * Asks the faucet for the wallet's test funds on every network it serves. A second call for the same wallet while
 * one runs returns that one; a call after a failure asks again (the faucet retries only what failed).
 */
export function fundTestnetWallet(wallet: string, request: typeof fetch = fetch): Promise<TestnetFunding> {
  const key = wallet.toLowerCase()
  if (inFlight && inFlight.wallet === key) return inFlight.done
  setState({ status: "funding", wallet: key })
  const entry: { wallet: string; done: Promise<TestnetFunding> } = { wallet: key, done: Promise.resolve(IDLE) }
  entry.done = (async () => {
    let next: TestnetFunding
    try {
      const response = await request(TESTNET_GRANT_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      })
      next = await grantOutcome(response, key)
    } catch {
      next = { status: "failed", wallet: key }
    }
    if (inFlight === entry) inFlight = null
    // A grant for another wallet may have started meanwhile; it owns the state now.
    if (state.status === "funding" && state.wallet === key) setState(next)
    if (next.status === "funded") refreshAfterFunding(key)
    return next
  })()
  inFlight = entry
  return entry.done
}

/** Retry after a failure (Retry on the toast). */
export function retryTestnetFunding(request: typeof fetch = fetch): Promise<TestnetFunding> | null {
  return state.status === "failed" ? fundTestnetWallet(state.wallet, request) : null
}

export function dismissTestnetFunding() {
  if (state.status === "funding") return
  setState(IDLE)
}

/**
 * On page load for a signed-in wallet: a grant this browser left running asks again (the faucet answers 200 when it
 * already landed), and one that failed shows Retry again.
 */
export function resumeTestnetFunding(wallet: string, request: typeof fetch = fetch) {
  if (state.status !== "idle") return
  let saved: { wallet?: unknown; status?: unknown } | null
  try {
    saved = JSON.parse(window.localStorage.getItem(TESTNET_FUNDING_STORAGE_KEY) ?? "null")
  } catch {
    saved = null
  }
  const key = wallet.toLowerCase()
  if (!saved || saved.wallet !== key) return
  if (saved.status === "funding") void fundTestnetWallet(key, request)
  else if (saved.status === "failed") setState({ status: "failed", wallet: key })
}

/** Test reset. */
export function resetTestnetFundingForTests() {
  state = IDLE
  inFlight = null
  listeners.clear()
}

// ─── The "Enter the testnet" click made before sign-in ───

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
