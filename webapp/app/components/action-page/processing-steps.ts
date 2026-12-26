import type { Address } from "viem"
import { eventMatchesStep, type WalletStep, type WalletStepEvent, type WalletStepKind } from "@/app/lib/routers/wallet-steps"

/** Where one step of an action stands: not reached yet, open in the wallet, sent and waiting for its block, or done. */
export type ProcessingStepState = "waiting" | "wallet" | "confirming" | "done"

export type ProcessingStep = {
  kind: WalletStepKind
  symbol?: string
  purpose?: WalletStep["purpose"]
  /** A prompt the review did not list (a second transaction, an approval the plan missed). */
  extra?: boolean
  state: ProcessingStepState
  hash?: string
}

const SENDS_TRANSACTION: ReadonlySet<WalletStepKind> = new Set(["reset", "approve", "transaction"])

type Row = { step: WalletStep; extra: boolean; status: "pending" | "waiting" | "done"; started: number; hash?: string }

const sameToken = (a?: Address, b?: Address) => !a || !b || a.toLowerCase() === b.toLowerCase()

/**
 * The action's steps as the processing card lists them, every one from the start: the review's planned wallet prompts
 * (or the one transaction), each with its state from the wallet's reports and the chain. A prompt the plan missed is
 * added where it happened; a planned one the action skipped reads done once a later step starts.
 */
export function processingSteps({
  planned,
  log,
  hashes,
  mined,
  simulated = false,
}: {
  planned?: readonly WalletStep[] | null
  log: readonly WalletStepEvent[]
  hashes: readonly string[]
  /** The hash whose block is known. */
  mined?: string | null
  simulated?: boolean
}): ProcessingStep[] {
  const base: WalletStep[] = planned?.length ? [...planned] : []
  if (!base.some((step) => step.kind === "transaction")) base.push({ kind: "transaction" })
  let rows: Row[] = base.map((step) => ({ step, extra: false, status: "pending", started: -1 }))

  let order = 0
  for (const event of log) {
    if (event.replan) {
      // The planned rows not done give way to the prompts that come instead, named as the plan named their tokens.
      const named = rows.flatMap((row) => [row.step, ...(row.step.setup ?? [])]).filter((step) => step.token && step.symbol)
      const symbolOf = (token: Address) => named.find((one) => one.token!.toLowerCase() === token.toLowerCase())?.symbol
      rows = [
        ...rows.filter((row) => row.status === "done"),
        ...event.replan.map((step): Row => {
          const symbol = step.symbol ?? (step.token ? symbolOf(step.token) : undefined)
          return { step: symbol ? { ...step, symbol } : step, extra: false, status: "pending", started: -1 }
        }),
      ]
      continue
    }
    const open = (row: Row) => (event.phase === "waiting" ? row.status === "pending" : row.status !== "done")
    const reported: WalletStep = { kind: event.kind, ...(event.token ? { token: event.token } : {}), ...(event.purpose ? { purpose: event.purpose } : {}) }
    let index = rows.findIndex((row) => eventMatchesStep(row.step, event) && open(row))
    if (index < 0) index = rows.findIndex((row) => row.step.kind === event.kind && sameToken(row.step.token, event.token) && open(row))
    if (index < 0 && event.kind !== "transaction") {
      // The same prompt for another token than planned: it takes the planned row, without the planned name.
      index = rows.findIndex((row) => row.step.kind === event.kind && open(row))
      if (index >= 0) rows[index]!.step = reported
    }
    if (index < 0) {
      const row: Row = { step: reported, extra: true, status: "pending", started: -1 }
      const nextTransaction = rows.findIndex((r) => r.step.kind === "transaction" && r.status === "pending")
      if (event.kind !== "transaction" && nextTransaction >= 0) {
        rows.splice(nextTransaction, 0, row)
        index = nextTransaction
      } else {
        rows.push(row)
        index = rows.length - 1
      }
    }
    const row = rows[index]!
    if (row.started < 0) row.started = order++
    row.status = event.phase
  }

  // Each transaction the wallet sent belongs to the step that sent it, in the order the steps started; a batched step
  // owns every hash from its own on (a batch the wallet split into calls), and shows the last.
  rows
    .filter((row) => SENDS_TRANSACTION.has(row.step.kind) && row.started >= 0)
    .sort((a, b) => a.started - b.started)
    .forEach((row, k, started) => {
      const hash = row.step.batched && k === started.length - 1 ? hashes.at(-1) : hashes[k]
      if (hash) row.hash = hash
    })

  const lastStarted = rows.reduce((last, row, index) => (row.started >= 0 ? index : last), -1)
  const latestHash = hashes.at(-1)?.toLowerCase()
  const steps: ProcessingStep[] = rows.map((row, index) => {
    const state: ProcessingStepState =
      row.status === "pending"
        ? index < lastStarted
          ? "done"
          : "waiting"
        : row.status === "waiting"
          ? SENDS_TRANSACTION.has(row.step.kind) && row.hash
            ? "confirming"
            : "wallet"
          : row.step.kind !== "transaction" || index < lastStarted
            ? "done"
            : row.hash && (row.hash.toLowerCase() !== latestHash || row.hash.toLowerCase() === mined?.toLowerCase())
              ? "done"
              : "confirming"
    return {
      kind: row.step.kind,
      state,
      ...(row.step.symbol ? { symbol: row.step.symbol } : {}),
      ...(row.step.purpose ? { purpose: row.step.purpose } : {}),
      ...(row.extra ? { extra: true } : {}),
      ...(row.hash ? { hash: row.hash } : {}),
    }
  })

  // Between two prompts, or before the first: the next step is the one under way.
  if (!steps.some((step) => step.state === "wallet" || step.state === "confirming")) {
    const next = steps.find((step) => step.state === "waiting")
    if (next) next.state = simulated ? "confirming" : "wallet"
  }
  return steps
}

/** What the button says while the card runs: the wallet's turn, the chain's, or the balances once every step is done. */
export function processingButtonLabel(steps: readonly ProcessingStep[]): string {
  if (steps.some((step) => step.state === "wallet")) return "Confirm in wallet"
  if (steps.every((step) => step.state === "done")) return "Updating your balances"
  return "Confirming…"
}
