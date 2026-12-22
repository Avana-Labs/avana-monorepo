/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from "vitest"
import { resolveSnapshotQuery } from "@sandbox/app/lib/sandbox-data/snapshot-resolver"
import { depositCapacityUsd } from "@sandbox/app/lib/sandbox-data/risk-module"
import { liquidationBonusRange } from "@sandbox/app/lib/borrow-detail/risk-parameters"
import { SOLANA_CHAIN_ID } from "@/app/lib/chains"

/** Sandbox market data tells one story: the same figure reads the same on every section that shows it. */

const CAPACITIES = ["Deposit capacity", "Borrow capacity"]

function latestChange(changelog: any[], parameter: string) {
  return changelog
    .filter((entry) => entry.parameter === parameter)
    .sort((a, b) => (a.date < b.date ? 1 : -1))[0]
}

describe("Sandbox snapshot", () => {
  it.each(["uni-v3-bluechip-wbtc-usdc", "bal-stable-gho-usdc", "aero-concentrated-stocks-usdc-aaplc"])(
    "Governance Activity's current capacities on %s equal its Protocol Parameters",
    async (slug) => {
      const risk = await resolveSnapshotQuery("borrow/riskParameters:getRiskParameters", { slug })
      const content = await resolveSnapshotQuery("borrow/content:getContent", { slug })
      const params = Object.fromEntries((risk.parameters as any[]).map((row) => [row.label, row.value]))
      for (const label of CAPACITIES) {
        expect(latestChange(content.changelog, label)?.current).toBe(params[label])
      }
    },
  )

  it("names GHO, ETH and AAVE as the app does", async () => {
    const rows = (await resolveSnapshotQuery("markets:listLendMarketSnapshots", {})) as any[]
    const nameOf = (slug: string) => rows.find((row) => row.slug === slug)?.name
    expect(nameOf("gho")).toBe("GHO")
    expect(nameOf("eth")).toBe("Ether")
    expect(nameOf("aave")).toBe("Aave Token")
  })

  it.each(["uni-v3-bluechip-wbtc-usdc", "bal-stable-gho-usdc"])(
    "the pool page's Key Statistics on %s agree with the Borrow table and the Protocol Parameters",
    async (slug) => {
      const detail = await resolveSnapshotQuery("detailHydration:getBorrowPoolDetail", { slug })
      const rows = (await resolveSnapshotQuery("markets:listBorrowMarketSnapshots", {})) as any[]
      const row = rows.find((entry) => entry.slug === slug)
      const stats = detail.keyStats
      const capacity = depositCapacityUsd(detail.riskParameters)!
      // One fee APR per market: the table and the Trending cards read `supplyApyPct`.
      expect(stats.feeApr24hPct).toBe(row.supplyApyPct)
      expect(stats.pledgedUsd).toBe(row.tvlUsd)
      expect(stats.poolTvlUsd).toBeGreaterThanOrEqual(stats.pledgedUsd)
      expect(stats.poolTvlUsd).toBeLessThan(stats.pledgedUsd * 2)
      // Deposit capacity used = Total Pledged ÷ Deposit capacity.
      expect(stats.capacityUsedPct).toBeCloseTo((row.tvlUsd / capacity) * 100, 6)
      const risk = await resolveSnapshotQuery("borrow/riskAssessment:getRisk", { slug })
      const capacityRow = (risk.factors as any[]).find((entry) => entry.id === "capacityUsed")
      expect(capacityRow.value).toBe(`${stats.capacityUsedPct.toFixed(stats.capacityUsedPct >= 10 ? 1 : 2)}%`)
    },
  )

  it("reads WBTC/USDC's deposit capacity used as $110.6M of $781.0M", async () => {
    const detail = await resolveSnapshotQuery("detailHydration:getBorrowPoolDetail", { slug: "uni-v3-bluechip-wbtc-usdc" })
    expect(detail.keyStats.capacityUsedPct).toBeCloseTo((110_578_736 / 781_000_000) * 100, 6)
  })

  it("shows the liquidation bonus as a range topped by the Governance value", async () => {
    const risk = await resolveSnapshotQuery("borrow/riskParameters:getRiskParameters", { slug: "bal-stable-gho-usdc" })
    const bonus = (risk.parameters as any[]).find((row) => row.id === "liquidationPenalty")
    const content = await resolveSnapshotQuery("borrow/content:getContent", { slug: "bal-stable-gho-usdc" })
    const governance = latestChange(content.changelog, "Liquidation penalty")?.current
    expect(bonus.label).toBe("Liquidation bonus")
    expect(bonus.value.endsWith(`– ${governance}`)).toBe(true)
    expect(liquidationBonusRange(5)).toBe("2.50% – 5.00%")
  })

  it("puts the Aerodrome markets on Base and the Solana DEX markets on Solana", async () => {
    const rows = (await resolveSnapshotQuery("markets:listBorrowMarketSnapshots", {})) as any[]
    const aero = rows.filter((row) => row.slug.startsWith("aero-"))
    expect(aero.length).toBeGreaterThan(0)
    expect(aero.every((row) => row.chainId === 8453)).toBe(true)
    expect(rows.find((row) => row.slug === "raydium-clmm-sol-usdc")?.chainId).toBe(SOLANA_CHAIN_ID)
    const addresses = (await resolveSnapshotQuery("contractAddresses:listPoolAddresses", {
      poolSlug: "aero-slipstream-bluechip-weth-usdc",
    })) as any[]
    expect(addresses.every((entry) => entry.chain === "Base" && entry.href.startsWith("https://basescan.org/"))).toBe(true)
  })
})
