/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from "vitest"

const request = vi.hoisted(() => ({ sandbox: true }))
vi.mock("@/app/lib/network-mode/server", () => ({ isSandboxRequest: async () => request.sandbox }))
// No pool-detail report: the bands read the listing and the Borrow rows only, as the Sandbox serves them.
vi.mock("@/app/lib/convex/server-client", () => ({ publicConvexClient: () => null }))
// The page hands the loader its Borrow data (below), so the live reader is never called.
vi.mock("@/app/lib/data/providers/borrow", () => ({ fetchBorrowPage: async () => null }))

import { isSnapshotPath, resolveSnapshotQuery } from "@sandbox/app/lib/sandbox-data/snapshot-resolver"
import { SANDBOX_TRANSLATIONS } from "@/app/lib/sandbox-mode/translations"
import type { CollateralMarketDoc } from "@/app/lib/detail-page/collateral-bands"
import { fetchCollateralBands } from "@/app/lib/detail-page/collateral-bands-server"
import { emptyBorrowSystemState, mergeConvexMarketSnapshots } from "@/app/lib/borrow-system/market-hydration"
import { buildBorrowPageData } from "@/app/lib/borrow-system/read-model"

/** The Collateral bands section of a Sandbox Borrow pool: both bands show what is borrowed and what is left. */

const SLUG = "uni-v3-bluechip-weth-usdt"
const ctx = {
  hasEngine: false,
  read: (path: string, args: Record<string, unknown> = {}) =>
    isSnapshotPath(path) ? resolveSnapshotQuery(path, args as any) : Promise.resolve(null),
}

async function sandboxPage() {
  const rows = (await resolveSnapshotQuery("markets:listBorrowMarketSnapshots", {})) as any[]
  const docs = (await SANDBOX_TRANSLATIONS["collateralMarkets:list"]!({}, ctx)) as CollateralMarketDoc[]
  // The Borrow page's rows as the server builds them from the same snapshot: one row per pool.
  const borrow = buildBorrowPageData(mergeConvexMarketSnapshots(emptyBorrowSystemState("guest-wallet"), rows), "guest-wallet")
  return { row: rows.find((entry) => entry.slug === SLUG), docs, borrow }
}

beforeEach(() => {
  request.sandbox = true
})

describe("Sandbox collateral bands", () => {
  it("gives the Custom band its borrowed amount and borrow room from the pool's own figures", async () => {
    const { row, docs, borrow } = await sandboxPage()
    const [full, custom] = await fetchCollateralBands(SLUG, { docs, borrow: borrow as any })
    expect(custom!.kind).toBe("custom")
    expect(custom!.capacityUsedUsd).not.toBeNull()
    expect(custom!.capacityRemainingUsd).not.toBeNull()
    // The bands split the pool's debt as they split its TVL: together they back all of it.
    expect(full!.capacityUsedUsd! + custom!.capacityUsedUsd!).toBeCloseTo(row.borrowedUsd, 0)
    expect(custom!.capacityUsedUsd! / custom!.tvlUsd!).toBeCloseTo(row.borrowedUsd / row.tvlUsd, 9)
    // 41% of the pool is borrowed and the Custom band lends up to 73.5%: room is left.
    expect(custom!.capacityRemainingUsd!).toBeCloseTo(custom!.tvlUsd! * custom!.ltv - custom!.capacityUsedUsd!, 2)
    expect(custom!.capacityRemainingUsd!).toBeGreaterThan(0)
  })

  it("leaves a chain's band without a Borrow row of its own unfilled", async () => {
    request.sandbox = false
    const { docs, borrow } = await sandboxPage()
    const [full, custom] = await fetchCollateralBands(SLUG, { docs, borrow: borrow as any })
    expect(full!.capacityUsedUsd).not.toBeNull()
    expect(custom!.capacityUsedUsd).toBeNull()
    expect(custom!.capacityRemainingUsd).toBeNull()
  })
})
