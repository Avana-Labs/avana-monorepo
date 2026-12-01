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
}

export type WalletStepPhase = "waiting" | "done"
export type WalletStepEvent = { kind: WalletStepKind; token?: Address; phase: WalletStepPhase }
export type WalletStepStatus = "pending" | WalletStepPhase

export const TRANSACTION_STEP: WalletStep = { kind: "transaction" }

/** Whether a plan asks the wallet for more than the router transaction (the review shows the list only then). */
export function hasExtraWalletSteps(steps: readonly WalletStep[] | null | undefined): steps is readonly WalletStep[] {
  return Boolean(steps && steps.some((step) => step.kind !== "transaction"))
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

export function resetWalletStepProgress() {
  if (events.length > 0) publish([])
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
