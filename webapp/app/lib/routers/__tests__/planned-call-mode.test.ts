import { afterEach, describe, expect, it, vi } from "vitest"
import { batchRefusals, markBatchRefused, sendCallMode, setCallModeProbe, subscribeBatchRefusals, walletCallMode, type CallMode } from "@/app/lib/routers/atomic-batch"

const OWNER = "0x00000000000000000000000000000000000000c1"

afterEach(() => setCallModeProbe(undefined))

describe("the call mode a send uses", () => {
  it("is the one its review planned with, even when a second read of the wallet answers otherwise", async () => {
    const answers: (CallMode | null)[] = ["atomic", null]
    const probe = vi.fn(async () => answers.shift() ?? null)
    setCallModeProbe(probe)
    expect(await walletCallMode(11155111)).toBe("atomic")
    expect(await sendCallMode(11155111)).toBe("atomic")
    expect(probe).toHaveBeenCalledTimes(1)
  })

  it("signs as planned when the review's read failed once and the send's would batch", async () => {
    const answers: (CallMode | null)[] = [null, "atomic"]
    setCallModeProbe(async () => answers.shift() ?? null)
    expect(await walletCallMode(11155111, "swap")).toBeNull()
    expect(await sendCallMode(11155111, "swap")).toBeNull()
  })

  it("asks the wallet when nothing was planned, per chain and kind of batch", async () => {
    const probe = vi.fn(async (_chainId: number, kind: string) => (kind === "swap" ? ("atomic" as const) : null))
    setCallModeProbe(probe)
    expect(await walletCallMode(1)).toBeNull()
    expect(await sendCallMode(1, "swap")).toBe("atomic")
    expect(probe).toHaveBeenCalledTimes(2)
  })

  it("is asked anew after the wallet turns a batch down, and a review planned before it plans again", async () => {
    const answers: (CallMode | null)[] = ["atomic", null]
    setCallModeProbe(async () => answers.shift() ?? null)
    await walletCallMode(11155111)
    const before = batchRefusals()
    const listener = vi.fn()
    const unsubscribe = subscribeBatchRefusals(listener)
    markBatchRefused(OWNER, 11155111)
    unsubscribe()
    expect(batchRefusals()).toBe(before + 1)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(await sendCallMode(11155111)).toBeNull()
  })
})
