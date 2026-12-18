import { describe, expect, it } from "vitest"
import { POOL_KEY_STAT_IDS, buildPoolKeyStatistics, poolPageKeyStatistics } from "../pool-key-stats"

const source = {
  poolTvlUsd: 2_400_000,
  feeApr24hPct: 12.345,
  pledgedUsd: 850_000,
  borrowedUsd: 310_000,
  capacityUsedPct: 42.5,
  uncapped: false,
}

describe("Borrow pool Key Statistics", () => {
  it("lists the six approved stats in order, each with a tooltip after the price", () => {
    const stats = buildPoolKeyStatistics({ id: "price", label: "Price", value: "1.0001 USDC" }, source)
    expect(stats.map((s) => s.id)).toEqual([...POOL_KEY_STAT_IDS])
    expect(stats.map((s) => s.label)).toEqual([
      "Price",
      "Total Liquidity",
      "Fee APR (24h)",
      "Total Pledged",
      "Total Borrowed",
      "Deposit capacity used",
    ])
    expect(stats.slice(1).every((s) => Boolean(s.tooltip))).toBe(true)
    expect(stats.map((s) => s.value)).toEqual(["1.0001 USDC", "$2.4M", "12.35%", "$850.0K", "$310.0K", "42.50%"])
    expect(stats[5].progressPct).toBe(42.5)
  })

  it("shows No cap for an uncapped market, without a bar", () => {
    const capacity = buildPoolKeyStatistics(undefined, { ...source, capacityUsedPct: null, uncapped: true })[5]
    expect(capacity).toMatchObject({ value: "No cap", translateValue: true })
    expect(capacity.progressPct).toBeUndefined()
  })

  it("shows — only for a figure without data, and 0 % fee APR as a value", () => {
    const stats = buildPoolKeyStatistics(undefined, { ...source, poolTvlUsd: null, feeApr24hPct: 0, capacityUsedPct: null })
    expect(stats[0].value).toBe("—")
    expect(stats[1].value).toBe("—")
    expect(stats[2].value).toBe("0.00%")
    expect(stats[5].value).toBe("—")
    expect(buildPoolKeyStatistics(undefined, null).slice(1).map((s) => s.value)).toEqual(["—", "—", "—", "—", "—"])
  })

  it("shows a pledge far below a large cap as <0.01%, not 0.00%", () => {
    expect(buildPoolKeyStatistics(undefined, { ...source, capacityUsedPct: 0.0009 })[5].value).toBe("<0.01%")
    expect(buildPoolKeyStatistics(undefined, { ...source, capacityUsedPct: 0 })[5].value).toBe("0.00%")
  })

  it("caps the progress bar at 100 %", () => {
    expect(buildPoolKeyStatistics(undefined, { ...source, capacityUsedPct: 130 })[5].progressPct).toBe(100)
  })

  it("on the page: no price, Total Pledged and Borrowed at the chart's latest values, Borrow capacity last", () => {
    const stats = poolPageKeyStatistics(buildPoolKeyStatistics(undefined, source), {
      pledgedUsd: 900_000,
      borrowedUsd: 320_000,
      borrowCapacity: "$5.0M",
    })
    expect(stats.map((s) => s.id)).toEqual([
      "poolTvl",
      "feeApr24h",
      "totalPledged",
      "totalBorrowed",
      "capacityUsed",
      "borrowCapacity",
    ])
    expect(stats.find((s) => s.id === "totalPledged")?.value).toBe("$900.0K")
    expect(stats.find((s) => s.id === "totalBorrowed")?.value).toBe("$320.0K")
    // SQ12: the governance cap is named a cap and explained, since it can exceed Total Pledged ($564M vs $108.8M).
    const cap = stats.find((s) => s.id === "borrowCapacity")
    expect(cap?.label).toBe("Borrow cap")
    expect(cap?.value).toBe("$5.0M")
    expect(cap?.tooltip).toMatch(/ceiling.*exceed Total Pledged/)
    expect(poolPageKeyStatistics(buildPoolKeyStatistics(undefined, source), { borrowCapacity: "—" }).map((s) => s.id)).not.toContain(
      "borrowCapacity",
    )
  })

  // Preview (M34): a new chain's pool shows the list's preview Fee APR, marked; a real figure is left alone.
  it("on the page: the preview Fee APR replaces the 24h figure and is marked", () => {
    const stats = poolPageKeyStatistics(buildPoolKeyStatistics(undefined, { ...source, feeApr24hPct: 0 }), { previewFeeAprPct: 8 })
    expect(stats.find((s) => s.id === "feeApr24h")).toMatchObject({ value: "8.00%", preview: true })
    expect(stats.filter((s) => s.preview).map((s) => s.id)).toEqual(["feeApr24h"])
    const real = poolPageKeyStatistics(buildPoolKeyStatistics(undefined, source), { previewFeeAprPct: null })
    expect(real.find((s) => s.id === "feeApr24h")).toMatchObject({ value: "12.35%" })
    expect(real.some((s) => s.preview)).toBe(false)
  })
})

describe("poolPageKeyStatistics chart override", () => {
  it("keeps Convex's Total Borrowed when the chart's last point is $0", async () => {
    const { poolPageKeyStatistics } = await import("../pool-key-stats")
    const stats = poolPageKeyStatistics([{ id: "totalBorrowed", label: "Total Borrowed", value: "$49.99" }], { borrowedUsd: 0 })
    expect(stats[0]?.value).toBe("$49.99")
  })
})
