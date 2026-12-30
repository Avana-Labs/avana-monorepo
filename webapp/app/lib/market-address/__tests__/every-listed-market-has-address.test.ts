import { describe, expect, it } from "vitest"
import { resolveSnapshotQuery } from "@sandbox/app/lib/sandbox-data/snapshot-resolver"
import { lendMarketFromSnapshot } from "@/app/lib/lend-system/market-hydration"
import { buildLendPageData } from "@/app/lib/lend-system/read-model"
import { emptyBorrowSystemState, mergeConvexMarketSnapshots } from "@/app/lib/borrow-system/market-hydration"
import { buildBorrowPageData } from "@/app/lib/borrow-system/read-model"
import { sandboxLoopMarkets } from "@/app/lib/sandbox-mode/loop-markets"
import { buildLoopPageData } from "@/app/lib/loop-system/read-model"
import { knownMarketHref, marketHref, type MarketAddressKind } from "@/app/lib/market-address/book"

const LIST_PAGES = new Set(["/earn", "/borrow", "/leverage"])

/** Each id's own address; the ids with none, which would link to their bare list page. */
function withoutAddress(kind: MarketAddressKind, ids: readonly string[]): string[] {
  return ids.filter((id) => knownMarketHref(kind, id) === null || LIST_PAGES.has(marketHref(kind, id)))
}

describe("every market a Sandbox list shows opens its own page", () => {
  it("on Earn", async () => {
    const rows = (await resolveSnapshotQuery("markets:listLendMarketSnapshots", {})) as { slug: string }[]
    const markets = rows.map((row, index) => lendMarketFromSnapshot({ ...row, scope: "lend" } as never, index + 1, Date.now()))
    const page = buildLendPageData("w", {
      now: Date.now(),
      markets: Object.fromEntries(markets.map((market) => [market.marketId, market])),
      positions: {},
      walletBalances: {},
      transactions: [],
    })
    const ids = markets.map((market) => market.marketId)
    expect(ids).toEqual(expect.arrayContaining(["dai", "crvusd"]))
    expect(page.assetGroups.flatMap((group) => group.rows).length).toBeGreaterThan(0)
    expect(withoutAddress("earn", ids)).toEqual([])
  })

  it("on Borrow, both tabs", async () => {
    const rows = (await resolveSnapshotQuery("markets:listBorrowMarketSnapshots", {})) as { scope: string; slug: string }[]
    const page = buildBorrowPageData(mergeConvexMarketSnapshots(emptyBorrowSystemState("w"), rows as never[]), "w")
    const listed = (scope: string) => rows.filter((row) => row.scope === scope).map((row) => row.slug)
    const pools = [...new Set([...listed("pool"), ...page.collateralPools.map((pool) => pool.id)])]
    const assets = [...new Set([...listed("asset"), ...page.borrowableAssets.map((asset) => asset.id)])]
    expect(pools).toContain("aero-basic-volatile-mog-weth")
    expect(pools.length).toBeGreaterThan(0)
    expect(assets.length).toBeGreaterThan(0)
    expect(withoutAddress("pool", pools)).toEqual([])
    expect(withoutAddress("asset", assets)).toEqual([])
  })

  it("on Loop", async () => {
    const snapshot = await resolveSnapshotQuery("markets:listMultiplyMarketSnapshots")
    const rows = buildLoopPageData(sandboxLoopMarkets(Array.isArray(snapshot) ? snapshot : [])).rows
    expect(rows).toHaveLength(20)
    expect(rows.filter((row) => LIST_PAGES.has(row.href))).toEqual([])
  })

  it("in the full market list the search and Trending read", async () => {
    const rows = (await resolveSnapshotQuery("markets:listMarketSnapshots", {})) as { scope: string; slug: string }[]
    const kinds: Record<string, MarketAddressKind> = { lend: "earn", asset: "asset", pool: "pool" }
    const missing = rows.flatMap((row) => {
      const kind = kinds[row.scope]
      return kind && withoutAddress(kind, [row.slug]).length > 0 ? [`${row.scope}:${row.slug}`] : []
    })
    expect(missing).toEqual([])
  })
})
