import { useSyncExternalStore } from "react"
import { refreshBorrowAccountsAfterFunding } from "@/app/lib/borrow-system/chain-refs"

/**
 * Test funds for a wallet entering the testnet ("Enter the testnet", one click). The grant runs in the background
 * while the app opens, so its state lives here, outside the onboarding page that starts it; the site chrome shows it
 * (`TestnetFundingToast`).
 *
 * One call per network the testnet runs on (`TESTNET_GRANT_CHAINS`): `POST /api/faucet/grant { chain }`, which the
 * webapp forwards to the faucet's `POST /v1/grant` for the session's wallet. The faucet grants each network once and is
 * safe to repeat: 201 when the call granted it, 200 when it was granted already, 500 when it failed (the next call
 * retries it), 404 from the webapp when this deployment has no faucet.
 *
 * A grant that is running or failed is remembered in this browser (localStorage), so a reload resumes it or offers
 * Retry again.
 */

export type TestnetFunding =
  | { status: "idle" }
  | { status: "funding"; wallet: string }
  | { status: "funded"; wallet: string }
  | { status: "unavailable"; wallet: string }
  /** `lines`: the grant's lines that did not arrive (a token or LP line the faucet failed); Retry re-runs them. */
  | { status: "failed"; wallet: string; lines?: readonly string[] }

export const TESTNET_FUNDING_STORAGE_KEY = "avana.testnet-funding"
export const TESTNET_GRANT_URL = "/api/faucet/grant"
/**
 * The faucet networks onboarding asks for: the testnet is Sandbox and Ethereum Sepolia (Josue, 2 Dec 2026). The faucet
 * may still serve Base Sepolia, whose grant the app no longer requests.
 */
export const TESTNET_GRANT_CHAINS: readonly string[] = ["ethereum"]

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

/**
 * The grant's outcome for the networks this app runs on (`chains`, the faucet's names). The faucet answers for every
 * network it serves, 500 when one of them failed; a network the app no longer runs on (Base Sepolia, dropped on
 * 2 Dec 2026) failing must not call a funded wallet's grant failed (empty-states capture: "Test funds could not be
 * sent." on a funded wallet).
 */
async function grantOutcome(response: Response, wallet: string, chains: readonly string[]): Promise<TestnetFunding> {
  if (response.status === 404) return { status: "unavailable", wallet }
  const body = (await response.json().catch(() => null)) as { failed?: unknown; steps?: unknown } | null
  // A recorded grant whose LP or token line failed (a busy RPC, 8 Dec 2026) did not fund the wallet: Retry and "Get
  // test funds" ask again, and the faucet re-runs those lines.
  const lines = failedGrantLines(body?.steps)
  if (response.ok && lines.length > 0) return { status: "failed", wallet, lines }
  if (Array.isArray(body?.failed)) {
    const failedHere = body.failed.filter((chain) => typeof chain === "string" && chains.includes(chain))
    return failedHere.length > 0 ? { status: "failed", wallet } : { status: "funded", wallet }
  }
  return response.ok ? { status: "funded", wallet } : { status: "failed", wallet }
}

/** The token and LP lines of a grant record's steps that failed. */
export function failedGrantLines(steps: unknown): string[] {
  if (!Array.isArray(steps)) return []
  return steps.flatMap((s) => {
    const step = (s as { step?: unknown; failed?: unknown } | null)?.step
    if (typeof step !== "string" || (s as { failed?: unknown }).failed !== true) return []
    return step.endsWith(" LP") || step.startsWith("token ") ? [step] : []
  })
}

/**
 * The faucet's own record of the wallet's grant (`GET /api/faucet/grant?chain=`): funded when every network the app
 * runs on is recorded, null otherwise or when it can't be asked. A grant takes about two minutes on the local stack, so
 * a page load or a dropped connection can lose its answer while the faucet still finishes it (the window's capture,
 * 2 Dec 2026: "Test funds could not be sent." on a funded wallet).
 */
async function recordedFunding(
  wallet: string,
  request: typeof fetch,
  chains: readonly string[],
): Promise<TestnetFunding | null> {
  try {
    const answers = await Promise.all(
      chains.map(async (chain) => {
        const response = await request(`${TESTNET_GRANT_URL}?chain=${encodeURIComponent(chain)}`, { cache: "no-store" })
        const body = response.status === 200 ? ((await response.json().catch(() => null)) as { steps?: unknown } | null) : null
        return { status: response.status, lines: failedGrantLines(body?.steps) }
      }),
    )
    if (answers.length === 0 || !answers.every((a) => a.status === 200)) return null
    const lines = answers.flatMap((a) => a.lines)
    return lines.length > 0 ? { status: "failed", wallet, lines } : { status: "funded", wallet }
  } catch {
    return null
  }
}

/**
 * Asks the faucet for the wallet's test funds on every network it serves. A second call for the same wallet while
 * one runs returns that one; a call after a failure asks again (the faucet retries only what failed).
 */
