import { useSyncExternalStore } from "react"
import { refreshBorrowAccountsAfterFunding } from "@/app/lib/borrow-system/chain-refs"
import { grantLineRow, isGrantLine, plainGrantReason } from "./grant-lines"

/** The grant runs in the background while the app opens, so its state lives here, outside the onboarding page that starts it; the site chrome shows it (`TestnetFundingToast`). */

export type TestnetFunding =
  | { status: "idle" }
  /** `partial`: the gas and tokens are in, and the lines that did not arrive are being asked for again, quietly. */
  | { status: "funding"; wallet: string; partial?: true }
  | { status: "funded"; wallet: string }
  | { status: "unavailable"; wallet: string }
  /** `lines`: the grant's lines that did not arrive; Retry re-runs them alone. `partial`: only positions are missing, which the next page load asks for again in the background (never a strip about them). */
  | { status: "failed"; wallet: string; lines?: readonly string[]; partial?: true; reason?: string; signIn?: true }

export const TESTNET_FUNDING_STORAGE_KEY = "avana.testnet-funding"
export const TESTNET_GRANT_URL = "/api/faucet/grant"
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
        JSON.stringify({ wallet: next.wallet, status: next.status, ...(next.partial ? { partial: true } : {}) }),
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

function refreshAfterFunding(wallet: string) {
  refreshBorrowAccountsAfterFunding(wallet)
  void import("@/app/lib/lend-system/use-chain-lend-positions")
    .then((mod) => mod.requestLendPositionsRefresh())
    .catch(() => undefined)
  void import("@/app/lib/swap-system/use-convex-wallet-balances")
    .then((mod) => mod.refreshWalletBalances())
    .catch(() => undefined)
}

/** The grant's outcome for the networks this app runs on (`chains`, the faucet's names). */
async function grantOutcome(response: Response, wallet: string, chains: readonly string[]): Promise<TestnetFunding> {
  if (response.status === 404) return { status: "unavailable", wallet }
  const body = (await response.json().catch(() => null)) as { failed?: unknown; steps?: unknown; failedStep?: unknown } | null
  // A recorded grant whose LP or token line failed (a busy RPC) did not fund the wallet: Retry and "Get test funds" ask again, and the faucet re-runs those lines.
  if (response.ok) publishSteps(wallet, body?.steps)
  const missing = response.ok ? missingLines(body?.steps) : null
  if (missing) return { status: "failed", wallet, ...missing }
  if (Array.isArray(body?.failed)) {
    const failedHere = body.failed.filter((chain) => typeof chain === "string" && chains.includes(chain))
    return failedHere.length > 0 ? { status: "failed", wallet, reason: GRANT_NOT_SENT } : { status: "funded", wallet }
  }
  return response.ok ? { status: "funded", wallet } : { status: "failed", wallet, ...failureOf(response.status, body?.failedStep) }
}

const GRANT_NOT_SENT = "Test funds could not be sent."
const CONNECTION_LOST = "The connection dropped before your test funds arrived."

function failureOf(status: number, failedStep: unknown): { reason: string; signIn?: true } {
  if (status === 401) return { reason: "Your sign-in expired.", signIn: true }
  if (status === 429 && failedStep === "network") return { reason: "Your network got its test funds for today. Try again tomorrow." }
  if (status === 429) return { reason: "Too many tries. Wait a minute, then try again." }
  if (status === 503) return { reason: "The faucet is busy with other wallets. Try again in a minute." }
  if (failedStep === "gas") return { reason: "The test ETH could not be sent." }
  if (failedStep) return { reason: "The faucet could not reach the network." }
  return { reason: GRANT_NOT_SENT }
}

function missingLines(steps: unknown): { lines: string[]; partial?: true } | null {
  const lines = failedGrantLines(steps)
  if (lines.length === 0) return null
  const token = (steps as { step?: unknown }[]).some((s) => typeof s?.step === "string" && s.step.startsWith("token ") && !lines.includes(s.step))
  // Only LPs or stakes missing: the wallet can already act, so they are asked for again in the background.
  const positionsOnly = lines.every((line) => grantLineRow(line) === "positions")
  return { lines, ...((token || positionsOnly) && !lines.includes("gas") ? { partial: true as const } : {}) }
}

