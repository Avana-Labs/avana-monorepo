/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from "vitest"
import { resolveSnapshotQuery } from "@sandbox/app/lib/sandbox-data/snapshot-resolver"
import { buildLedger, hubSlugOf, MIN_HUB_COVER } from "@sandbox/app/lib/sandbox-data/hub-spoke-ledger"
import globals from "@sandbox/app/lib/sandbox-data/snapshot/globals.json"
import { aaveCurveOf, curveSupplyApyPct } from "@/app/lib/rates/aave-reference"
import { MULTIPLY_MARKET_CATALOG } from "@sandbox/app/lib/multiply-system/catalog"

/** The Sandbox Hub (Earn) and its Spokes (Borrow) tell one story: Spokes borrow what the Hub lends. */

async function listRows() {
  return (await resolveSnapshotQuery("markets:listMarketSnapshots", {})) as any[]
}

describe("Sandbox Earn capacities", () => {
  it("ends each capacity's Governance Activity on the figure its Protocol Parameters show, on every Earn market", async () => {
    const usd = (label: unknown) => {
      const match = String(label ?? "").replace(/[$,\s]/g, "").match(/^(\d+(?:\.\d+)?)([KMB])?$/i)
      return match ? Number(match[1]) * ({ K: 1e3, M: 1e6, B: 1e9 }[(match[2] ?? "").toUpperCase() as "K"] ?? 1) : null
    }
    const names: Record<string, string> = { depositCapacity: "Deposit capacity", borrowCapacity: "Borrow capacity" }
    const lend = (await listRows()).filter((row) => row.scope === "lend")
    let checked = 0
    for (const row of lend) {
      const detail = await resolveSnapshotQuery("detailHydration:getLendDetail", { slug: row.slug })
      const content = await resolveSnapshotQuery("lend.content:getContent", { slug: row.slug })
      for (const changelog of [detail?.content?.changelog, content?.changelog]) {
        for (const [id, parameter] of Object.entries(names)) {
          const shown = usd(detail?.riskParameters?.parameters?.find((p: any) => p?.id === id)?.value)
          const latest = (changelog ?? [])
            .filter((entry: any) => entry?.parameter === parameter)
            .sort((a: any, b: any) => (a.date < b.date ? 1 : -1))[0]
          if (shown == null || !latest) continue
          checked += 1
          expect(usd(latest.current), `${row.slug} ${parameter}`).toBeCloseTo(shown, -4)
        }
      }
    }
    expect(checked).toBeGreaterThan(0)
  }, 60_000)
})

