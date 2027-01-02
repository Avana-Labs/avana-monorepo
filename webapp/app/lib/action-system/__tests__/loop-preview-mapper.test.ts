import { describe, expect, it } from "vitest"
import {
  mapLoopClosePreviewToActionUi,
  mapLoopDeleveragePreviewToActionUi,
  mapLoopPreviewToActionUi,
  withLoopExistingPositionAmount,
} from "@/app/lib/action-system/adapters/loop-preview-mapper"
import type { LoopTransactionPreview } from "@/app/lib/loop-system/contracts"

function loopPreviewFixture(overrides: Partial<LoopTransactionPreview> = {}): LoopTransactionPreview {
  return {
    intent: {
      id: "loop-intent-1",
      actionType: "loop",
      walletId: "0xabc",
      marketSlug: "v4-usdc-usdt",
      positionId: "loop:1:7:0x01",
      targetLeverage: 2.5,
      requestedAt: 1_700_000_000_000,
    },
    allowed: true,
    warnings: [],
    validationErrors: [],
    riskLabel: "safe",
    before: {
      collateralValueUsd: 10_000,
      debtValueUsd: 0,
      leverage: 1,
      ltv: 0,
      healthFactor: "infinity",
      netApy: 0.08,
    },
    after: {
      collateralValueUsd: 25_000,
      debtValueUsd: 15_000,
      leverage: 2.5,
      ltv: 0.6,
      healthFactor: 1.5,
      netApy: 0.12,
    },
    stepCount: 2,
    collateralFactor: 0.9,
    amounts: { borrowedUsd: 15_000, repaidUsd: 0, liquidityValueChangeUsd: 14_998, returnedUsd: 0 },
    rates: { swapFeeApr: 0.08, borrowApy: 0.05 },
    executionCostUsd: 0.75,
    otherSymbol: "USDT",
    trade: {
      sold: 7_500,
      soldSymbol: "USDC",
      bought: 7_499,
      boughtSymbol: "USDT",
      rate: 0.99987,
      priceDifferencePct: 0.01,
    },
    platformFee: { action: "loop", usd: 15 },
    reviewed: {
      chainId: 1,
      router: "0x0000000000000000000000000000000000000001",
      call: {
        functionName: "loop",
        args: [
          "0x0000000000000000000000000000000000000002",
          {
            positionKey: `0x${"0".repeat(64)}`,
            hook: "0x0000000000000000000000000000000000000003",
            marketId: 7n,
            reserveId: 2n,
          },
          [],
          { maxFinalDebt: 0n, minHealthFactor: 0n, minTotalLiquidityAdded: 0n, deadline: 1_700_000_600 },
        ],
      },
      deadline: 1_700_000_600,
      fee: null,
    },
    ...overrides,
  }
}

const identity = (key: string) => key
const options = {
  t: identity,
  collateralSymbol: "USDC / USDT",
  borrowSymbol: "USDC",
  marketLabel: "USDC / USDT · USDC",
  leverage: 2.5,
}