export function failedGrantLines(steps: unknown): string[] {
  if (!Array.isArray(steps)) return []
  return steps.flatMap((s) => {
    const step = (s as { step?: unknown; failed?: unknown } | null)?.step
    if (typeof step !== "string" || (s as { failed?: unknown }).failed !== true) return []
    return isGrantLine(step) ? [step] : []
  })
}

/** The faucet's own record of the wallet's grant (`GET /api/faucet/grant?chain=`): funded when every network the app runs on is recorded, null otherwise or when it can't be asked. */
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
        publishSteps(wallet, body?.steps)
        return { status: response.status, missing: missingLines(body?.steps) }
      }),
    )
    if (answers.length === 0 || !answers.every((a) => a.status === 200)) return null
    const missing = answers.find((a) => a.missing)?.missing
    return missing ? { status: "failed", wallet, ...missing } : { status: "funded", wallet }
  } catch {
    return null
  }
}

const BUSY_ASKS = 4
const BUSY_WAIT_MS = 5_000

/** The waits before a grant that stopped short is asked again: at once, then further and further apart (missing LPs are retried in the background, never a page about them). */
export const RETRY_WAITS_MS: readonly number[] = [0, 10_000, 20_000, 40_000, 60_000, 60_000, 60_000, 60_000]

/** A second call for the same wallet while one runs returns that one; a call after a failure asks again (the faucet retries only what failed). `partial`: only positions are missing, so the asks run quietly from the start. */
export function fundTestnetWallet(
  wallet: string,
  request: typeof fetch = fetch,
  chains: readonly string[] = TESTNET_GRANT_CHAINS,
  partial = false,
): Promise<TestnetFunding> {
  const key = wallet.toLowerCase()
  if (inFlight && inFlight.wallet === key) return inFlight.done
  setState({ status: "funding", wallet: key, ...(partial ? { partial: true as const } : {}) })
  startLines(key)
  const entry: { wallet: string; done: Promise<TestnetFunding> } = { wallet: key, done: Promise.resolve(IDLE) }
  const ask = async (): Promise<TestnetFunding> => {
    try {
      const outcomes = await Promise.all(
        chains.map(async (chain) => {
          for (let ask = 1; ; ask++) {
            const response = await request(TESTNET_GRANT_URL, {
              method: "POST",
              headers: { "content-type": "application/json", accept: "application/x-ndjson, application/json" },
              body: JSON.stringify({ chain }),
            })
            const answer = await followGrantStream(response)
            if (answer.status !== 503 || ask >= BUSY_ASKS) return grantOutcome(answer, key, chains)
            await new Promise((resolve) => setTimeout(resolve, BUSY_WAIT_MS))
          }
        }),
      )
      return (
        outcomes.find((outcome) => outcome.status === "failed") ??
        outcomes.find((outcome) => outcome.status === "unavailable") ??
        { status: "funded", wallet: key }
      )
    } catch {
      return (await recordedFunding(key, request, chains)) ?? { status: "failed", wallet: key, reason: CONNECTION_LOST }
    }
  }
  entry.done = (async () => {
    let next = await ask()
    for (const wait of RETRY_WAITS_MS) {
      // An expired sign-in needs the person; another wallet's grant took this one's place.
      if (next.status !== "failed" || next.signIn || inFlight !== entry) break
      if (linesWallet === key) startLines(key)
      if (next.partial) setState({ status: "funding", wallet: key, partial: true })
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
      next = await ask()
    }
    if (inFlight === entry) inFlight = null
    if (linesWallet === key) setLines(lines.filter((line) => line.phase === "confirmed" || line.phase === "failed"))
    if (state.status === "funding" && state.wallet === key) setState(next)
    if (next.status === "funded") refreshAfterFunding(key)
    return next
  })()
  inFlight = entry
  return entry.done
}

