import { describe, expect, it } from "vitest"
import { processingButtonLabel, processingSteps } from "@/app/components/action-page/processing-steps"
import type { WalletStep, WalletStepEvent } from "@/app/lib/routers/wallet-steps"

const USDC = "0x00000000000000000000000000000000000000c1" as const
const GHO = "0x00000000000000000000000000000000000000c2" as const
const APPROVE_HASH = `0x${"aa".repeat(32)}`
const TX_HASH = `0x${"bb".repeat(32)}`

const plan: WalletStep[] = [
  { kind: "approve", token: USDC, symbol: "USDC" },
  { kind: "signature", purpose: "manager" },
  { kind: "transaction" },
]

const states = (steps: ReturnType<typeof processingSteps>) => steps.map((step) => step.state)

describe("processingSteps", () => {
  it("lists every planned step from the start, the first one in the wallet", () => {
    const steps = processingSteps({ planned: plan, log: [], hashes: [] })
    expect(steps.map((step) => step.kind)).toEqual(["approve", "signature", "transaction"])
    expect(states(steps)).toEqual(["wallet", "waiting", "waiting"])
    expect(processingButtonLabel(steps)).toBe("Confirm in wallet")
  })

  it("follows each step through the wallet and the chain with the same number of rows", () => {
    const log: WalletStepEvent[] = [{ kind: "approve", token: USDC, phase: "waiting" }]
    expect(states(processingSteps({ planned: plan, log, hashes: [] }))).toEqual(["wallet", "waiting", "waiting"])

    const sent = processingSteps({ planned: plan, log, hashes: [APPROVE_HASH] })
    expect(states(sent)).toEqual(["confirming", "waiting", "waiting"])
    expect(sent[0]!.hash).toBe(APPROVE_HASH)
    expect(processingButtonLabel(sent)).toBe("Confirming…")

    log.push({ kind: "approve", token: USDC, phase: "done" })
    // Between two prompts the next one is under way, never a blank moment.
    expect(states(processingSteps({ planned: plan, log, hashes: [APPROVE_HASH] }))).toEqual(["done", "wallet", "waiting"])

    log.push({ kind: "signature", phase: "waiting" }, { kind: "signature", phase: "done" }, { kind: "transaction", phase: "waiting" })
    expect(states(processingSteps({ planned: plan, log, hashes: [APPROVE_HASH] }))).toEqual(["done", "done", "wallet"])

    log.push({ kind: "transaction", phase: "done" })
    const confirming = processingSteps({ planned: plan, log, hashes: [APPROVE_HASH, TX_HASH] })
    expect(states(confirming)).toEqual(["done", "done", "confirming"])
    expect(confirming[2]!.hash).toBe(TX_HASH)

    const mined = processingSteps({ planned: plan, log, hashes: [APPROVE_HASH, TX_HASH], mined: TX_HASH })
    expect(states(mined)).toEqual(["done", "done", "done"])
    expect(processingButtonLabel(mined)).toBe("Updating your balances")
  })

  it("is one transaction step when the review planned nothing", () => {
    const steps = processingSteps({ planned: undefined, log: [], hashes: [] })
    expect(steps).toEqual([{ kind: "transaction", state: "wallet" }])
  })

  it("never asks for the wallet in the Sandbox", () => {
    const steps = processingSteps({ planned: undefined, log: [], hashes: [], simulated: true })
    expect(states(steps)).toEqual(["confirming"])
    expect(processingButtonLabel(steps)).toBe("Confirming…")
  })

  it("marks a planned approval the action skipped as done once a later step starts", () => {
    const log: WalletStepEvent[] = [{ kind: "signature", phase: "waiting" }]
    expect(states(processingSteps({ planned: plan, log, hashes: [] }))).toEqual(["done", "wallet", "waiting"])
  })

  it("adds an unplanned approval before the transaction, and drops a planned name for another token", () => {
    const log: WalletStepEvent[] = [{ kind: "approve", token: GHO, phase: "waiting" }]
    const renamed = processingSteps({ planned: plan, log, hashes: [] })
    expect(renamed).toHaveLength(3)
    expect(renamed[0]).toMatchObject({ kind: "approve", state: "wallet" })
    expect(renamed[0]!.symbol).toBeUndefined()

    const extra = processingSteps({
      planned: [{ kind: "transaction" }],
      log: [{ kind: "approve", token: GHO, phase: "waiting" }],
      hashes: [],
    })
    expect(extra.map((step) => step.kind)).toEqual(["approve", "transaction"])
    expect(extra[0]).toMatchObject({ extra: true, state: "wallet" })
  })

  it("adds a second transaction after the first one", () => {
    const log: WalletStepEvent[] = [
      { kind: "transaction", phase: "waiting" },
      { kind: "transaction", phase: "done" },
      { kind: "transaction", phase: "waiting" },
    ]
    const steps = processingSteps({ planned: [{ kind: "transaction" }], log, hashes: [TX_HASH] })
    expect(steps.map((step) => [step.state, Boolean(step.extra)])).toEqual([
      ["done", false],
      ["wallet", true],
    ])
  })
})
