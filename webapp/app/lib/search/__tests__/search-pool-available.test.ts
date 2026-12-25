/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/network-mode/server", () => ({ isSandboxRequest: async () => true }))
// No pool-detail report: the bands read the listing and the Borrow rows only, as the Sandbox serves them.
vi.mock("@/app/lib/convex/server-client", () => ({ publicConvexClient: () => null }))
vi.mock("@/app/lib/data/providers/borrow", () => ({ fetchBorrowPage: async () => null }))

import { isSnapshotPath, resolveSnapshotQuery } from "@sandbox/app/lib/sandbox-data/snapshot-resolver"
import { SANDBOX_TRANSLATIONS } from "@/app/lib/sandbox-mode/translations"
import type { CollateralMarketDoc } from "@/app/lib/detail-page/collateral-bands"
import {
  collateralBandFigures,
  fetchCollateralBands,
  pairAvailableToBorrowUsd,
} from "@/app/lib/detail-page/collateral-bands-server"
import { emptyBorrowSystemState, mergeConvexMarketSnapshots } from "@/app/lib/borrow-system/market-hydration"
import { buildBorrowPageData } from "@/app/lib/borrow-system/read-model"

/** Search quotes a pair's "available" as its page's Collateral section adds up to: every range of every fee tier. */

const SLUG = "uni-v3-bluechip-weth-usdt"
const ctx = {
  hasEngine: false,
  read: (path: string, args: Record<string, unknown> = {}) =>
    isSnapshotPath(path) ? resolveSnapshotQuery(path, args as any) : Promise.resolve(null),
}

describe("search's pool availability", () => {
  it("is the Available to borrow of all the pool page's ranges, not the pool row's figure", async () => {
    const rows = (await resolveSnapshotQuery("markets:listBorrowMarketSnapshots", {})) as any[]
    const docs = (await SANDBOX_TRANSLATIONS["collateralMarkets:list"]!({}, ctx)) as CollateralMarketDoc[]
    const borrow = buildBorrowPageData(mergeConvexMarketSnapshots(emptyBorrowSystemState("guest-wallet"), rows), "guest-wallet")
    const bands = await fetchCollateralBands(SLUG, { docs, borrow: borrow as any })
    const page = bands.reduce((sum, band) => sum + (band.capacityRemainingUsd ?? 0), 0)
    expect(bands.length).toBeGreaterThan(1)
    // Each range counts its own pledges, never its pool's again.
    expect(new Set(bands.map((band) => band.tvlUsd)).size).toBe(bands.length)
    expect(page).toBeGreaterThan(0)
    const search = pairAvailableToBorrowUsd(SLUG, docs, collateralBandFigures(borrow.poolCatalog, docs, true))
    expect(search).toBeCloseTo(page, 6)
    // The row's own figure (pledged less borrowed) read far above the page's.
    const row = borrow.poolCatalog.find((pool) => pool.id === SLUG)!
    expect(row.availableUsd).toBeGreaterThan(search!)
  })

  it("is unknown for a market the listing does not have", () => {
    expect(pairAvailableToBorrowUsd("no-such-pool", [], () => null)).toBeNull()
  })
})
