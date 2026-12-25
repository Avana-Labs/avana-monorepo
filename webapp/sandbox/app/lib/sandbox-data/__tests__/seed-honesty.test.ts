
import { describe, expect, it } from "vitest"
import { BORROW_DEX_CHAIN, BORROW_SPOKES, type BorrowChain } from "@sandbox/app/lib/borrow-sim"
import { LEND_ASSET_GROUPS } from "@sandbox/app/lib/data/catalog/lend/asset-groups"
import { MULTIPLY_MARKET_CATALOG } from "@sandbox/app/lib/multiply-system/catalog"
import seed from "@sandbox/app/lib/sandbox-data/engine-seed.json"
import globals from "@sandbox/app/lib/sandbox-data/snapshot/globals.json"
import { resolveSnapshotQuery } from "@sandbox/app/lib/sandbox-data/snapshot-resolver"

/**
 * Keeps the Sandbox to Avana's own assets, venues and Hubs. An Aerodrome group stood under the Ethereum
 * Hub, a placeholder letter for Balancer's logo, and TSLA, LDO, frxUSD and crvUSD/USDT in the starter wallet's
 * Activity and notifications.
 */

type SeedMarket = { scope: string; slug: string; name: string; symbol: string; spokeId?: string; chainId?: number }
const MARKETS = (seed as unknown as { markets: SeedMarket[] }).markets

/** The chain ids a Hub's markets carry in the seed; Solana uses the app's Solana sentinel. */
const CHAIN_IDS: Record<BorrowChain, number> = { Ethereum: 1, Base: 8453, Solana: 101 }

const spokeDex = (spokeId: string) => BORROW_SPOKES.find((spoke) => spoke.id === spokeId)?.dex

describe("Sandbox seed: venues", () => {

  it("puts every seeded pool and debt asset on its venue's chain: Aerodrome on Base", () => {
    for (const market of MARKETS.filter((entry) => entry.scope === "pool" || entry.scope === "asset")) {
      const dex = spokeDex(market.spokeId ?? "")
      expect(dex, `${market.slug} has an unknown Spoke`).toBeDefined()
      expect(market.chainId, market.slug).toBe(CHAIN_IDS[BORROW_DEX_CHAIN[dex!]])
    }
  })
})

describe("Sandbox seed: assets", () => {

  // Every Sandbox market stays listed; removing one needs his explicit say-so. Only the starter
  // wallet's own history keeps to Avana's assets (the starter wallet test below).
  it("keeps every Sandbox Lend market and Loop listed, in the seed, its snapshots and the catalogs", async () => {
    const g = globals as unknown as Record<string, SeedMarket[]>
    expect(MARKETS.filter((market) => market.scope === "lend").length).toBeGreaterThanOrEqual(31)
    expect(MARKETS.filter((market) => market.scope === "multiply").length).toBeGreaterThanOrEqual(20)
    const lists = await Promise.all(["Borrow", "Lend"].map((product) => resolveSnapshotQuery(`markets:list${product}MarketSnapshots`)))
    expect(lists[0].length).toBeGreaterThanOrEqual(153)
    expect(lists[1].length).toBeGreaterThanOrEqual(31)
    expect(new Set(lists[1].map((row: SeedMarket) => row.scope))).toEqual(new Set(["lend"]))
    expect(g["markets.listMultiplyMarketSnapshots"]!.length).toBeGreaterThanOrEqual(20)
    expect(LEND_ASSET_GROUPS.flatMap((group) => group.rows).length).toBeGreaterThanOrEqual(31)
    expect(MULTIPLY_MARKET_CATALOG.length).toBeGreaterThanOrEqual(20)
  })
})
