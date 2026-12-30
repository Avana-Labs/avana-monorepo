import type { Address } from "viem"
import type { CallMode } from "./atomic-batch"

/**
 * The wallet prompts of one router action, in the order the wallet shows them (`planRouterPull` predicts them before
 * the review; the senders report each one as it happens):
 *
 * - `reset`: `approve(spender, 0)` of a token that refuses to change a non-zero allowance (USDT);
 * - `approve`: `approve(Permit2, max)`, one-time per token (`oneTime`); without `oneTime`, an approval of this action
 *   only (an exact router approval, an LP NFT for the LPVault, the Spoke's position manager with `purpose`);
 * - `permit`: a token's EIP-2612 permit for the router (a signature, no gas);
 * - `signature`: the Permit2 batch signature of the pull, or what `purpose` names (no gas);
 * - `transaction`: the router call itself, always last; a transaction before it names its `purpose` (a pledge sent
 *   first, ETH wrapped first).
 *
 * A wallet that sends atomic batches (atomic-batch.ts) asks once for all of it: `walletWindows` folds the list into
 * one `transaction` step, marked `batched`, that keeps the folded steps in `setup` for the gas estimate.
 */
export type WalletStepKind = "reset" | "approve" | "permit" | "signature" | "transaction"

export type WalletStep = {
  kind: WalletStepKind
  token?: Address
  symbol?: string
  /** Token setup the wallet gives once (Permit2 approvals): later actions skip it. */
  oneTime?: boolean
  /**
   * What a signature or approval grants when it is not the token transfer; what a transaction before the last does
   * (`transfer`: a swap's input sent to the router inside its batch).
   */
  purpose?: "manager" | "nft" | "pledge" | "wrap" | "transfer"
  /** The one window of an atomic batch: the setup and the router call together. */
  batched?: boolean
  /** Its own window ahead of an atomic batch, never folded into it. */
  alone?: boolean
  /** The steps a batched window holds, in order, the router call last. */
  setup?: readonly WalletStep[]
}

export type WalletStepPhase = "waiting" | "done"
export type WalletStepEvent = {
  kind: WalletStepKind
  token?: Address
  purpose?: WalletStep["purpose"]
  phase: WalletStepPhase
  /** The prompts still to come, in place of the planned ones not done yet (a batch the wallet turned down). */
  replan?: readonly WalletStep[]
}
export type WalletStepStatus = "pending" | WalletStepPhase

export const TRANSACTION_STEP: WalletStep = { kind: "transaction" }

export const BATCHED_STEP: WalletStep = { kind: "transaction", batched: true }

/** Whether a plan asks for anything besides the router transaction: setup, or a transaction before it. */
export function hasExtraWalletSteps(steps: readonly WalletStep[] | null | undefined): boolean {
  return Boolean(steps && (steps.some((step) => step.kind !== "transaction") || steps.length > 1))
}

/** Whether two plans ask for the same prompts, in the same order. */
export function sameWalletSteps(a: readonly WalletStep[] | null | undefined, b: readonly WalletStep[] | null | undefined): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
}

/** The windows of a plan: one batched step for an atomic wallet with any setup, else the plan as it is. */
export function walletWindows(steps: readonly WalletStep[], mode: CallMode | null | undefined): WalletStep[] {
  if (mode !== "atomic") return [...steps]
  const alone = steps.filter((step) => step.alone)
  const rest = steps.filter((step) => !step.alone)
  return [...alone, ...(hasExtraWalletSteps(rest) ? [{ ...BATCHED_STEP, setup: rest }] : rest)]
}

let events: readonly WalletStepEvent[] = []
const listeners = new Set<() => void>()

function publish(next: readonly WalletStepEvent[]) {
  events = next
  for (const listener of listeners) listener()
}

/**
 * Why the last send failed, in English: a cancel in the wallet, a revert, or the error. The review shows it in the one
 * notice under its buttons, on every surface: a cancel reads calmly as itself, the rest under "Something went wrong".
 * Null when nothing failed.
 */
