import { afterEach, describe, expect, it, vi } from "vitest"

const { query } = vi.hoisted(() => ({ query: vi.fn() }))
vi.mock("@/app/lib/convex/server-client", () => ({
  publicConvexClient: () => ({ query }),
  isNoDeploymentError: () => false,
  readScopeKey: async () => "test",
}))
vi.mock("@/app/lib/detail-page/report-server-fetch-failure", () => ({
  reportServerFetchFailure: vi.fn(),
  reportServerFetchSuccess: vi.fn(),
}))

import {
  fetchBorrowAssetDetailHydration,
  fetchBorrowPoolDetailHydration,
} from "@/app/lib/borrow-system/market-hydration-server"
import { fetchLendDetailHydration } from "@/app/lib/lend-system/market-hydration-server"

afterEach(() => vi.resetAllMocks())

describe.each([
  ["collateral", fetchBorrowPoolDetailHydration],
  ["debt", fetchBorrowAssetDetailHydration],
  ["lend", fetchLendDetailHydration],
] as const)("%s detail availability", (_, read) => {
  it("preserves an authoritative missing listing", async () => {
    query.mockResolvedValue({ snapshot: null })
    expect(await read("missing-market")).toMatchObject({ snapshot: null })
  })

  it("propagates an outage to the retry boundary", async () => {
    query.mockRejectedValue(new Error("upstream timed out"))
    await expect(read("listed-market")).rejects.toThrow("Market data is unavailable")
  })
})
