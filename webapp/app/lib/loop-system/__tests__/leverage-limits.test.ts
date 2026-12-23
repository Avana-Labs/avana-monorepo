import { describe, expect, it } from "vitest"
import {
  LOOP_ACTION_MAX_LEVERAGE,
  LOOP_ACTION_SLIDER_MAX,
  LOOP_ACTION_SLIDER_STEP,
  getDeleverageLeverageMax,
  getDefaultDeleverageLeverage,
  getLoopLeverageMin,
  isDeleverageCloseOnly,
  loopLeverage,
  loopQuotedLeverage,
  maxLeverageAtHealthFactor,
  resolveDefaultLoopLeverage,
  resolveLoopMarketDisplayMaxLeverage,
  resolveLoopMarketMaxLeverage,
  snapLeverageToStep,
} from "@/app/lib/loop-system/leverage-limits"

describe("loopQuotedLeverage", () => {
  it("is the target leverage the Net APY is quoted at, else the market's max (B4)", () => {
    expect(loopQuotedLeverage({ targetLeverage: 5.5, maxLeverage: 10 })).toBe(5.5)
    expect(loopQuotedLeverage({ maxLeverage: 6.67 })).toBe(6.67)
    expect(loopQuotedLeverage({ maxLeverage: Number.NaN })).toBe(1)
  })
})

describe("resolveLoopMarketMaxLeverage", () => {
  it("passes the market cap through as the public-cap helper", () => {
    expect(resolveLoopMarketMaxLeverage(1.8)).toBe(1.8)
  })

  it("never exceeds the global action ceiling", () => {
    expect(resolveLoopMarketMaxLeverage(60)).toBe(LOOP_ACTION_MAX_LEVERAGE)
  })

  it("falls back to the global maximum for invalid market caps", () => {
    expect(resolveLoopMarketMaxLeverage(undefined)).toBe(LOOP_ACTION_MAX_LEVERAGE)
    expect(resolveLoopMarketMaxLeverage(Number.NaN)).toBe(LOOP_ACTION_MAX_LEVERAGE)
  })

  it("documents that the loop slider ceiling is the 10x maximum with 0.01 steps, not the per-market public max", () => {
    expect(LOOP_ACTION_MAX_LEVERAGE).toBe(10)
    expect(LOOP_ACTION_SLIDER_MAX).toBe(10)
    expect(LOOP_ACTION_SLIDER_STEP).toBe(0.01)
    expect(resolveLoopMarketMaxLeverage(1.8)).toBeLessThan(LOOP_ACTION_SLIDER_MAX)
  })

  it("shows the advertised cap, or 1x for an invalid one", () => {
    expect(resolveLoopMarketDisplayMaxLeverage(7.5)).toBe(7.5)
    expect(resolveLoopMarketDisplayMaxLeverage(undefined)).toBe(1)
    expect(resolveLoopMarketDisplayMaxLeverage(0.5)).toBe(1)
  })

  it("defaults deleverage below the current leverage", () => {
    expect(getDefaultDeleverageLeverage(2)).toBe("1.5")
    expect(getDefaultDeleverageLeverage(1.2)).toBe("1")
    expect(getDefaultDeleverageLeverage(Number.NaN)).toBe("1")
  })

  it("defaults new loops to conservative leverage within market limits", () => {
    expect(resolveDefaultLoopLeverage(4, 3)).toBe(1.1)
    expect(resolveDefaultLoopLeverage(1.3, 1.2)).toBe(1.1)
  })

  it("defaults a loop on an already levered position one step above its leverage", () => {
    expect(resolveDefaultLoopLeverage(8, undefined, 2)).toBeCloseTo(2.1, 9)
    expect(resolveDefaultLoopLeverage(2.05, undefined, 2)).toBe(2.05)
  })

  it("caps deleverage at a valid target below the current leverage", () => {
    expect(getDeleverageLeverageMax(2)).toBe(1.9)
    expect(getDeleverageLeverageMax(1.6)).toBe(1.5)
    expect(getDeleverageLeverageMax(Number.NaN)).toBe(1)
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

  it("preserves hundredths on the 0.01 loop slider grid", () => {
    expect(snapLeverageToStep(1.75, 1, 9.99, 0.01)).toBe(1.75)
    expect(snapLeverageToStep(6.7, 1, 9.99, 0.01)).toBe(6.7)
    expect(snapLeverageToStep(9.99, 1, 9.99, 0.01)).toBe(9.99)
  })

  it("clamps to the [min, max] range", () => {
    expect(snapLeverageToStep(9, 1, 1.8, 0.1)).toBe(1.8)
    expect(snapLeverageToStep(0.4, 1, 1.8, 0.1)).toBe(1)
  })
})

describe("position leverage", () => {
  it("is value over equity", () => {
    expect(loopLeverage(10_000, 0)).toBe(1)
    expect(loopLeverage(10_000, 5_000)).toBe(2)
    expect(loopLeverage(10_000, 10_000)).toBe(Number.POSITIVE_INFINITY)
  })

  it("starts the grow slider at the current leverage, rounded up to the grid", () => {
    expect(getLoopLeverageMin(1)).toBe(1)
    expect(getLoopLeverageMin(2.003)).toBe(2.01)
    expect(getLoopLeverageMin(Number.NaN)).toBe(1)
  })

  it("caps leverage by the collateral factor and the minimum health factor", () => {
    expect(maxLeverageAtHealthFactor(0.9, 1.05)).toBeCloseTo(7, 6)
    expect(maxLeverageAtHealthFactor(0.95, 0.9)).toBe(LOOP_ACTION_MAX_LEVERAGE)
    expect(maxLeverageAtHealthFactor(0, 1.05)).toBe(1)
  })
})
