import { describe, expect, it } from "vitest"
import { previewUtilizationPct, withBorrowPoolsPreview } from "../preview-series"

const pool = (id: string, apr: number, used?: number) => ({
  id,
  aprMin: apr,
  aprMax: apr,
  ...(used === undefined ? {} : { capacityFilledPct: used }),
  tvlUsd: 6_600,
  visuals: [{ symbol: "WETH" }, { symbol: "USDC" }] as [{ symbol: string }, { symbol: string }],
  trendUp: false,
})
const days = (count: number) => async () => ({
  points: Array.from({ length: count + 1 }, (_, index) => ({
    t: new Date(Date.UTC(2026, 11, 1 + index)).toISOString().slice(0, 10),
    v: index,
  })),
})

// Preview (M34): Borrow list and Trending cards on a new chain.
describe("withBorrowPoolsPreview", () => {
  it("gives a young pool with no fees its pair's configured Fee APR, a line ending at it and a preview utilization", async () => {
    const [row] = await withBorrowPoolsPreview([pool("weth-usdc", 0)], days(3))
    expect(row).toMatchObject({ preview: true, previewFeeApr: true, aprMin: row!.aprMax, trendUp: true, tvlUsd: 6_600 })
    expect(row!.aprMin).toBeCloseTo(29.6, 9)
    expect(row!.trendValues!.at(-1)).toBeCloseTo(29.6, 9)
    expect(row!.capacityFilledPct).toBe(previewUtilizationPct("weth-usdc"))
  })

  it("keeps every figure the chain already has", async () => {
    const earning = pool("weth-usdc", 4.2, 12)
    expect(await withBorrowPoolsPreview([earning], days(3))).toEqual([earning])
    const [idle] = await withBorrowPoolsPreview([pool("weth-usdc", 4.2)], days(3))
    expect(idle).toMatchObject({ aprMin: 4.2, preview: true, capacityFilledPct: previewUtilizationPct("weth-usdc") })
    expect(idle!.previewFeeApr).toBeUndefined()
  })

  it("leaves a pool with 14 days of history, or one whose history cannot be read, as it is", async () => {
    const rows = [pool("weth-usdc", 0)]
    expect(await withBorrowPoolsPreview(rows, days(14))).toEqual(rows)
    expect(await withBorrowPoolsPreview(rows, async () => Promise.reject(new Error("offline")))).toEqual(rows)
  })
})
