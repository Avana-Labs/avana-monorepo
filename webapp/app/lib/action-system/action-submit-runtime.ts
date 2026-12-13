import { resetWalletStepProgress } from "@/app/lib/routers/wallet-steps"

type ActionSubmitResult = {
  receipt: {
    status: string
    error?: string | null
    hash?: string | null
  }
}

const ALLOWANCE_SIMULATED_MS = 900
const WALLET_SIGN_SIMULATED_MS = 1200
/** Long enough for the ProcessingNarration lines to play before the receipt appears. Synthetic-only. */
export const PROCESSING_SIMULATED_MS = 4200
const RECONCILIATION_STAGE_SIMULATED_MS = 300

// Vitest drives this flow with real timers, so skip the UX pacing there; the real app and
// Playwright E2E keep the readable delays.
const SKIP_SIMULATED_DELAYS = typeof process !== "undefined" && process.env?.VITEST === "true"

/**
 * Ceiling on the "processing" wait for execute(); without it a stalled Convex socket leaves the
 * CTA disabled forever. On timeout we reject so the caller reaches the error stage.
 */
const EXECUTE_TIMEOUT_MS = 30_000
const EXECUTE_TIMEOUT_MESSAGE = "The transaction timed out. Check your connection and try again."

function delay(ms: number) {
  if (SKIP_SIMULATED_DELAYS) return Promise.resolve()
  return new Promise<void>((resolve) => {
    window.setTimeout(resolve, ms)
  })
}

/**
 * Reject after `ms` if `promise` hasn't settled. A timeout does NOT cancel the underlying write —
 * the intentId idempotency key collapses a late commit or a retry onto one row.
 */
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
  execute: () => Promise<T>
}): Promise<T> {
  // The wallet-step list of the processing stage follows this action's prompts only.
  resetWalletStepProgress()
  if (options.needsAllowance) {
    options.onStage("approve_allowance")
    if (options.simulated) await delay(ALLOWANCE_SIMULATED_MS)
  }

  options.onStage("wallet_sign")
  if (options.simulated) await delay(WALLET_SIGN_SIMULATED_MS)

  options.onStage("processing")
  if (options.simulated) await delay(PROCESSING_SIMULATED_MS)

  // On chain the wallet signs inside `execute`: the card stays "Pending" until it answers, never "Submitted" with its
  // steps ticked before the signature (B5, 8 Dec 2026). The Sandbox has no wallet, and submits at once.
  if (options.simulated) options.onStage("submitted")
  const result = await raceWithTimeout(options.execute(), options.timeoutMs ?? EXECUTE_TIMEOUT_MS)
  options.onStage("confirmed")
  if (options.simulated) await delay(RECONCILIATION_STAGE_SIMULATED_MS)
  options.onStage("refreshing_position")
  if (options.simulated) await delay(RECONCILIATION_STAGE_SIMULATED_MS)
  options.onStage("reconciled")
  if (options.simulated) await delay(RECONCILIATION_STAGE_SIMULATED_MS)
  return result
}
