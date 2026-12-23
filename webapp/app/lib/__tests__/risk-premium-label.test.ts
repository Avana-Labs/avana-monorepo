/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * The green "+X%" under a rate: what the collateral risk premium adds (Josue, 22 Dec). One figure on the list row, its
 * detail page and its action review, read from the Sandbox snapshot the pages read.
 */
import { describe, expect, it } from "vitest"
import { resolveSnapshotQuery } from "@sandbox/app/lib/sandbox-data/snapshot-resolver"
import { borrowApyFigures, riskPremiumLabel } from "@/app/lib/borrow-market-rows"
import { lendMarketFromSnapshot } from "@/app/lib/lend-system/market-hydration"
import { buildLendPageData } from "@/app/lib/lend-system/read-model"
import { buildLendMarketDetail } from "@/app/lib/lend-detail/detail-base"
import { sandboxLoopMarkets } from "@/app/lib/sandbox-mode/loop-markets"
import { loopMarketToRow } from "@/app/lib/loop-system/read-model"
import { loopRiskPremiumLabel, mapLoopPreviewToActionUi } from "@/app/lib/action-system/adapters/loop-preview-mapper"
import { mapBorrowTransactionPreviewToActionUi } from "@/app/lib/action-system/adapters/borrow-preview-mapper"
import { aprToApyPct } from "@/app/lib/rates/aave-reference"
import { emptyBorrowSystemState, mergeConvexMarketSnapshots } from "@/app/lib/borrow-system/market-hydration"
import { buildBorrowPageData } from "@/app/lib/borrow-system/read-model"
import type { LoopTransactionPreview } from "@/app/lib/loop-system/contracts"

const t = (text: string) => text

describe("riskPremiumLabel", () => {
  it("reads +X.XX% and hides under half a basis point, at none and without a figure", () => {
    expect(riskPremiumLabel(0.4685)).toBe("+0.47%")
    expect(riskPremiumLabel(1.1736)).toBe("+1.17%")
    expect(riskPremiumLabel(0.005)).toBe("+0.01%")
    expect(riskPremiumLabel(0.0049)).toBeNull()
    expect(riskPremiumLabel(0)).toBeNull()
    expect(riskPremiumLabel(-1)).toBeNull()
    expect(riskPremiumLabel(Number.NaN)).toBeNull()
    expect(riskPremiumLabel(undefined)).toBeNull()
    expect(riskPremiumLabel(null)).toBeNull()
  })

  it("a Loop's is the APY of the Hub APR × (1 + risk) less the APY of the Hub APR", () => {
    const hubAprPct = 4.6853
    const borrowApy = aprToApyPct(hubAprPct * 1.12) / 100
    expect(loopRiskPremiumLabel(borrowApy, 1_200)).toBe(riskPremiumLabel(aprToApyPct(hubAprPct * 1.12) - aprToApyPct(hubAprPct)))
    expect(loopRiskPremiumLabel(borrowApy, 0)).toBeNull()
    expect(loopRiskPremiumLabel(borrowApy, undefined)).toBeNull()
  })
})

