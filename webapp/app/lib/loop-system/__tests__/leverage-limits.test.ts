import { describe, expect, it } from "vitest"
import {
  LOOP_ACTION_MAX_LEVERAGE,
  isDeleverageCloseOnly,
  loopLeverage,
  loopLeverageCap,
  loopMaxLeverage,
  loopQuotedLeverage,
  loopRulerMax,
  loopSafeOpeningLeverage,
  maxLeverageAtHealthFactor,
  resolveDefaultLoopLeverage,
  resolveLoopMarketMaxLeverage,
  snapLeverageToStep,
} from "@/app/lib/loop-system/leverage-limits"

describe("loopQuotedLeverage", () => {
  it("is the target leverage the Net APY is quoted at, else the market's max", () => {
    expect(loopQuotedLeverage({ targetLeverage: 5.5, maxLeverage: 10 })).toBe(5.5)
    expect(loopQuotedLeverage({ maxLeverage: 6.67 })).toBe(6.67)
    expect(loopQuotedLeverage({ maxLeverage: Number.NaN })).toBe(1)
  })
})

describe("resolveLoopMarketMaxLeverage", () => {
  it("never exceeds the global action ceiling", () => {
    expect(resolveLoopMarketMaxLeverage(60)).toBe(LOOP_ACTION_MAX_LEVERAGE)
  })

  it("defaults new loops to conservative leverage within market limits", () => {
    expect(resolveDefaultLoopLeverage(4, 3)).toBe(1.1)
    expect(resolveDefaultLoopLeverage(1.3, 1.2)).toBe(1.1)
  })

  it("leaves Close as the only exit when there is no room below", () => {
    expect(isDeleverageCloseOnly(1.05)).toBe(true)
    expect(isDeleverageCloseOnly(1.5)).toBe(false)
  })
})

describe("snapLeverageToStep", () => {
  it("snaps to the slider step grid (same rule the ruler thumb uses)", () => {
    expect(snapLeverageToStep(1.75, 1, 1.8, 0.1)).toBe(1.8)
    expect(snapLeverageToStep(1.73, 1, 1.8, 0.1)).toBe(1.7)
    expect(snapLeverageToStep(1.2, 1, 2, 0.1)).toBe(1.2)
  })
})

describe("position leverage", () => {
  it("is value over equity", () => {
    expect(loopLeverage(10_000, 0)).toBe(1)
    expect(loopLeverage(10_000, 5_000)).toBe(2)
    expect(loopLeverage(10_000, 10_000)).toBe(Number.POSITIVE_INFINITY)
  })

  it("caps leverage by the collateral factor and the minimum health factor", () => {
    expect(maxLeverageAtHealthFactor(0.9, 1.05)).toBeCloseTo(7, 6)
    expect(maxLeverageAtHealthFactor(0.95, 0.9)).toBe(LOOP_ACTION_MAX_LEVERAGE)
    expect(maxLeverageAtHealthFactor(0, 1.05)).toBe(1)
  })
})

// The Loop page opened on a leverage its button marked "Risky" (Sandbox USDC/GHO at 5.00×).
describe("loopSafeOpeningLeverage", () => {
  it("is the highest leverage whose health factor stays over the Risky line, with room for the swaps", () => {
    // LT 0.95, Risky under 1.5: 1.575 / (1.575 − 0.95) = 2.52×, floored to the ruler's step.
    const safe = loopSafeOpeningLeverage({ collateralFactor: 0.93, liquidationThreshold: 0.95, minHealthFactor: 1.05 })
    expect(safe).toBe(2.52)
    // At that leverage the health factor clears 1.5: LT × L / (L − 1).
    expect((0.95 * safe) / (safe - 1)).toBeGreaterThan(1.5)
    // At 4.06×, the old opening, it did not.
    expect((0.95 * 4.06) / 3.06).toBeLessThan(1.5)
  })
})

