import { followSendShowing, type SendFollow } from "@/app/lib/routers/held-send"
import { resetWalletStepProgress } from "@/app/lib/routers/wallet-steps"

type ActionSubmitResult = {
  receipt: {
    status: string
    error?: string | null
    hash?: string | null
  }
}

const ALLOWANCE_SIMULATED_MS = 300
const WALLET_SIGN_SIMULATED_MS = 400
/** Long enough for the ProcessingNarration lines to play before the receipt appears. Synthetic-only. */
export const PROCESSING_SIMULATED_MS = 1800
const RECONCILIATION_STAGE_SIMULATED_MS = 150

const SKIP_SIMULATED_DELAYS = typeof process !== "undefined" && process.env?.VITEST === "true"

/** Ceiling on the "processing" wait for execute(); without it a stalled Convex socket leaves the CTA disabled forever. */
const EXECUTE_TIMEOUT_MS = 30_000
const EXECUTE_TIMEOUT_MESSAGE = "The transaction timed out. Check your connection and try again."

function delay(ms: number) {
  if (SKIP_SIMULATED_DELAYS) return Promise.resolve()
  return new Promise<void>((resolve) => {
    window.setTimeout(resolve, ms)
  })
}

/** Reject after `ms` if `promise` hasn't settled. A timeout does NOT cancel the underlying write — the intentId idempotency key collapses a late commit or a retry onto one row. */
function raceWithTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  if (!ms || ms <= 0) return promise
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(EXECUTE_TIMEOUT_MESSAGE)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer)
  })
}

export async function runActionSubmitFlow<T extends ActionSubmitResult>(options: {
  simulated: boolean
  needsAllowance?: boolean
  /** Defaults to the simulated action timeout. On-chain flows pass 0 to keep waiting for the receipt. */
  timeoutMs?: number
  onStage: (stage: import("./contracts").ActionStage) => void
  /** Runs the action; `follow` goes to the wallet it sends with, so the page follows its sends. */
  execute: (follow: SendFollow) => Promise<T>
}): Promise<T> {
  resetWalletStepProgress()
  if (options.needsAllowance) {
    options.onStage("approve_allowance")
    if (options.simulated) await delay(ALLOWANCE_SIMULATED_MS)
  }

  options.onStage("wallet_sign")
  if (options.simulated) await delay(WALLET_SIGN_SIMULATED_MS)

  options.onStage("processing")
  if (options.simulated) await delay(PROCESSING_SIMULATED_MS)

  // On chain the wallet signs inside `execute`: the card stays "Pending" until it answers, never "Submitted" with its steps ticked before the signature.
  if (options.simulated) options.onStage("submitted")
  // A send still pending after the long wait is held: Review with Confirm locked, and back here once it lands.
  const result = await followSendShowing(
    (follower) => raceWithTimeout(options.execute({ follower }), options.timeoutMs ?? EXECUTE_TIMEOUT_MS),
    (isHeld) => options.onStage(isHeld ? "review" : "processing"),
  )
  options.onStage("confirmed")
  if (options.simulated) await delay(RECONCILIATION_STAGE_SIMULATED_MS)
  options.onStage("refreshing_position")
  if (options.simulated) await delay(RECONCILIATION_STAGE_SIMULATED_MS)
  options.onStage("reconciled")
  if (options.simulated) await delay(RECONCILIATION_STAGE_SIMULATED_MS)
  return result
}