export function fundTestnetWallet(
  wallet: string,
  request: typeof fetch = fetch,
  chains: readonly string[] = TESTNET_GRANT_CHAINS,
): Promise<TestnetFunding> {
  const key = wallet.toLowerCase()
  if (inFlight && inFlight.wallet === key) return inFlight.done
  setState({ status: "funding", wallet: key })
  clearLines()
  const entry: { wallet: string; done: Promise<TestnetFunding> } = { wallet: key, done: Promise.resolve(IDLE) }
  entry.done = (async () => {
    let next: TestnetFunding
    try {
      const outcomes = await Promise.all(
        chains.map(async (chain) => {
          const response = await request(TESTNET_GRANT_URL, {
            method: "POST",
            headers: { "content-type": "application/json", accept: "application/x-ndjson, application/json" },
            body: JSON.stringify({ chain }),
          })
          return grantOutcome(await followGrantStream(response), key, chains)
        }),
      )
      // Funded only when every network the app runs on is; no faucet at all reads unavailable.
      next =
        outcomes.find((outcome) => outcome.status === "failed") ??
        outcomes.find((outcome) => outcome.status === "unavailable") ??
        { status: "funded", wallet: key }
    } catch {
      // No answer (a reload or a dropped connection): the faucet may have finished the grant anyway.
      next = (await recordedFunding(key, request, chains)) ?? { status: "failed", wallet: key }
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

/** A grant line as the onboarding card shows it: what is being sent, its transaction, and when it started and ended. */
export type GrantLine = {
  line: string
  phase: "sending" | "sent" | "confirmed" | "failed"
  txHash?: string
  startedAt: number
  endedAt?: number
}

let lines: readonly GrantLine[] = []
const lineListeners = new Set<() => void>()

function publishLine(event: { line: string; phase: GrantLine["phase"]; txHash?: string }) {
  const now = Date.now()
  const existing = lines.find((entry) => entry.line === event.line)
  const ended = event.phase === "confirmed" || event.phase === "failed" ? now : undefined
  const next: GrantLine = existing
    ? { ...existing, phase: event.phase, txHash: event.txHash ?? existing.txHash, endedAt: ended ?? existing.endedAt }
    : { line: event.line, phase: event.phase, txHash: event.txHash, startedAt: now, endedAt: ended }
  lines = existing ? lines.map((entry) => (entry === existing ? next : entry)) : [...lines, next]
  for (const listener of [...lineListeners]) listener()
}

function clearLines() {
  lines = []
  for (const listener of [...lineListeners]) listener()
}

export function grantLines(): readonly GrantLine[] {
  return lines
}

/** The grant's lines as the faucet sends them (B1b): each with its transaction, live. Empty before a grant. */
export function useGrantLines(): readonly GrantLine[] {
  return useSyncExternalStore(
    (listener) => {
      lineListeners.add(listener)
      return () => {
        lineListeners.delete(listener)
      }
    },
    grantLines,
    () => NO_LINES,
  )
}
const NO_LINES: readonly GrantLine[] = []

/**
 * Reads a streamed grant answer: each `progress` line updates the card's list as it happens, and the `result` line is
 * the answer the plain request gets. A plain JSON answer (an error, an older server) passes through as it is.
 */
async function followGrantStream(response: Response): Promise<Response> {
  if (!(response.headers.get("content-type") ?? "").includes("application/x-ndjson") || !response.body) return response
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  let result: { status: number; body: unknown } | null = null
  const handle = (text: string) => {
    if (!text.trim()) return
    const message = JSON.parse(text) as { type?: string; line?: string; phase?: GrantLine["phase"]; txHash?: string; status?: number; body?: unknown }
    if (message.type === "progress" && typeof message.line === "string" && message.phase) {
      publishLine({ line: message.line, phase: message.phase, txHash: message.txHash })
    } else if (message.type === "result" && typeof message.status === "number") {
      result = { status: message.status, body: message.body }
    }
  }
  for (;;) {
    const { done, value } = await reader.read()
    if (value) buffer += decoder.decode(value, { stream: true })
    let newline = buffer.indexOf("\n")
    while (newline >= 0) {
      handle(buffer.slice(0, newline))
      buffer = buffer.slice(newline + 1)
      newline = buffer.indexOf("\n")
    }
    if (done) break
  }
  handle(buffer)
  // The stream ended without its answer (a dropped connection): read the faucet's record instead.
  if (!result) throw new Error("the grant stream ended early")
  const { status, body } = result as { status: number; body: unknown }
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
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
 * already landed, and waits for one still running), and one recorded as failed shows Retry again, unless the faucet's
 * record says the grant landed after all.
 */
export function resumeTestnetFunding(
  wallet: string,
  request: typeof fetch = fetch,
  chains: readonly string[] = TESTNET_GRANT_CHAINS,
) {
  if (state.status !== "idle") return
  let saved: { wallet?: unknown; status?: unknown } | null
  try {
    saved = JSON.parse(window.localStorage.getItem(TESTNET_FUNDING_STORAGE_KEY) ?? "null")
  } catch {
    saved = null
  }
  const key = wallet.toLowerCase()
  if (!saved || saved.wallet !== key) return
  if (saved.status === "funding") void fundTestnetWallet(key, request, chains)
  else if (saved.status === "failed") {
    void recordedFunding(key, request, chains).then((recorded) => {
      if (state.status !== "idle") return
      setState(recorded ?? { status: "failed", wallet: key })
      if (recorded?.status === "funded") refreshAfterFunding(key)
    })
  }
}

/** Test reset. */
export function resetTestnetFundingForTests() {
  state = IDLE
  inFlight = null
  listeners.clear()
}

export { consumeEnterTestnetIntent, markEnterTestnetIntent } from "./enter-testnet-intent"