describe("Earn: the row and its detail page read one APY and one +X%", () => {
  it("for every Sandbox Hub", async () => {
    const rows = (await resolveSnapshotQuery("markets:listLendMarketSnapshots", {})) as any[]
    const markets = rows.map((row, index) => lendMarketFromSnapshot({ ...row, scope: "lend" }, index + 1, Date.now()))
    const page = buildLendPageData("w", {
      now: Date.now(),
      markets: Object.fromEntries(markets.map((market) => [market.marketId, market])),
      positions: {},
      walletBalances: {},
      transactions: [],
    })
    const pageRows = page.assetGroups.flatMap((group) => group.rows)
    let labelled = 0
    for (const slug of rows.map((row) => row.slug)) {
      const hydration = (await resolveSnapshotQuery("detailHydration:getLendDetail", { slug })) as any
      if (!hydration?.snapshot) continue
      const market = lendMarketFromSnapshot({ ...hydration.snapshot, scope: "lend" }, 1, Date.now())
      const row = pageRows.find((entry: any) => entry.marketId === market.marketId) as any
      if (!row) continue
      const snapshot = hydration.snapshot
      const detail = buildLendMarketDetail(market, {
        suppliedUsd: snapshot.suppliedUsd,
        borrowedUsd: snapshot.borrowedUsd,
        availableUsd: snapshot.availableUsd,
        utilizationPct: snapshot.utilizationPct,
        supplyApyPct: snapshot.supplyApyPct,
        borrowAprPct: snapshot.borrowAprPct,
      })
      const stat = detail.quickStats.find((entry) => entry.id === "supplyApy")!
      expect(Number.parseFloat(stat.value), slug).toBeCloseTo(row.supplyApyValue * 100, 2)
      expect(stat.riskPremiumLabel ?? null, slug).toBe(riskPremiumLabel(row.riskPremiumApyPct))
      if (stat.riskPremiumLabel) labelled += 1
      // Its Risk section names the same premium and Supply APY.
      const risk = hydration.risk
      if (risk?.premiumBps != null && stat.riskPremiumLabel) {
        expect(`+${(risk.premiumBps / 100).toFixed(2)}%`, slug).toBe(stat.riskPremiumLabel)
        if (typeof risk.headline === "string" && risk.headline.includes("premium")) expect(risk.headline, slug).toContain(stat.riskPremiumLabel)
        const apy = risk.metrics?.find((m: any) => m.id === "supplyApy")?.value
        if (apy) expect(Number.parseFloat(apy), slug).toBeCloseTo(row.supplyApyValue * 100, 1)
      }
    }
    expect(labelled).toBeGreaterThan(3)
  })
})

describe("Borrow: a pool's premium is its Risk section's", () => {
  it("for every Sandbox pool, the list row, the detail page and the risk read", async () => {
    const pools = ((await resolveSnapshotQuery("markets:listBorrowMarketSnapshots", {})) as any[]).filter((row) => row.scope === "pool")
    expect(pools.length).toBeGreaterThan(50)
    for (const pool of pools) {
      const detail = (await resolveSnapshotQuery("detailHydration:getBorrowPoolDetail", { slug: pool.slug })) as any
      const risk = (await resolveSnapshotQuery("borrow.riskAssessment:getRisk", { slug: pool.slug })) as any
      expect(detail.risk.premiumBps, pool.slug).toBe(pool.premiumBps)
      expect(risk.premiumBps, pool.slug).toBe(pool.premiumBps)
      // Its breakdown adds up to it.
      const parts = (detail.risk.breakdown ?? []).reduce((sum: number, part: any) => sum + part.bps, 0)
      if (detail.risk.breakdown?.length) expect(parts, pool.slug).toBe(pool.premiumBps)
    }
  })

  it("a Borrowable row's +X% is its Hub rate × its Spoke's premiums weighted by what each market owes", async () => {
    const rows = (await resolveSnapshotQuery("markets:listBorrowMarketSnapshots", {})) as any[]
    const state = mergeConvexMarketSnapshots(emptyBorrowSystemState("w"), rows)
    const assets = buildBorrowPageData(state, "w").borrowableAssets
    let labelled = 0
    for (const asset of assets) {
      const record = state.assets[asset.id]
      if (!record) continue
      const markets = record.marketIds.map((id) => state.markets[id]).filter((market) => market?.listPremiumBps != null)
      const debt = markets.reduce((sum, market) => sum + Number(market!.snapshot.totalBorrowedUsd6) / 1e6, 0)
      if (!debt) continue
      const mean = markets.reduce((sum, market) => sum + market!.listPremiumBps! * (Number(market!.snapshot.totalBorrowedUsd6) / 1e6), 0) / debt
      const base = Number(record.borrowConfig.baseBorrowAprWad) / 1e16
      expect(asset.riskPremiumAprPct, asset.id).toBeCloseTo((base * mean) / 10_000, 6)
      if (riskPremiumLabel(asset.riskPremiumAprPct)) labelled += 1
    }
    expect(labelled).toBeGreaterThan(10)
  })

  it("the Borrow review adds the market's premium to the rate and names it in green", () => {
    const snapshot = (debt: bigint) => ({
      collateralValueUsd6: 4_000_000_000n,
      totalBorrowedUsd6: debt,
      availableBorrowCapacityUsd6: 3_600_000_000n - debt,
      healthFactorWad: debt ? 1_900_000_000_000_000_000n : null,
      currentLtvWad: 0n,
    })
    const review = (riskPremiumBps: number | null) =>
      mapBorrowTransactionPreviewToActionUi(
        { intent: { id: "b" }, allowed: true, before: snapshot(0n), after: snapshot(1_000_000_000n), validationErrors: [], warnings: [] } as never,
        {
          symbol: "USDC",
          amountUsd: 1_000,
          priceUsd: 1,
          marketLabel: "WETH / USDC",
          // The Hub's 4.6853% × (1 + 35%).
          ratePct: 4.6853 * 1.35,
          riskPremiumBps,
          balanceLabel: "Available to borrow",
          balanceUsd: 3_000,
        },
      )
    const row = review(3_500).metrics.find((metric) => metric.id === "risk-premium")
    // Quoted as an APY, the premium is the rounded total less the rounded base: the two figures shown add up.
    const { premiumApyPct } = borrowApyFigures(4.6853 * 1.35, 4.6853 * 0.35)
    expect(row).toMatchObject({ label: "Risk premium", value: riskPremiumLabel(premiumApyPct), tone: "positive" })
    expect(review(0).metrics.some((metric) => metric.id === "risk-premium")).toBe(false)
    expect(review(null).metrics.some((metric) => metric.id === "risk-premium")).toBe(false)
  })
})