export const CANCELLED_REASON = "Transaction cancelled"
let failure: string | null = null
/** The send is still in flight (`pending`), never failed: the notice reads "Still pending" in every language. */
let failurePending = false
const failureListeners = new Set<() => void>()
export function reportActionFailure(reason: string | null, options: { pending?: boolean } = {}) {
  const pending = Boolean(reason && options.pending)
  if (failure === reason && failurePending === pending) return
  failure = reason
  failurePending = pending
  for (const listener of [...failureListeners]) listener()
}
export function actionFailure(): string | null {
  return failure
}
export function actionFailurePending(): boolean {
  return failurePending
}
export function subscribeActionFailure(listener: () => void): () => void {
  failureListeners.add(listener)
  return () => {
    failureListeners.delete(listener)
  }
}
export function reportWalletCancelled(value: boolean) {
  reportActionFailure(value ? CANCELLED_REASON : null)
}

/* The requests the wallet has not answered yet (a transaction or a signature on its screen). */
const openRequests = new Set<symbol>()
let leftOpen = false
const leftOpenListeners = new Set<() => void>()
function setLeftOpen(value: boolean) {
  if (leftOpen === value) return
  leftOpen = value
  for (const listener of [...leftOpenListeners]) listener()
}

export async function trackWalletRequest<T>(request: Promise<T>): Promise<T> {
  const id = Symbol("wallet-request")
  openRequests.add(id)
  try {
    return await request
  } finally {
    openRequests.delete(id)
    if (openRequests.size === 0) setLeftOpen(false)
  }
}

export function walletRequestOpen(): boolean {
  return openRequests.size > 0
}

/** Called when the user switches the network or logs out. With a request open in the wallet it raises the warning; `forget` (a log out) also stops following the requests, which a disconnected wallet never answers. */
export function leaveOpenWalletRequest({ forget = false }: { forget?: boolean } = {}) {
  if (openRequests.size === 0) return
  if (forget) openRequests.clear()
  setLeftOpen(true)
}

export function dismissLeftOpenWalletRequest() {
  setLeftOpen(false)
}

export function walletRequestLeftOpen(): boolean {
  return leftOpen
}

export function subscribeWalletRequestLeftOpen(listener: () => void): () => void {
  leftOpenListeners.add(listener)
  return () => {
    leftOpenListeners.delete(listener)
  }
}

export function resetWalletStepProgress() {
  reportWalletCancelled(false)
  if (events.length > 0) publish([])
  if (Object.keys(chain).length > 0) resetChainProgress()
}

export function reportWalletStep(event: WalletStepEvent) {
  publish([...events, event])
}

/** The wallet turned the planned batch down: `steps` are the prompts that now come instead, in order. */
export function reportWalletReplan(steps: readonly WalletStep[]) {
  publish([...events, { kind: "transaction", phase: "waiting", replan: [...steps] }])
}

export function walletStepProgress(): readonly WalletStepEvent[] {
  return events
}

export function subscribeWalletStepProgress(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

const sameToken = (a?: Address, b?: Address) => !a || !b || a.toLowerCase() === b.toLowerCase()

/** Whether a reported prompt is this planned step: the same kind and token, and the same purpose when it names one. */
export function eventMatchesStep(step: WalletStep, event: WalletStepEvent): boolean {
  return step.kind === event.kind && sameToken(step.token, event.token) && (!event.purpose || step.purpose === event.purpose)
}

export function walletStepStatuses(steps: readonly WalletStep[], log: readonly WalletStepEvent[]): WalletStepStatus[] {
  const statuses: WalletStepStatus[] = steps.map(() => "pending")
  for (const event of log) {
    if (event.replan) continue
    const index = steps.findIndex(
      (step, i) => eventMatchesStep(step, event) && (event.phase === "waiting" ? statuses[i] === "pending" : statuses[i] !== "done"),
    )
    if (index >= 0) statuses[index] = event.phase
  }
  return statuses
}

/* The chain side of the action in flight, after the wallet answers: the hash once it is sent, the block once it is mined. */
export type ChainProgress = { hash?: string; block?: bigint | number | null; sentAt?: number; chainId?: number }
let chain: ChainProgress = {}
const chainListeners = new Set<() => void>()

export function reportChainProgress(next: ChainProgress) {
  chain =
    next.hash && next.hash !== chain.hash
      ? { ...chain, block: undefined, ...next, sentAt: chain.hash || !chain.sentAt ? Date.now() : chain.sentAt }
      : { ...chain, ...next }
  for (const listener of chainListeners) listener()
}

export function resetChainProgress() {
  chain = {}
  for (const listener of chainListeners) listener()
}

export function chainProgress(): ChainProgress {
  return chain
}

export function subscribeChainProgress(listener: () => void): () => void {
  chainListeners.add(listener)
  return () => {
    chainListeners.delete(listener)
  }
}
