import { describe, expect, it } from "vitest"
import { BORROW_POOL_CATALOG } from "@sandbox/app/lib/borrow-sim"
import { buildMockBorrowSystemState } from "@sandbox/app/lib/borrow-system/mock"
import { mergeConvexMarketSnapshots, type ConvexMarketSnapshot } from "@sandbox/app/lib/borrow-system/market-hydration"
import { selectBorrowMarketSummaries } from "@sandbox/app/lib/borrow-system/selectors"
import { formatPoolMaxLtvPct, maxLtvPctFromCollateralFactor, shownMaxLtvPct } from "@/app/lib/borrow-market-rows"
import { normalizeGovernanceParameters } from "@/app/lib/borrow-detail/risk-parameters"
import { withRowMaxLtv } from "@/app/lib/borrow-detail/convex-detail"
import type { BorrowSystemState } from "@/app/lib/borrow-system/model/types"
import { pledgeBorrowUsd } from "@/app/portfolio-2/unpledged-pools"
import { walletLpRows } from "@/app/ask/sandbox-portfolio-snapshot"

// The Sandbox Borrow list shows Max LTV from a pool's collateral factor; the form's Max, Portfolio's "Can borrow", Ask
// AI and the detail page stop at that same figure, while liquidation stays at the engine's higher threshold.

const WALLET = "max-ltv-wallet"
const pools = [...BORROW_POOL_CATALOG].sort((a, b) => b.ltv - a.ltv)
const markets = [pools[0]!, pools[Math.floor(pools.length / 2)]!, pools[pools.length - 1]!]
const tableMaxLtv = (ltv: number) => shownMaxLtvPct(maxLtvPctFromCollateralFactor(ltv))

describe("Sandbox Max LTV", () => {
  it.each(markets.map((pool) => [pool.id, pool.ltv] as const))("%s: every Max stops at the list's Max LTV", (marketId, ltv) => {
    const state = buildMockBorrowSystemState(WALLET) as unknown as BorrowSystemState
    const shown = tableMaxLtv(ltv)
    const exact = maxLtvPctFromCollateralFactor(ltv)
    for (const wallet of [WALLET, "fresh-wallet"]) {
      const pct = (pledgeBorrowUsd(state, wallet, marketId, 10_000)! / 10_000) * 100
      expect(pct).toBeLessThanOrEqual(exact + 1e-9)
      expect(Math.floor(pct + 1e-4)).toBe(shown)
    }
    const summary = selectBorrowMarketSummaries(buildMockBorrowSystemState(WALLET), WALLET).find((row) => row.id === marketId)!
    expect(formatPoolMaxLtvPct(summary)).toBe(`${shown}%`)
    // Liquidation still starts at the engine's threshold, above Max LTV.
    expect(summary.liquidationThresholdPct!).toBeGreaterThan(ltv)
  })

  it("keeps the list's Max LTV once the live collateral factor arrives", () => {
    const pool = markets[0]!
    const live: ConvexMarketSnapshot = {
      slug: pool.id,
      scope: "pool",
      maxLtvPct: 89.4,
      suppliedUsd: 1,
      borrowedUsd: 0,
      availableUsd: 1,
      utilizationPct: 0,
      supplyApyPct: 1,
      borrowAprPct: 1,
      tvlUsd: 1,
      volumeUsd: 0,
      feesUsd: 0,
    }
    const state = mergeConvexMarketSnapshots(buildMockBorrowSystemState(WALLET), [live]) as unknown as BorrowSystemState
    const pct = (pledgeBorrowUsd(state, "fresh-wallet", pool.id, 10_000)! / 10_000) * 100
    expect(Math.floor(pct + 1e-4)).toBe(tableMaxLtv(89.4))
    expect(walletLpRows({ ...state, accounts: { w: { ...state.accounts[WALLET]!, walletLpBalancesUsd6: { [pool.id]: 10_000_000_000n } } } }, "w")[0]?.maxLtvPct).toBe(
      tableMaxLtv(89.4),
    )
  })

  it("shows the pool row's Max LTV in Protocol Parameters, never one derived from a stored factor again", () => {
    const about = {
      title: "",
      description: "",
      history: [],
      governanceParameters: {
        parameters: [
          { id: "collateralFactor", label: "Max LTV", value: "89.00%" },
          { id: "liquidationThreshold", label: "Liquidation threshold", value: "95.00%" },
        ],
        changelog: [],
      },
    }
    const detail = withRowMaxLtv({ about } as never, { ltv: 89.1, liquidationThresholdPct: 89.1 }) as { about: typeof about }
    const maxLtv = normalizeGovernanceParameters(detail.about as never).parameters.find((parameter) => parameter.id === "maxLtv")
    expect(maxLtv?.value).toBe("81%")
  })
})
