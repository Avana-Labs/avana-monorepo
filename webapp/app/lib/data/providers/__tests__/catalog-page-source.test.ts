import { beforeEach, describe, expect, it, vi } from "vitest"

// The network of the request being served, as `readScopeKey` reads it from the tab's cookie.
const request = vi.hoisted(() => ({ scope: "ethereum-sepolia" }))
vi.mock("@/app/lib/convex/server-client", () => ({ readScopeKey: async () => request.scope }))

import { createMarketPageSource } from "../catalog-page-source"

beforeEach(() => {
  request.scope = "ethereum-sepolia"
})

describe("public catalog requests", () => {
  it("never serves one network's markets to a request from another network arriving at the same time", async () => {
    // Each read answers with the markets of the request that started it.
    const fetchSnapshots = vi.fn(async () => {
      const network = request.scope
      await new Promise((resolve) => setTimeout(resolve, 5))
      return [network]
    })
    const source = createMarketPageSource({
      product: "borrow",
      buildEmptyState: () => [] as string[],
      fetchSnapshots,
      mergeSnapshots: (_state, rows) => [...rows],
      readPageData: (rows: string[]) => ({ rows }),
    })
    request.scope = "sandbox"
    const sandbox = source.getPageData()
    const sandboxToo = source.getPageData()
    // Let the Sandbox request start its read before the Sepolia request arrives.
    await Promise.resolve()
    request.scope = "ethereum-sepolia"
    const sepolia = source.getPageData()
    expect((await sandbox).data.rows).toEqual(["sandbox"])
    expect((await sandboxToo).data.rows).toEqual(["sandbox"])
    expect((await sepolia).data.rows).toEqual(["ethereum-sepolia"])
    expect(fetchSnapshots).toHaveBeenCalledTimes(2)
  })
})
