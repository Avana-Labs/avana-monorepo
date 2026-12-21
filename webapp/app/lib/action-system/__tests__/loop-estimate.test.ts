import { describe, expect, it } from "vitest"
import { estimateLoopPreview } from "@/app/lib/action-system/loop-estimate"
import type { LoopIntent } from "@/app/lib/loop-system/contracts"
import type { LoopMarket } from "@/app/lib/loop-system/types"

const market = { swapFeeApr: 0.03, minHealthFactor: 1.05, debt: { borrowApy: 0.05 } } as LoopMarket
const intent = (over: Partial<LoopIntent>) => ({ actionType: "loop", targetLeverage: 2.23, ...over }) as LoopIntent
const position = { collateralValueUsd: 1_980, debtValueUsd: 0, collateralFactor: 0.9 }

// S7-27: the form showed the last quote's health factor, 1.83, for a target whose review said 1.63.
describe("estimateLoopPreview", () => {
  it("gives the target on screen its own health factor", () => {
    const preview = estimateLoopPreview(intent({}), market, position)!
    expect(preview.after.debtValueUsd).toBeCloseTo(1_980 * 1.23, 6)
    expect(Number(preview.after.healthFactor)).toBeCloseTo(1.63, 2)
    expect(preview.after.leverage).toBeCloseTo(2.23, 6)
  })

  it("carries no reviewed call, so nothing can be sent from it", () => {
    expect(estimateLoopPreview(intent({}), market, position)!.reviewed).toBeNull()
  })

  it("repays on a deleverage, and has no figures for a close or an empty position", () => {
    const held = { ...position, collateralValueUsd: 3_000, debtValueUsd: 1_000 }
    const down = estimateLoopPreview(intent({ actionType: "deleverage", targetLeverage: 1.2 }), market, held)!
    expect(down.amounts.repaidUsd).toBeCloseTo(600, 6)
    expect(down.amounts.borrowedUsd).toBe(0)
    expect(estimateLoopPreview(intent({ actionType: "close" }), market, held)).toBeNull()
    expect(estimateLoopPreview(intent({}), market, { ...position, collateralValueUsd: 0 })).toBeNull()
  })
})
