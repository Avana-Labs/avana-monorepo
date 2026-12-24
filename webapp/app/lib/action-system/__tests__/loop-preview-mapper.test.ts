import { describe, expect, it } from "vitest"
import {
  loopCashflowMetrics,
  mapLoopClosePreviewToActionUi,
  mapLoopDeleveragePreviewToActionUi,
  mapLoopPreviewToActionUi,
  withLoopExistingPositionAmount,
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
      // A note on the rate, not a risk to the position: the button keeps its word (S7-114).
      about: "rate",
      title: "Looping lowers your Net APY",
      message: "Borrow cost exceeds yield — leverage is reducing your return, not increasing it.",
    })
    // A loop that raises Net APY carries no such warning.
    expect(mapLoopPreviewToActionUi(preview, { ...options, t: (key: string) => key }).risk).toBeNull()
  })

  // AN-13: anvil's review printed "43,312.456687 LP", the USD value under an "LP" pill. SQ19/SQ25: then "40,201.5" under
  // a "USD" pill, where the form reads "$40,201.50" beside the pair.
  it("shows the collateral in dollars with two decimals, beside the pair's pill", () => {
    const ui = mapLoopPreviewToActionUi({ ...preview, before: { ...preview.before, collateralValueUsd: 43_312.456687 } }, options)
    expect(ui.amountValue).toBe("$43,312.46")
    expect(ui.amountUnitLabel).toBeUndefined()
    const round = mapLoopPreviewToActionUi({ ...preview, before: { ...preview.before, collateralValueUsd: 40_201.5 } }, options)
    expect(round.amountValue).toBe("$40,201.50")
  })

  // SQ4: a 1.5x → 3.8x loop on a held USDC/GHO position led Review and the receipt with "Collateral $40,201.10", beside
  // 74,536.76 GHO of debt, while Portfolio showed the $101,157.04 the loop left.
  it("leads a loop on a held position with the debt it adds, or the collateral it adds", () => {
    const held = loopPreviewFixture({
      before: { ...preview.before, collateralValueUsd: 40_201.1, debtValueUsd: 13_400.5, leverage: 1.5 },
      after: { ...preview.after, collateralValueUsd: 101_157.04, debtValueUsd: 74_536.76, leverage: 3.8 },
    })
    const mapped = mapLoopPreviewToActionUi(held, options)
    const raised = withLoopExistingPositionAmount(mapped, held, null, identity)
    // S11: the collateral it leaves is the first row; the headline is the debt added (74,536.76 − 13,400.50).
    expect(raised.amountTitle).toBe("Debt added")
    expect(raised.amountValue).toBe("$61,136.26")
    expect(raised.amountUsd).toBeCloseTo(61_136.26, 2)
    expect(raised.metrics).toBe(mapped.metrics)

    // S7-24: with the debt token known it reads in that token, never as the LP's collateral.
    const inToken = withLoopExistingPositionAmount(mapped, held, null, identity, { symbol: "GHO", priceUsd: 1 })
    expect(inToken).toMatchObject({ leadsWithDebt: true, amountValue: "61,136.26", assetSymbol: "GHO", borrowSymbol: undefined })

    const topUp = withLoopExistingPositionAmount(mapped, held, 5_000, identity)
    expect(topUp.amountTitle).toBe("Add collateral")
    expect(topUp.amountValue).toBe("$5,000.00")
    expect(topUp.amountUsd).toBe(5_000)

    // A blocked quote has no "after" to show: the collateral stays as it stands.
    const blocked = withLoopExistingPositionAmount(mapped, { ...held, allowed: false }, null, identity)
    expect(blocked.amountValue).toBe("$40,201.10")
  })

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
    // One row per fact: the debt and the Net APY (Loop's amount and rate), the health factor and the costs up front;
    // the rest under "Show more" (Josue, 2 Dec 2026).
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
      "annual-earnings",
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
    // What can still be borrowed safely, as Borrow's Max and Portfolio count it (`borrowLimits`), not the whole ceiling.
    const power = ui.metrics.find((row) => row.id === "borrowing-power")
    expect(power?.value).toBe("$9,000.00 → $5,454.55")
    // Less left to borrow is never green.
    expect(power?.tone).toBe("default")
    expect(ui.metrics.find((row) => row.id === "position-leverage")?.value).toBe("1.00× → 2.50×")
    expect(ui.metrics.find((row) => row.id === "net-apy")?.value).toBe("8.00% → 12.00%")
    // Each cost has its own row (S7-115): the platform fee the batch sends and the one-time execution cost.
    expect(ui.metrics.find((row) => row.id === "execution-cost")?.value).toBe("$0.75")
    expect(ui.platformFeeLabel).toBe("$15.00")
    expect(ui.metrics.find((row) => row.id === "buying")?.value).toBe("7,499.00 USDT")
    expect(ui.metrics.find((row) => row.id === "price-difference")?.tone).toBe("default")
    expect(ui.metrics.find((row) => row.id === "net-equity")?.value).toBe("$10,000.00 → $10,000.00")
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
    expect(tail.every((row) => row.priority === "detail")).toBe(true)
    // A line that is still zero is left out.
    expect(
      loopCashflowMetrics({ ...cashflow, swapFeesUsd: 0, borrowInterestUsd: 0 }, identity).map((row) => row.id),
    ).toEqual(["donations-received", "debt-principal"])
    // No donation row when none was attributed.
    expect(loopCashflowMetrics({ ...cashflow, donationsUsd: 0 }, identity).map((row) => row.id)).not.toContain(
      "donations-received",
    )
    expect(loopCashflowMetrics(null, identity)).toEqual([])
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

  it("names the missing fee token on the CTA (S7-113)", () => {
    const rejected = loopPreviewFixture({
      allowed: false,
      validationErrors: ["You need 1.98 GHO in your wallet for the fee."],
    })
    const ui = mapLoopPreviewToActionUi(rejected, options)
    expect(ui.blockedCta).toBe("Insufficient GHO")
    expect(
      primaryCtaLabel({
        stage: "configure",
        verb: "Loop",
        blockedReason: ui.blockedReason,
        blockedCta: ui.blockedCta,
        isValid: false,
      }),
    ).toBe("Insufficient GHO")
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

    expect(ui.metrics.filter((row) => row.priority !== "detail").map((row) => row.label)).toEqual([
      "Estimated debt",
      "Net APY",
      "Health factor",
      "Execution cost (one-time)",
    ])
    expect(ui.metrics.filter((row) => row.priority === "detail").map((row) => row.label)).toEqual([
      "Leverage",
      "Annual projected earnings",
      "Borrowing power",
      "Exposure",
      "LTV",
      "Selling",
      "Buying",
      "Exchange rate",
      "Price difference",
    ])
    expect(ui.amountLabel).toBe("1.50× USDC / USDT")
    // AN-13: the Collateral card holds the collateral left in dollars, not the leverage under an "LP" pill.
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
    // The Minimum received row states what comes back; no rate row repeats it.
    expect(ui.rateLabel).toBe("")
    expect(ui.metrics.filter((row) => row.priority !== "detail").map((row) => row.label)).toEqual([
      "Debt repaid",
      "Minimum received",
      "Estimated swap loss",
    ])
    expect(ui.metrics.filter((row) => row.priority === "detail").map((row) => row.label)).toEqual([
      "Collateral unwound",
    ])
    expect(ui.metrics.find((row) => row.id === "collateral-sold")?.value).toBe("$25,000.00")
    // The always-zero dust has no row; the balance row states it.
    expect(ui.balanceValue).toBe("$0.00")
  })

  // QA #40, #85: 0.001 GHO of repay opened a review with ~$1.85 of network cost; Earn and Borrow refuse under a cent.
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

  // QA #15, #50: a Sandbox loop takes USDC and gives it back; "You send USDC / GHO LP ($1,000.00)" named an LP that never moved.
  it("names the collateral token a Sandbox loop sends and a close returns, never an LP", () => {
    const usdc = (usd: number) => ({ symbol: "USDC", amount: usd, usd })
    const open = mapLoopPreviewToActionUi(
      loopPreviewFixture({ tokenCollateral: true, sends: [usdc(1_000)], fees: [usdc(1)] }),
      { ...options, collateralSymbol: "USDC / GHO" },
    )
    expect(open.walletSends).toBe("1,001.00 USDC")
    expect(open.walletSends).not.toContain("LP")
    const close = mapLoopClosePreviewToActionUi(
      loopPreviewFixture({
        intent: { ...preview.intent, actionType: "close" },
        tokenCollateral: true,
        receives: [usdc(990)],
        fees: [usdc(0.99)],
        amounts: { borrowedUsd: 0, repaidUsd: 1_000, liquidityValueChangeUsd: -2_000, returnedUsd: 989.01 },
      }),
      { marketLabel: "USDC / GHO · GHO", collateralSymbol: "USDC / GHO", t: identity },
    )
    expect(close.walletReceives).toBe("989.01 USDC")
    // Sepolia's loop still pledges the LP and names it.
    const pledged = mapLoopPreviewToActionUi(loopPreviewFixture({ pledges: true, pledgedUsd: 1_000 }), options)
    expect(pledged.walletSends).toBe("USDC / USDT LP ($1,000.00)")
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
    expect(ui.metrics.find((row) => row.id === "net-apy")?.label).toBe("«Net APY»")
    expect(ui.executionSteps?.[0]?.label).toBe("«Loop 1: Borrow USDC»")
  })
})
