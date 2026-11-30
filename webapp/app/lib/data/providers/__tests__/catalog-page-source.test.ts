import { describe, expect, it, vi } from "vitest"
import { createMarketPageSource } from "../catalog-page-source"

function sourceFor(walletId = "guest-wallet") {
  const fetchSnapshots = vi.fn(async () => [1])
  const readPageData = vi.fn((rows: number[], wallet: string) => ({ rows, wallet }))
  const source = createMarketPageSource({
    product: "borrow",
    walletId,
    buildEmptyState: () => [] as number[],
    fetchSnapshots,
    mergeSnapshots: (_state, rows) => [...rows],
    readPageData,
  })
  return { source, fetchSnapshots, readPageData }
}

describe("public catalog requests", () => {
  it("shares concurrent work and refreshes after the batch settles", async () => {
    const { source, fetchSnapshots, readPageData } = sourceFor()
    const pages = await Promise.all(Array.from({ length: 100 }, () => source.getPageData()))
    expect(fetchSnapshots).toHaveBeenCalledTimes(1)
    expect(readPageData).toHaveBeenCalledTimes(1)
    expect(pages.every((page) => page.data.rows[0] === 1)).toBe(true)
    fetchSnapshots.mockResolvedValueOnce([2])
    expect((await source.getPageData()).data.rows).toEqual([2])
    expect(fetchSnapshots).toHaveBeenCalledTimes(2)
  })

  it("retries a failed batch without keeping its failure", async () => {
    const { source, fetchSnapshots } = sourceFor()
    fetchSnapshots.mockRejectedValueOnce(new Error("catalog unavailable"))
    const results = await Promise.allSettled([source.getPageData(), source.getPageData()])
    expect(results.map((result) => result.status)).toEqual(["rejected", "rejected"])
    expect((await source.getPageData()).data.rows).toEqual([1])
    expect(fetchSnapshots).toHaveBeenCalledTimes(2)
  })

  it("keeps separate source identities independent", async () => {
    const alice = sourceFor("alice")
    const bob = sourceFor("bob")
    const pages = await Promise.all([alice.source.getPageData(), bob.source.getPageData()])
    expect(pages.map((page) => page.data.wallet)).toEqual(["alice", "bob"])
    expect(alice.fetchSnapshots).toHaveBeenCalledTimes(1)
    expect(bob.fetchSnapshots).toHaveBeenCalledTimes(1)
  })
})
