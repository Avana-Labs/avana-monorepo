import { describe, expect, it } from "vitest"
import { formatActionFeeSummary } from "@/app/lib/action-system/formatters"
import { sandboxLoopPlatformFee } from "@/app/lib/sandbox-mode/loop-adapter"

// SQ23: one fee rule (services/convex/convex/lib/fees.ts, 10 bps of every value-moving action, Loop's loop, deleverage
// and close included). A Sandbox Loop read $0 while a deposit, borrow, pledge or repay of the same size read 10 bps.
describe("Sandbox Loop platform fee", () => {
  it("charges a loop the same rate as every other action, on what it borrows", () => {
    expect(sandboxLoopPlatformFee("loop", 5_000, 0)).toEqual({ action: "loop", usd: 5 })
    expect(formatActionFeeSummary("loop", 5_000)).toBe(formatActionFeeSummary("borrow", 5_000))
  })

  it("charges a deleverage and a close on what they repay", () => {
    expect(sandboxLoopPlatformFee("deleverage", 0, 2_000).usd).toBe(2)
    expect(sandboxLoopPlatformFee("close", 0, 10_000).usd).toBe(10)
  })

  it("charges nothing for an action outside the fee rules", () => {
    expect(sandboxLoopPlatformFee("addCollateral", 1_000, 0).usd).toBe(0)
  })
})