describe("loop preview mappers", () => {
  const preview = loopPreviewFixture()

  it("warns when looping lowers Net APY below the unlevered fee APY", () => {
    // USDC / USDT at 1.1x: 0.79% at 1x falls to 0.34% because the borrow APR is above the fee APR.
    const lowering = loopPreviewFixture({
      rates: { swapFeeApr: 0.0079, borrowApy: 0.0529 },
      before: { ...preview.before, netApy: 0.0079 },
      after: { ...preview.after, collateralValueUsd: 11_000, debtValueUsd: 1_000, leverage: 1.1, netApy: 0.0034 },
    })
    const ui = mapLoopPreviewToActionUi(lowering, { ...options, leverage: 1.1, t: (key: string) => key })
    expect(ui.risk).toEqual({
      level: "warning",
      // A note on the rate, not a risk to the position: the button keeps its word.
      about: "rate",
      title: "Leverage lowers your Net APY",
      message: "Borrow cost exceeds yield — leverage is reducing your return, not increasing it.",
    })
    // A loop that raises Net APY carries no such warning.
    expect(mapLoopPreviewToActionUi(preview, { ...options, t: (key: string) => key }).risk).toBeNull()
  })

  it("reads Risky under a health factor of 1.50 and danger under 1.20, as Borrow does", () => {
    const at = (healthFactor: number) =>
      mapLoopPreviewToActionUi(loopPreviewFixture({ after: { ...preview.after, healthFactor } }), { ...options, t: (key: string) => key }).risk
    expect(at(1.5)).toBeNull()
    expect(at(1.3)).toMatchObject({ level: "warning", title: "Health factor is low" })
    expect(at(1.15)).toMatchObject({ level: "danger", title: "Risk of liquidation" })
  })

  it("maps loop metrics with fees, interest and one-time costs apart", () => {
    const ui = mapLoopPreviewToActionUi(preview, options)

    expect(ui.quoteId).toBe(preview.intent.id)
    expect(ui.executionSteps?.map((step) => step.label)).toEqual([
      "Step 1: Borrow USDC",
      "Step 1: Swap to USDT",
      "Step 1: Add liquidity to the NFT",
      "Step 2: Borrow USDC",
      "Step 2: Swap to USDT",
      "Step 2: Add liquidity to the NFT",
    ])
    expect(ui.marketBreakdown).toBeUndefined()
    expect(ui.marketValue).toBe("")
    expect(ui.rateLabel).toBe("")
    // One row per fact: the debt and the Net APY (Loop's amount and rate), the health factor and the costs up front;
    // the rest under "Show more".
    const primary = ui.metrics.filter((row) => row.priority !== "detail").map((row) => row.id)
    const details = ui.metrics.filter((row) => row.priority === "detail").map((row) => row.id)
    expect(primary).toEqual(["position-debt", "net-apy", "hf", "execution-cost"])
    expect(details).toEqual([
      "position-leverage",
      "net-equity",
      "position-exposure",
      "liquidity-added",
      "ltv",
      "borrowing-power",
      "swap-fee-apr",
      "borrow-apy",
      "selling",
      "buying",
      "rate",
      "price-difference",
    ])
    // The duplicates are gone: target leverage, debt borrowed, collateral value, capacity, position APY.
    for (const id of ["target-leverage", "borrowed-amount", "collateral-value", "borrow-capacity", "position-apy"]) {
      expect(ui.metrics.map((row) => row.id)).not.toContain(id)
    }
    // A new loop has no cash flow yet: no zero rows.
    expect(ui.metrics.map((row) => row.id)).not.toContain("swap-fees-earned")
    expect(ui.amountUsdLabel).toBe("$10,000.00")
    expect(ui.balanceLabel).toBe("Selected leverage")
    expect(ui.balanceValue).toBe("2.50×")
    expect(ui.metrics.find((row) => row.id === "liquidity-added")?.value).toBe("$14,998.00")
    // What can still be borrowed safely, as Borrow's Max and Portfolio count it (`borrowLimits`), not the whole ceiling:
    // both sides keep the 1.10 margin, a side with no debt too, and stop at the Max LTV shown ($10,000 × 81%, not 81.82%).
    const power = ui.metrics.find((row) => row.id === "borrowing-power")
    expect(power?.value).toBe("$8,100.00 → $5,250.00")
    // Less left to borrow is never green.
    expect(power?.tone).toBe("default")
    expect(ui.metrics.find((row) => row.id === "position-leverage")?.value).toBe("1.00× → 2.50×")
    expect(ui.metrics.find((row) => row.id === "net-apy")?.value).toBe("8.00% → 12.00%")
    // Each cost has its own row: the platform fee the batch sends and the one-time execution cost.
    expect(ui.metrics.find((row) => row.id === "execution-cost")?.value).toBe("$0.75")
    expect(ui.platformFeeLabel).toBe("$15.00")
    expect(ui.metrics.find((row) => row.id === "buying")?.value).toBe("7,499.00 USDT")
    expect(ui.metrics.find((row) => row.id === "price-difference")?.tone).toBe("default")
    expect(ui.metrics.find((row) => row.id === "net-equity")?.value).toBe("$10,000.00 → $10,000.00")
    expect(ui.risk).toBeNull()
  })

  // The review showed only the health factor after the loop, and its Debt added cut to 851.53 under the form's 851.54.
  it("shows the health factor before and after, and the debt added as the form rounds it", () => {
    const ui = mapLoopPreviewToActionUi(preview, options)
    const hf = ui.metrics.find((row) => row.id === "hf")
    expect(hf).toMatchObject({ label: "Health factor", before: "∞", after: "1.50", rawAfter: 1.5 })
    const held = loopPreviewFixture({
      before: { ...preview.before, debtValueUsd: 0 },
      after: { ...preview.after, debtValueUsd: 851.538 },
    })
    const headed = withLoopExistingPositionAmount(mapLoopPreviewToActionUi(held, options), held, null, identity, {
      symbol: "GHO",
      priceUsd: 1,
    })
    expect(headed.amountValue).toBe("851.54")
  })

  it("counts a routed debt's route cost in the execution cost", () => {
    const routed = loopPreviewFixture({
      trade: null,
      routeLegs: [
        { sold: 7_500, soldSymbol: "GHO", bought: 7_499, boughtSymbol: "USDC", minBought: 7_460 },
        { sold: 7_500, soldSymbol: "GHO", bought: 7_498, boughtSymbol: "USDT", minBought: 7_459 },
      ],
      routeCostUsd: 4.5,
    })
    const ui = mapLoopPreviewToActionUi(routed, options)
    // What the swaps lose, one figure: $0.75 in the pool and $4.50 on the route.
    expect(ui.metrics.find((row) => row.id === "execution-cost")?.value).toBe("$5.25")
    expect(ui.metrics.find((row) => row.id === "buying-0")?.priority).toBe("detail")
  })

  it("maps deleverage unwind metrics", () => {
    const unwind = loopPreviewFixture({
      before: {
        collateralValueUsd: 25_000,
        debtValueUsd: 15_000,
        leverage: 2.5,
        ltv: 0.6,
        healthFactor: 1.5,
        netApy: 0.12,
      },
      after: {
        collateralValueUsd: 15_000,
        debtValueUsd: 5_000,
        leverage: 1.5,
        ltv: 0.33,
        healthFactor: 2.7,
        netApy: 0.1,
      },
      amounts: { borrowedUsd: 0, repaidUsd: 10_000, liquidityValueChangeUsd: -10_000, returnedUsd: 0 },
    })
    const ui = mapLoopDeleveragePreviewToActionUi(unwind, {
      marketLabel: "USDC / USDT · USDC",
      targetLeverage: 1.5,
      collateralSymbol: "USDC / USDT",
      t: identity,
    })

    expect(ui.metrics.filter((row) => row.priority !== "detail").map((row) => row.label)).toEqual([
      "Estimated debt",
      "Net APY",
      "Health factor",
      "Execution cost (one-time)",
    ])
    expect(ui.metrics.filter((row) => row.priority === "detail").map((row) => row.label)).toEqual([
      "Leverage",
      "Borrowing power",
      "Exposure",
      "LTV",
      "Selling",
      "Buying",
      "Exchange rate",
      "Price difference",
    ])
    // The leverage the simulated unwind ends at, with no pair name.
    expect(ui.amountLabel).toBe("1.50×")
    // The Collateral card holds the collateral left in dollars, not the leverage under an "LP" pill.
    expect(ui.amountUnitLabel).toBeUndefined()
    expect(Number(ui.amountValue?.replace(/[$,]/g, ""))).toBeCloseTo(ui.amountUsd, 2)
    expect(ui.executionSteps?.map((step) => step.id)).toEqual(["unwind", "swap", "repay"])
  })

  it("maps a full close into an explicit unwind receipt", () => {
    const close = loopPreviewFixture({
      before: {
        collateralValueUsd: 25_000,
        debtValueUsd: 15_000,
        leverage: 2.5,
        ltv: 0.6,
        healthFactor: 1.5,
        netApy: 0.12,
      },
      after: { collateralValueUsd: 0, debtValueUsd: 0, leverage: 1, ltv: 0, healthFactor: "infinity", netApy: 0 },
      amounts: { borrowedUsd: 0, repaidUsd: 15_000, liquidityValueChangeUsd: -25_000, returnedUsd: 9_990 },
      executionCostUsd: 1,
    })
    const ui = mapLoopClosePreviewToActionUi(close, {
      marketLabel: "USDC / USDT · USDC",
      collateralSymbol: "USDC / USDT",
      t: identity,
    })

    expect(ui.amountLabel).toBe("USDC / USDT")
    // "You receive" states what comes back: no second figure for it, no "loss" row, the cost by its usual name.
    expect(ui.rateLabel).toBe("")
    expect(ui.metrics.filter((row) => row.priority !== "detail").map((row) => row.label)).toEqual([
      "Debt repaid",
      "Execution cost (one-time)",
    ])
    expect(ui.metrics.filter((row) => row.priority === "detail")).toEqual([])
    expect(ui.amountUsd).toBe(9_990)
    // The always-zero dust has no row; the balance row states it.
    expect(ui.balanceValue).toBe("$0.00")
  })

  // 0.001 GHO of repay opened a review with ~$1.85 of network cost; Earn and Borrow refuse under a cent.
  it("refuses a deleverage repay under a cent, as Earn and Borrow do, but never a close", () => {
    const tiny = (actionType: "deleverage" | "close", repaidUsd: number) =>
      loopPreviewFixture({
        intent: { ...preview.intent, actionType },
        before: { ...preview.before, collateralValueUsd: 30, debtValueUsd: 10, leverage: 1.5 },
        after: { ...preview.after, collateralValueUsd: 29.999, debtValueUsd: 9.999, leverage: 1.49995 },
        amounts: { borrowedUsd: 0, repaidUsd, liquidityValueChangeUsd: -repaidUsd, returnedUsd: 0 },
      })
    const deleverage = { marketLabel: "DAI / GHO · GHO", targetLeverage: 1.49995, collateralSymbol: "DAI / GHO", t: identity }
    const dust = mapLoopDeleveragePreviewToActionUi(tiny("deleverage", 0.001), deleverage)
    expect(dust.allowed).toBe(false)
    expect(dust.blockedReason).toBe("Amount too small")
    expect(dust.blockedCta).toBe("Amount too small")
    expect(mapLoopDeleveragePreviewToActionUi(tiny("deleverage", 0.01), deleverage).allowed).toBe(true)
    const close = mapLoopClosePreviewToActionUi(tiny("close", 0.001), { marketLabel: "DAI / GHO · GHO", collateralSymbol: "DAI / GHO", t: identity })
    expect(close.allowed).toBe(true)
  })
})