export type GrantLine = {
  line: string
  phase: "queued" | "sending" | "sent" | "confirmed" | "failed"
  txHash?: string
  startedAt?: number
  reason?: string
}

let lines: readonly GrantLine[] = []
let linesWallet: string | null = null
const lineListeners = new Set<() => void>()

function setLines(next: readonly GrantLine[]) {
  lines = next
  for (const listener of [...lineListeners]) listener()
}

function publishLine(event: Omit<GrantLine, "startedAt">) {
  const existing = lines.find((entry) => entry.line === event.line)
  // Received is received: a list named again, by a retry or a record, never takes a line back.
  if (existing?.phase === "confirmed") return
  const started = event.phase === "sending" || event.phase === "sent"
  const next: GrantLine = {
    line: event.line,
    phase: event.phase,
    txHash: event.txHash ?? (event.phase === "queued" ? undefined : existing?.txHash),
    startedAt: existing?.startedAt ?? (started ? Date.now() : undefined),
    ...(event.phase === "failed" && event.reason ? { reason: plainGrantReason(event.reason) } : {}),
  }
  setLines(existing ? lines.map((entry) => (entry === existing ? next : entry)) : [...lines, next])
}

function publishSteps(wallet: string, steps: unknown) {
  if (!Array.isArray(steps)) return
  if (linesWallet !== wallet) {
    linesWallet = wallet
    setLines([])
  }
  for (const s of steps as { step?: unknown; detail?: unknown; txHash?: unknown; failed?: unknown }[]) {
    if (typeof s?.step !== "string" || !isGrantLine(s.step)) continue
    publishLine({
      line: s.step,
      phase: s.failed === true ? "failed" : "confirmed",
      ...(typeof s.txHash === "string" ? { txHash: s.txHash } : {}),
      ...(typeof s.detail === "string" ? { reason: s.detail } : {}),
    })
  }
}

function startLines(wallet: string) {
  const kept = linesWallet === wallet ? lines : []
  linesWallet = wallet
  setLines(kept.map((entry) => (entry.phase === "confirmed" ? entry : { line: entry.line, phase: "queued" })))
}

export function grantLines(): readonly GrantLine[] {
  return lines
}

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

async function followGrantStream(response: Response): Promise<Response> {
  if (!(response.headers.get("content-type") ?? "").includes("application/x-ndjson") || !response.body) return response
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  let result: { status: number; body: unknown } | null = null
  const handle = (text: string) => {
    if (!text.trim()) return
    const message = JSON.parse(text) as { type?: string; line?: string; phase?: GrantLine["phase"]; txHash?: string; reason?: string; status?: number; body?: unknown }
    if (message.type === "progress" && typeof message.line === "string" && message.phase) {
      publishLine({ line: message.line, phase: message.phase, txHash: message.txHash, reason: message.reason })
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

/** On page load for a signed-in wallet: a grant this browser left running or failed is asked again (the faucet answers 200 when it already landed, waits for one still running, and sends only what is missing). */
export function resumeTestnetFunding(
  wallet: string,
  request: typeof fetch = fetch,
  chains: readonly string[] = TESTNET_GRANT_CHAINS,
) {
  if (state.status !== "idle") return
  let saved: { wallet?: unknown; status?: unknown; partial?: unknown } | null
  try {
    saved = JSON.parse(window.localStorage.getItem(TESTNET_FUNDING_STORAGE_KEY) ?? "null")
  } catch {
    saved = null
  }
  const key = wallet.toLowerCase()
  if (!saved || saved.wallet !== key) return
  if (saved.status === "funding" || saved.status === "failed") void fundTestnetWallet(key, request, chains, saved.partial === true)
}

export function resetTestnetFundingForTests() {
  state = IDLE
  inFlight = null
  listeners.clear()
  lines = []
  linesWallet = null
}

export { consumeEnterTestnetIntent, markEnterTestnetIntent } from "./enter-testnet-intent"
