import { describe, expect, it } from "vitest"
import { estimateLoopPreview } from "@/app/lib/action-system/loop-estimate"
import type { LoopIntent } from "@/app/lib/loop-system/contracts"
import type { LoopMarket } from "@/app/lib/loop-system/types"

const market = { swapFeeApr: 0.03, minHealthFactor: 1.05, debt: { borrowApy: 0.05 } } as LoopMarket
const intent = (over: Partial<LoopIntent>) => ({ actionType: "loop", targetLeverage: 2.23, ...over }) as LoopIntent
const position = { collateralValueUsd: 1_980, debtValueUsd: 0, collateralFactor: 0.9 }

// The form showed the last quote's health factor, 1.83, for a target whose review said 1.63.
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
})
