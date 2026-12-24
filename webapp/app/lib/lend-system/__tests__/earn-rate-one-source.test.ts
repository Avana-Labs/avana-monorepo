import { afterEach, describe, expect, it } from "vitest"
import { riskPremiumLabel } from "@/app/lib/borrow-market-rows"
import { formatApy } from "@/app/lib/format"
import { depositApyFigures } from "@/app/lib/lend-system/earn-apy"
import { emptyLendSystemState, mergeConvexLendSnapshots, type LendConvexSnapshot } from "@/app/lib/lend-system/market-hydration"
import { lendRatesOf, withLendRates } from "@/app/lib/lend-system/own-deposits"
import { buildLendPageData } from "@/app/lib/lend-system/read-model"
import { resolveSnapshotQuery, setSnapshotLedgerDeltas } from "@sandbox/app/lib/sandbox-data/snapshot-resolver"
import { buildLendCatalogMarketsRecord } from "@sandbox/app/lib/lend-system/catalog"
import { mergeConvexLendSnapshots as mergeSandboxLendSnapshots } from "@sandbox/app/lib/lend-system/market-hydration"

// X54: Portfolio's Earn tab read rETH 1.60% +0.25% while the Earn list and its page read 1.51% +0.24%. Not a moment in
// time: the list was the server's fixed snapshot (no visitor), Portfolio the tab's, which the visitor's own actions move
// (N3, `hub-spoke-ledger`). Both now print `earnMarketApyFigures` of the tab's market row.

type Row = { scope?: string; slug?: string; supplyApyPct?: number; riskPremiumApyPct?: number }
const WALLET = "0x0000000000000000000000000000000000000a11"

async function marketList(deltas: Map<string, { borrowedDeltaUsd: number; suppliedDeltaUsd: number }>): Promise<Row[]> {
  setSnapshotLedgerDeltas(deltas)
  return (await resolveSnapshotQuery("markets:listMarketSnapshots")) as Row[]
}

/** Every Earn row the list prints: market id → its headline and green "+X%". */
function listFigures(page: ReturnType<typeof buildLendPageData>) {
  const out = new Map<string, { apy: string; premium: string | null }>()
  for (const group of page.assetGroups) {
    for (const plain of group.rows) {
      const row = plain as { marketId?: string; supplyApyLabel?: string; riskPremiumApyPct?: number }
      if (row.marketId && row.supplyApyLabel) out.set(row.marketId, { apy: row.supplyApyLabel, premium: riskPremiumLabel(row.riskPremiumApyPct) })
    }
  }
  return out
}

afterEach(() => {
  setSnapshotLedgerDeltas(new Map())
})

describe("Portfolio's Earn tab and the Earn list read one rate (X54)", () => {
  it("for every Earn market, rETH included, after the visitor's own actions moved rETH's Hub", async () => {
    // What the server renders: the fixed snapshot, no visitor.
    const served = await marketList(new Map())
    const lendSlugs = served.filter((row) => row.scope === "lend").map((row) => row.slug!)
    expect(lendSlugs).toContain("reth")
    // In the tab, the visitor withdrew rETH and borrowed it elsewhere: its Hub's usage, so its rate, went up.
    const tab = await marketList(new Map([["reth", { borrowedDeltaUsd: 150_000, suppliedDeltaUsd: -400_000 }]]))
    const servedReth = served.find((row) => row.scope === "lend" && row.slug === "reth")!
    const tabReth = tab.find((row) => row.scope === "lend" && row.slug === "reth")!
    expect(tabReth.supplyApyPct).toBeGreaterThan(servedReth.supplyApyPct!)

    // The Earn list: the server's page, then the tab's own rates on it (lend-client.tsx).
    const page = buildLendPageData("guest-wallet", mergeConvexLendSnapshots(emptyLendSystemState("guest-wallet"), served as LendConvexSnapshot[]))
    const before = listFigures(page)
    const list = listFigures(withLendRates(page, lendRatesOf(tab)))

    // Portfolio: the tab's Lend session, hydrated from the same list (convex-market-snapshot-hydrators.tsx).
    const start = { now: 0, markets: buildLendCatalogMarketsRecord(), positions: {}, walletBalances: { [WALLET]: {} }, transactions: [] }
    const session = mergeSandboxLendSnapshots(start, tab as never)
    let compared = 0
    for (const [marketId, shown] of list) {
      const market = session.markets[marketId]
      if (!market) continue
      const rate = depositApyFigures(market, market.supplyApy * 100)
      expect({ marketId, apy: formatApy(rate.baseApyPct), premium: riskPremiumLabel(rate.premiumApyPct) }).toEqual({ marketId, ...shown })
      compared += 1
    }
    expect(compared).toBeGreaterThanOrEqual(9)
    expect(session.markets.reth).toBeDefined()
    // Without the tab's rates, the list's rETH was the other figure: the row QA found.
    expect(before.get("reth")).not.toEqual(list.get("reth"))
  })

  it("with no action of the visitor's, the tab's rates are the served ones: nothing moves", async () => {
    const served = await marketList(new Map())
    const page = buildLendPageData("guest-wallet", mergeConvexLendSnapshots(emptyLendSystemState("guest-wallet"), served as LendConvexSnapshot[]))
    expect(listFigures(withLendRates(page, lendRatesOf(served)))).toEqual(listFigures(page))
  })
})