// The ruler reached a health factor of 1.00 (6.67× at an 85% collateral factor) while the tables showed Max LTV 77%.
describe("the Loop maximum stops at Max LTV", () => {
  it("is 1 / (1 − Max LTV), Max LTV the collateral factor or the liquidation threshold over 1.10", () => {
    expect(loopMaxLeverage(0.85)).toBe(4.34)
    expect(loopMaxLeverage(0.85, 0.85)).toBe(4.34)
    expect(loopMaxLeverage(0.75, 0.9)).toBe(4)
    expect(loopMaxLeverage(0)).toBe(1)
    // At that leverage the health factor stays over 1.10, where every borrow's Max stops.
    expect((0.85 * 4.34) / 3.34).toBeGreaterThanOrEqual(1.1)
  })

  // A 90% collateral factor reads "Max LTV 81%" (81.82% rounded down) while the ruler reached 5.50×, an LTV of 81.82%.
  it("stops at the Max LTV as shown, rounded down like Borrow's Max", () => {
    expect(loopMaxLeverage(0.9, 0.9)).toBe(5.26)
    expect(loopRulerMax({ maxLeverage: 10, collateralFactor: 0.9, liquidationThreshold: 0.9, minHealthFactor: 1 })).toBe(5.26)
    for (const [factor, threshold, shownPct] of [[0.9, 0.9, 81], [0.85, 0.85, 77], [0.8, 0.85, 77], [0.75, 0.9, 75]] as const) {
      const leverage = loopMaxLeverage(factor, threshold)
      expect(((leverage - 1) / leverage) * 100).toBeLessThanOrEqual(shownPct)
      expect(((leverage + 0.01 - 1) / (leverage + 0.01)) * 100).toBeGreaterThan(shownPct)
    }
  })

  it("the ruler and its cap never pass it", () => {
    const sepolia = { maxLeverage: 6.67, collateralFactor: 0.85, minHealthFactor: 1 }
    expect(loopLeverageCap(sepolia)).toBe(4.34)
    expect(loopRulerMax(sepolia)).toBe(4.34)
    expect(loopRulerMax({ ...sepolia, maxLeverage: 4.34 })).toBe(4.34)
    // A lower public maximum or minimum health factor still binds first.
    expect(loopRulerMax({ maxLeverage: 3, collateralFactor: 0.85, minHealthFactor: 1 })).toBe(3)
    expect(loopRulerMax({ maxLeverage: 10, collateralFactor: 0.88, liquidationThreshold: 0.92, minHealthFactor: 1.12 })).toBe(5.59)
  })
})

// The Loop table quoted Net APY at 2.55x while the form opened the same market at 2.03x.
describe("a Loop market's quoted leverage", () => {
  it("is the leverage a new loop opens at, just under the Risky line", async () => {
    const { loopQuotedAtOpening, loopNetApy, loopMarketToRow } = await import("../read-model")
    const { loopOpeningLeverage } = await import("../leverage-limits")
    const { sandboxLoopMarkets } = await import("@/app/lib/sandbox-mode/loop-markets")
    for (const market of sandboxLoopMarkets()) {
      const opening = loopOpeningLeverage(market)
      expect(market.targetLeverage, market.id).toBe(opening)
      expect(market.netApyAtMax, market.id).toBeCloseTo(loopNetApy(market.swapFeeApr, market.debt.borrowApy, opening), 9)
      expect(loopMarketToRow(market).leverage, market.id).toBe(opening)
      // Quoting it again changes nothing.
      expect(loopQuotedAtOpening(market).targetLeverage, market.id).toBe(opening)
    }
  })

  it("opens an 85% market at 2.17x", async () => {
    const { loopSafeOpeningLeverage } = await import("../leverage-limits")
    expect(loopSafeOpeningLeverage({ collateralFactor: 0.85, minHealthFactor: 1.05 })).toBe(2.17)
  })
})