describe("Sandbox Hub / Spoke ledger", () => {
  it("lends every borrowable asset from an Earn market, the Spokes' borrows adding up to the Hub's", async () => {
    const rows = await listRows()
    const lend = new Map(rows.filter((row) => row.scope === "lend").map((row) => [row.slug, row]))
    const spokes = rows.filter((row) => row.scope === "asset")
    const byHub = new Map<string, { borrowed: number; available: number }>()
    // The Hub also lends to the Loop Spokes (Josue, 22 Dec): their debt counts toward its borrowed figure.
    const allocations = await Promise.all(
      [...lend.keys()].map(async (slug) => [slug, await resolveSnapshotQuery("hubAssets:allocationBySlug", { slug })] as const),
    )
    for (const [slug, allocation] of allocations) {
      const loopRows = ((allocation as any)?.rows ?? []).filter((row: any) => row.loop)
      if (loopRows.length === 0) continue
      const loopBorrowed = loopRows.reduce((total: number, row: any) => total + row.owedUsd, 0)
      const loopAvailable = loopRows.reduce((total: number, row: any) => total + row.headroomUsd, 0)
      byHub.set(slug, { borrowed: loopBorrowed, available: loopAvailable })
    }
    for (const row of spokes) {
      const hub = hubSlugOf(row.symbol)
      expect(lend.has(hub), `${row.slug} draws on ${hub}`).toBe(true)
      // Solana's Spokes are priced at the token's rate but lend from no Ethereum Hub (22 Dec QA).
      if (row.chainId === 101) continue
      const sum = byHub.get(hub) ?? { borrowed: 0, available: 0 }
      byHub.set(hub, { borrowed: sum.borrowed + row.borrowedUsd, available: sum.available + row.availableUsd })
    }
    for (const [hub, sum] of byHub) {
      const market = lend.get(hub)
      expect(Math.abs(sum.borrowed - market.borrowedUsd), hub).toBeLessThanOrEqual(spokes.length)
      expect(sum.available, hub).toBeLessThanOrEqual(market.availableUsd + spokes.length)
    }
  })

  it("gives every Earn market with borrows a Spoke distribution whose borrowed adds up to the Hub's (BAL, TSLA)", async () => {
    const lend = (await listRows()).filter((row) => row.scope === "lend" && row.borrowedUsd > 0)
    expect(lend.some((row) => row.slug === "bal")).toBe(true)
    for (const row of lend) {
      const allocation = (await resolveSnapshotQuery("hubAssets:allocationBySlug", { slug: row.slug })) as any
      const borrowers = (allocation?.rows ?? []).filter((entry: any) => entry.kind !== "umbrella")
      expect(borrowers.length, row.slug).toBeGreaterThan(0)
      const owed = borrowers.reduce((sum: number, entry: any) => sum + entry.owedUsd, 0)
      expect(Math.abs(owed - row.borrowedUsd), row.slug).toBeLessThanOrEqual(borrowers.length + 1)
      const room = borrowers.reduce((sum: number, entry: any) => sum + entry.headroomUsd, 0)
      expect(room, row.slug).toBeLessThanOrEqual(allocation.idleUsd + borrowers.length + 1)
    }
  }, 60_000)

  it("never lists a Solana Spoke under an Ethereum Hub, and prices it at the token's Hub rate", async () => {
    const rows = await listRows()
    const allocation = (await resolveSnapshotQuery("hubAssets:allocationBySlug", { slug: "usdc" })) as any
    const names = (allocation?.rows ?? []).map((row: any) => String(row.name ?? row.spoke))
    for (const venue of ["Raydium", "PumpSwap", "Meteora", "Orca"]) {
      expect(names.some((name: string) => name.includes(venue)), venue).toBe(false)
    }
    const usdc = rows.find((row) => row.scope === "lend" && row.slug === "usdc")
    const solana = rows.filter((row) => row.scope === "asset" && row.chainId === 101 && row.symbol === "USDC")
    expect(solana.length).toBeGreaterThan(0)
    for (const row of solana) expect(row.borrowAprPct).toBeCloseTo(usdc.borrowAprPct, 4)
  })

  it("adds DAI and crvUSD Earn markets, served on their detail pages", async () => {
    const rows = await listRows()
    for (const slug of ["dai", "crvusd"]) {
      const row = rows.find((entry) => entry.scope === "lend" && entry.slug === slug)
      expect(row?.suppliedUsd).toBeGreaterThan(0)
      const detail = await resolveSnapshotQuery("detailHydration:getLendDetail", { slug })
      expect(detail.snapshot.slug).toBe(slug)
      expect(detail.snapshot.suppliedUsd).toBe(row.suppliedUsd)
    }
  })

  it("gives each Spoke its own GHO line", async () => {
    const gho = (await listRows()).filter((row) => row.scope === "asset" && row.symbol === "GHO")
    expect(gho.length).toBeGreaterThan(9)
    expect(new Set(gho.map((row) => row.borrowedUsd)).size).toBe(gho.length)
  })

  it("grows a Hub market too small for its Spokes to lend at least MIN_HUB_COVER of their captured demand", async () => {
    const gho = (await listRows()).find((row) => row.scope === "lend" && row.slug === "gho")
    expect(gho.borrowedUsd).toBeGreaterThan(MIN_HUB_COVER * 13_000_000 * 9)
    // At Aave's usage of GHO.
    expect((gho.borrowedUsd / gho.suppliedUsd) * 100).toBeCloseTo(aaveCurveOf("GHO").usagePct, 3)
  })

  it("runs every Hub at Aave's usage of its token: borrowed ÷ supplied", async () => {
    for (const row of (await listRows()).filter((entry) => entry.scope === "lend")) {
      expect(row.utilizationPct, row.slug).toBeCloseTo(aaveCurveOf(row.symbol).usagePct, 3)
      expect(Math.abs(row.suppliedUsd - row.borrowedUsd - row.availableUsd), row.slug).toBeLessThan(1)
    }
  })

  it("reads a Spoke line's Borrow capacity as its credit line, its APY its Hub's, the same on every section", async () => {
    const slug = "uni-v3-bluechip:usdc"
    const rows = await listRows()
    const row = rows.find((entry) => entry.slug === slug)
    const hub = rows.find((entry) => entry.scope === "lend" && entry.slug === "usdc")
    const detail = await resolveSnapshotQuery("detailHydration:getBorrowAssetDetail", { slug })
    const capacity = detail.riskParameters.parameters.find((parameter: any) => parameter.id === "borrowCapacity")
    expect(capacity.value).toBe(`$${(row.suppliedUsd / 1e6).toFixed(1)}M`)
    expect(row.borrowAprPct).toBe(hub.borrowAprPct)
    expect(detail.snapshot.borrowAprPct).toBe(row.borrowAprPct)
    expect(detail.interestRateModel.borrowAprPct).toBe(row.borrowAprPct)
    const used = detail.risk.factors.find((factor: any) => factor.id === "capacityUsed")
    // Borrowed over the Borrow capacity as Protocol Parameters write it ("$12.5M"): the line's utilization, near enough.
    expect(Math.abs(Number.parseFloat(used.value) - row.utilizationPct)).toBeLessThan(1)
  })

  it("pays a Hub's suppliers its borrowers' collateral risk premiums, weighted by what each owes (Aave V4)", async () => {
    const ledger = buildLedger((globals as any)["markets.listMarketSnapshots"])
    const usdc = ledger.hubs.get("usdc")!
    expect(usdc.premiumBps).toBeGreaterThan(1_000)
    expect(usdc.riskPremiumApyPct).toBeGreaterThan(0)
    const curve = aaveCurveOf("USDC")
    const util = (usdc.borrowedUsd / usdc.suppliedUsd) * 100
    const withRisk = curveSupplyApyPct(curve, util, usdc.borrowAprPct * (1 + usdc.premiumBps / 10_000))
    expect(usdc.supplyApyPct).toBeCloseTo(withRisk, 2)
    expect(usdc.supplyApyPct - usdc.riskPremiumApyPct).toBeCloseTo(curveSupplyApyPct(curve, util, usdc.borrowAprPct), 2)
    // The Earn list reads the same part.
    const row = (await listRows()).find((entry) => entry.scope === "lend" && entry.slug === "usdc")
    expect(row.riskPremiumApyPct).toBeCloseTo(usdc.riskPremiumApyPct, 4)
  })
})

describe("Sandbox Loop max multiple", () => {
  it("is 1 / (1 − max LTV), as on Sepolia, cut to the 0.01 step", () => {
    for (const market of MULTIPLY_MARKET_CATALOG) {
      const exact = 1 / (1 - market.risk.maxLtv)
      // 1 / (1 − 0.84) is 6.25 but reads 6.2499…9 in floating point: compare within 1e-9.
      expect(market.risk.publicMaxMultiplier).toBeLessThanOrEqual(exact + 1e-9)
      expect(exact - market.risk.publicMaxMultiplier).toBeLessThan(0.01)
      // The max multiple can be opened: its health factor (LT / max LTV) clears the market's minimum.
      expect(market.risk.liquidationThreshold / market.risk.maxLtv).toBeGreaterThan(market.risk.minHealthFactor)
    }
  })
})