describe("Loop: the row's borrow APY is the review's", () => {
  it("for every Sandbox loop, with the premium row under it", async () => {
    const loops = sandboxLoopMarkets((await resolveSnapshotQuery("markets:listMultiplyMarketSnapshots", {})) as any[])
    expect(loops.length).toBeGreaterThan(10)
    for (const market of loops) {
      const row = loopMarketToRow(market) as any
      const preview = {
        intent: { id: "l", actionType: "loop", walletId: "0x", marketSlug: market.id, positionId: "p", targetLeverage: 2, requestedAt: 0 },
        allowed: true,
        warnings: [],
        validationErrors: [],
        riskLabel: "safe",
        before: { collateralValueUsd: 1_000, debtValueUsd: 0, leverage: 1, ltv: 0, healthFactor: "infinity", netApy: 0 },
        after: { collateralValueUsd: 2_000, debtValueUsd: 1_000, leverage: 2, ltv: 0.5, healthFactor: 1.6, netApy: 0 },
        stepCount: 1,
        collateralFactor: 0.9,
        amounts: { borrowedUsd: 1_000, repaidUsd: 0, liquidityValueChangeUsd: 1_000, returnedUsd: 0 },
        rates: { swapFeeApr: 0.05, borrowApy: market.debt.borrowApy },
        executionCostUsd: 0,
        otherSymbol: "USDT",
        platformFee: { action: "loop", usd: 1 },
      } as unknown as LoopTransactionPreview
      const ui = mapLoopPreviewToActionUi(preview, {
        collateralSymbol: "LP",
        borrowSymbol: market.debt.symbol,
        marketLabel: market.pairLabel,
        leverage: 2,
        riskPremiumBps: market.debt.riskPremiumBps,
        t,
      })
      // The review's Borrow APY is the base rate (as every Borrow APY reads, 22 Dec QA); with its "+X%" it is the row's.
      const borrowApy = ui.metrics.find((metric) => metric.id === "borrow-apy")!
      const premiumPct = Number((loopRiskPremiumLabel(market.debt.borrowApy, market.debt.riskPremiumBps) ?? "+0").replace(/[+%]/g, ""))
      expect((parseFloat(borrowApy.value) + premiumPct).toFixed(2) + "%", market.id).toBe(row.borrowApy)
      const premium = ui.metrics.find((metric) => metric.id === "loop-risk-premium")
      expect(premium?.value ?? null, market.id).toBe(loopRiskPremiumLabel(market.debt.borrowApy, market.debt.riskPremiumBps))
      expect(premium?.tone ?? "positive", market.id).toBe("positive")
    }
  })
})
