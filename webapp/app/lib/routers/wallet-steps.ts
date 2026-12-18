import type { Address } from "viem"

/**
 * The wallet prompts of one router action, in the order the wallet shows them (`planRouterPull` predicts them before
 * the review; the senders report each one as it happens):
 *
 * - `reset`: `approve(Permit2, 0)` of a token that refuses to change a non-zero allowance (USDT), one-time;
 * - `approve`: `approve(Permit2, max)`, one-time per token (`oneTime`); without `oneTime`, an approval of this action
 *   only (an LP NFT for the LPVault, a stake token for the router);
 * - `permit`: a token's EIP-2612 permit for the router (a signature, no gas);
 * - `signature`: the Permit2 batch signature of the pull, or what `purpose` names (no gas);
 * - `transaction`: the router call itself, always last and always one.
 *
 * A wallet that sends atomic batches (atomic-batch.ts) asks once for all of it: `batchedWalletSteps` folds the list
 * into that one `transaction` step, marked `batched`.
 */
export type WalletStepKind = "reset" | "approve" | "permit" | "signature" | "transaction"

export type WalletStep = {
  kind: WalletStepKind
  token?: Address
  symbol?: string
  /** Token setup the wallet gives once (Permit2 approvals): later actions skip it. */
  oneTime?: boolean
  /** What a signature or approval grants when it is not the token transfer. */
  purpose?: "manager" | "nft"
  /** The one prompt of an atomic batch: the setup and the router call together. */
  batched?: boolean
}

export type WalletStepPhase = "waiting" | "done"
export type WalletStepEvent = { kind: WalletStepKind; token?: Address; phase: WalletStepPhase }
export type WalletStepStatus = "pending" | WalletStepPhase

export const TRANSACTION_STEP: WalletStep = { kind: "transaction" }

/** Whether a plan asks the wallet for more than the router transaction (the review shows the list only then). */
export function hasExtraWalletSteps(steps: readonly WalletStep[] | null | undefined): steps is readonly WalletStep[] {
  return Boolean(steps && steps.some((step) => step.kind !== "transaction"))
}

export const BATCHED_STEP: WalletStep = { kind: "transaction", batched: true }

/**
 * The prompts of a plan for a wallet that sends atomic batches: every setup step (approvals, permits, signatures) is
 * replaced by a call in the router transaction's batch, so a plan with any is one `batched` step. A plan that is only
 * the transaction stays as it is.
 */
export function batchedWalletSteps(steps: readonly WalletStep[]): readonly WalletStep[] {
  return hasExtraWalletSteps(steps) ? [BATCHED_STEP] : steps
}

/*
 * The prompts of the action in flight. One action runs at a time in a tab, so one log: the submit flow clears it, the
 * senders append to it, and the processing stage reads it.
 */
let events: readonly WalletStepEvent[] = []
const listeners = new Set<() => void>()

function publish(next: readonly WalletStepEvent[]) {
  events = next
  for (const listener of listeners) listener()
}

/**
 * Why the last send failed, in English: a cancel in the wallet, a revert, or the error. The review shows it in the one
 * failure notice under its buttons ("Something went wrong" and this reason), on every surface. Null when nothing failed.
 */
export const CANCELLED_REASON = "Transaction was cancelled"
let failure: string | null = null
const failureListeners = new Set<() => void>()
export function reportActionFailure(reason: string | null) {
  if (failure === reason) return
  failure = reason
  for (const listener of [...failureListeners]) listener()
}
export function actionFailure(): string | null {
  return failure
}
export function subscribeActionFailure(listener: () => void): () => void {
  failureListeners.add(listener)
  return () => {
    failureListeners.delete(listener)
  }
}
/** A cancel in the wallet is a failure like any other; `false` clears the notice. */
export function reportWalletCancelled(value: boolean) {
  reportActionFailure(value ? CANCELLED_REASON : null)
}

/*
 * The requests the wallet has not answered yet (a transaction or a signature on its screen). Switching the network or
 * logging out leaves such a request open in the wallet, where it can still be confirmed: `leaveOpenWalletRequest`
 * marks that, and the network notice then says so until the wallet answers or the notice is dismissed (checks 113, 114).
 */
const openRequests = new Set<symbol>()
let leftOpen = false
const leftOpenListeners = new Set<() => void>()
function setLeftOpen(value: boolean) {
  if (leftOpen === value) return
  leftOpen = value
  for (const listener of [...leftOpenListeners]) listener()
}

/** Follows one wallet request from the prompt to the wallet's answer. */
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

/**
 * Called when the user switches the network or logs out. With a request open in the wallet it raises the warning;
 * `forget` (a log out) also stops following the requests, which a disconnected wallet never answers.
 */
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

/**
 * The status of each planned step from the reported events, in order: an event moves the first step of its kind (and
 * token) that is still behind it. Events no step matches (a prompt the plan did not predict) are ignored.
 */
export function walletStepStatuses(steps: readonly WalletStep[], log: readonly WalletStepEvent[]): WalletStepStatus[] {
  const statuses: WalletStepStatus[] = steps.map(() => "pending")
  for (const event of log) {
    const index = steps.findIndex(
      (step, i) =>
        step.kind === event.kind &&
        sameToken(step.token, event.token) &&
        (event.phase === "waiting" ? statuses[i] === "pending" : statuses[i] !== "done"),
    )
    if (index >= 0) statuses[index] = event.phase
  }
  return statuses
}

/*
 * The chain side of the action in flight, after the wallet answers: the hash once it is sent, the block once it is
 * mined. The processing stage narrates these real steps instead of timed lines (B1m, 15 Dec Sepolia run).
 */
export type ChainProgress = { hash?: string; block?: bigint | number | null; sentAt?: number; chainId?: number }
let chain: ChainProgress = {}
const chainListeners = new Set<() => void>()

export function reportChainProgress(next: ChainProgress) {
  // A new transaction (an approval, then the action) starts its own wait: no block yet, a fresh seconds count.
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
