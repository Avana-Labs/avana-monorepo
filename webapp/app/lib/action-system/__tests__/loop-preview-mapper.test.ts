import { describe, expect, it } from "vitest"
import {
  loopCashflowMetrics,
  mapLoopClosePreviewToActionUi,
  mapLoopDeleveragePreviewToActionUi,
  mapLoopPreviewToActionUi,
} from "@/app/lib/action-system/adapters/loop-preview-mapper"
import type { LoopTransactionPreview } from "@/app/lib/loop-system/contracts"
import { blockedCtaLabel } from "@/app/lib/action-system/blocked-ui"
import { primaryCtaLabel } from "@/app/lib/action-system/stage-machine"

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
    rates: { swapFeeApr: 0.08, borrowApr: 0.05 },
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
          { positionKey: `0x${"0".repeat(64)}`, hook: "0x0000000000000000000000000000000000000003", marketId: 7n, reserveId: 2n },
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

  it("maps loop metrics with fees, interest and one-time costs apart", () => {
    const ui = mapLoopPreviewToActionUi(preview, options)

    expect(ui.quoteId).toBe(preview.intent.id)
    expect(ui.executionSteps?.map((step) => step.label)).toEqual([
      "Loop 1: Borrow USDC",
      "Loop 1: Swap to USDT",
      "Loop 1: Add liquidity to the NFT",
      "Loop 2: Borrow USDC",
      "Loop 2: Swap to USDT",
      "Loop 2: Add liquidity to the NFT",
    ])
    expect(ui.marketBreakdown).toBeUndefined()
    expect(ui.marketValue).toBe("")
    expect(ui.rateLabel).toBe("")
    expect(ui.metrics.map((row) => row.id)).toEqual([
      "collateral-value",
      "target-leverage",
      "liquidity-added",
      "borrowed-amount",
      "position-exposure",
      "position-debt",
      "position-leverage",
      "borrow-capacity",
      "ltv",
      "hf",
      "selling",
      "buying",
      "rate",
      "price-difference",
      "position-apy",
      "net-equity",
      "annual-earnings",
      "borrowing-power",
      "swap-fee-apr",
      "borrow-apr",
      "net-apy",
      "execution-cost",
    ])
    expect(ui.amountUsdLabel).toBe("$10,000")
    expect(ui.balanceLabel).toBe("Selected leverage")
    expect(ui.balanceValue).toBe("2.50x")
    expect(ui.metrics.find((row) => row.id === "liquidity-added")?.value).toBe("$14,998")
    // Capacity = value × CF − debt = 22,500 − 15,000, a third of the 22,500 ceiling.
    expect(ui.metrics.find((row) => row.id === "borrow-capacity")?.value).toBe("$7,500")
    expect(ui.metrics.find((row) => row.id === "borrow-capacity")?.tone).toBe("positive")
    expect(ui.metrics.find((row) => row.id === "execution-cost")?.value).toBe("$0.75")
    expect(ui.metrics.find((row) => row.id === "position-leverage")?.value).toBe("1.00x → 2.50x")
    // The front-end fee the batch sends with the loop.
    expect(ui.platformFeeLabel).toBe("~ $15.00")
    expect(ui.metrics.find((row) => row.id === "buying")?.value).toBe("7,499 USDT")
    expect(ui.metrics.find((row) => row.id === "price-difference")?.tone).toBe("default")
    expect(ui.metrics.find((row) => row.id === "net-equity")?.value).toBe("$10,000 → $10,000")
    expect(ui.metrics.find((row) => row.id === "borrowing-power")?.value).toBe("$9,000 → $7,500")
    expect(ui.risk).toBeNull()
  })

  it("lists the position's cash flow apart: fees, verified donations, interest and principal", () => {
    const cashflow = {
      swapFeesUsd: 120.5,
      donationsUsd: 10,
      donationsVerified: true,
      borrowInterestUsd: 33.25,
      debtPrincipalUsd: 15_000,
      executionCostsUsd: 1.2,
      since: 1_700_000_000_000,
      projectedInterestApyPct: null,
    }
    const ui = mapLoopPreviewToActionUi(preview, { ...options, cashflow })
    const tail = ui.metrics.slice(-4)
    expect(tail.map((row) => row.label)).toEqual([
      "Swap fees earned",
      "Donations received",
      "Borrow interest",
      "Debt principal",
    ])
    expect(tail.map((row) => row.value)).toEqual(["$120.50", "$10.00", "$33.25", "$15,000.00"])
    // No donation row when none was attributed.
    expect(loopCashflowMetrics({ ...cashflow, donationsUsd: 0 }, identity).map((row) => row.id)).not.toContain(
      "donations-received",
    )
    expect(loopCashflowMetrics(null, identity)).toEqual([])
  })

  it("flags a health factor in [1.15, 1.2) as danger, aligned with the shared danger band", () => {
    const nearLiquidation = loopPreviewFixture({
      riskLabel: "warning",
      after: {
        collateralValueUsd: 12_000,
        debtValueUsd: 9_000,
        leverage: 4,
        ltv: 0.75,
        healthFactor: 1.18,
        netApy: 0.081,
      },
    })
    const ui = mapLoopPreviewToActionUi(nearLiquidation, options)
    expect(ui.risk?.level).toBe("danger")
    expect(ui.metrics.find((row) => row.id === "hf")?.tone).toBe("danger")
  })

  it("carries the quote's validation error as the blocked reason", () => {
    const blocked = loopPreviewFixture({
      allowed: false,
      validationErrors: ["This leverage needs more than 8 loop steps. Lower the target."],
    })
    const ui = mapLoopPreviewToActionUi(blocked, options)
    expect(ui.allowed).toBe(false)
    expect(ui.blockedReason).toBe("This leverage needs more than 8 loop steps. Lower the target.")
    expect(ui.blockedCta).toBe("Too many loop steps")
  })

  it("names a chain rejection on the CTA instead of a price problem", () => {
    const rejected = loopPreviewFixture({
      allowed: false,
      validationErrors: ["The chain rejected this loop at current prices. Lower the target or try again."],
    })
    const ui = mapLoopPreviewToActionUi(rejected, options)
    expect(ui.blockedCta).toBe("Rejected by the chain")
    expect(
      primaryCtaLabel({
        stage: "configure",
        verb: "Loop",
        blockedReason: ui.blockedReason,
        blockedCta: ui.blockedCta,
        isValid: false,
      }),
    ).toBe("Rejected by the chain")
    expect(blockedCtaLabel(ui.blockedReason!).label).not.toBe("Price unavailable")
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

    expect(ui.metrics.map((row) => row.label)).toEqual([
      "Exposure",
      "Estimated debt",
      "LTV",
      "Health factor",
      "Selling",
      "Buying",
      "Rate",
      "Price difference",
      "Net APY",
      "Leverage",
      "Execution cost (one-time)",
    ])
    expect(ui.amountLabel).toBe("1.50x USDC / USDT")
    expect(ui.amountValue).toBe("1.50x")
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

    expect(ui.amountLabel).toBe("Full close USDC / USDT")
    expect(ui.rateLabel).toBe("Final withdrawal")
    expect(ui.rateValue).toBe("$9,990.00")
    expect(ui.metrics.map((row) => row.label)).toEqual([
      "Debt repaid",
      "Collateral unwound",
      "Estimated swap loss",
      "Minimum received",
      "Remaining dust",
    ])
    expect(ui.metrics.find((row) => row.id === "collateral-sold")?.value).toBe("$25,000.00")
    expect(ui.metrics.find((row) => row.id === "remaining-dust")?.value).toBe("$0.00")
  })

  it("translates labels, steps and the quote's messages through t()", () => {
    const t = (key: string) => `«${key}»`
    const blocked = loopPreviewFixture({
      allowed: false,
      validationErrors: ["This leverage needs more than 8 loop steps. Lower the target."],
    })
    const ui = mapLoopPreviewToActionUi(blocked, { ...options, t })
    expect(ui.blockedReason).toBe("«This leverage needs more than 8 loop steps. Lower the target.»")
    expect(ui.metrics.find((row) => row.id === "hf")?.label).toBe("«Projected health factor»")
    expect(ui.metrics.find((row) => row.id === "borrowed-amount")?.label).toBe("«USDC borrowed»")
    expect(ui.executionSteps?.[0]?.label).toBe("«Loop 1: Borrow USDC»")
  })
})
