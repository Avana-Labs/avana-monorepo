/* eslint-disable @typescript-eslint/no-explicit-any */
import { existsSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { BORROW_MARKET_OPTIONS, borrowMarketForSpoke } from "@/app/lib/markets/filters"
import { resolveNotificationIcon, REWARDS_ICON_SYMBOL } from "@/app/lib/notifications/notification-icon"
import { BORROW_ASSET_SWAP_IDS, SWAP_ASSETS } from "@/app/lib/swap-system/catalog"
import { BORROW_DEX_CHAIN, BORROW_DEXES, BORROW_SPOKES, type BorrowChain } from "@sandbox/app/lib/borrow-sim"
import { buildBorrowCatalogBaselineState } from "@sandbox/app/lib/borrow-system/mock"
import { LEND_ASSET_GROUPS } from "@sandbox/app/lib/data/catalog/lend/asset-groups"
import { MULTIPLY_MARKET_CATALOG } from "@sandbox/app/lib/multiply-system/catalog"
import { AVANA_ASSET_SYMBOLS } from "@sandbox/app/lib/sandbox-data/avana-assets"
import seed from "@sandbox/app/lib/sandbox-data/engine-seed.json"
import globals from "@sandbox/app/lib/sandbox-data/snapshot/globals.json"
import { MARKET_SNAPSHOT_LOADERS } from "@sandbox/app/lib/sandbox-data/snapshot"
import { resolveSnapshotQuery } from "@sandbox/app/lib/sandbox-data/snapshot-resolver"
import { bootEngine } from "@sandbox/app/lib/sandbox-engine/runtime/boot"
import { SANDBOX_WALLET } from "@sandbox/app/lib/sandbox-runtime/client"

/**
 * Keeps the Sandbox to Avana's own assets, venues and Hubs (C3). Josue found an Aerodrome group under the Ethereum
 * Hub, a placeholder letter for Balancer's logo, and TSLA, LDO, frxUSD and crvUSD/USDT in the starter wallet's
 * Activity and notifications.
 */

type SeedMarket = { scope: string; slug: string; name: string; symbol: string; spokeId?: string; chainId?: number }
const MARKETS = (seed as unknown as { markets: SeedMarket[] }).markets

/** The chain ids a Hub's markets carry in the seed; Solana uses the app's Solana sentinel. */
const CHAIN_IDS: Record<BorrowChain, number> = { Ethereum: 1, Base: 8453, Solana: 101 }

const spokeDex = (spokeId: string) => BORROW_SPOKES.find((spoke) => spoke.id === spokeId)?.dex

describe("Sandbox seed: venues", () => {
  it("lists every Sandbox DEX in the app's venue list, with that list's real logo", () => {
    for (const dex of BORROW_DEXES) {
      const venue = borrowMarketForSpoke(dex.label)
      const option = BORROW_MARKET_OPTIONS.find((candidate) => candidate.id === venue)
      expect(option, `${dex.label} is not in the app's venue list`).toBeDefined()
      expect(option?.iconSrc, `${dex.label} has no logo`).toMatch(/^\/asset-icons\/[a-z-]+\.png$/)
      expect(dex.iconUrl).toBe(option?.iconSrc)
    }
  })

  it("puts every seeded pool and debt asset on its venue's chain: Aerodrome on Base", () => {
    for (const market of MARKETS.filter((entry) => entry.scope === "pool" || entry.scope === "asset")) {
      const dex = spokeDex(market.spokeId ?? "")
      expect(dex, `${market.slug} has an unknown Spoke`).toBeDefined()
      expect(market.chainId, market.slug).toBe(CHAIN_IDS[BORROW_DEX_CHAIN[dex!]])
    }
  })

  it("names each market's Hub by its venue's chain", () => {
    const state = buildBorrowCatalogBaselineState()
    for (const market of Object.values(state.markets)) {
      expect(market.display.chain, market.id).toBe(BORROW_DEX_CHAIN[spokeDex(market.spokeId)!])
    }
    expect(state.markets["aero-concentrated-stocks-usdc-tslac"]?.display.chain).toBe("Base")
    expect(state.markets["uni-v3-stable-usdc-usdt"]?.display.chain).toBe("Ethereum")
  })
})

describe("Sandbox seed: assets", () => {
  it("keeps Avana's asset list to the tokens the app trades, plus cbBTC", () => {
    // The tokens swap lists only because Borrow lends them (DAI, crvUSD, EURC, cbBTC) are not Avana's own.
    const appTokens = SWAP_ASSETS.filter((asset) => !asset.isLpToken && !BORROW_ASSET_SWAP_IDS.has(asset.id)).map((asset) =>
      asset.symbol.toUpperCase(),
    )
    expect([...AVANA_ASSET_SYMBOLS].sort()).toEqual([...new Set([...appTokens, "CBBTC"])].sort())
  })

  // Every Sandbox market stays listed (Josue, 3 Dec 2026); removing one needs his explicit say-so. Only the starter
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

  it("has a snapshot file behind every snapshot loader", () => {
    const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../snapshot")
    for (const key of Object.keys(MARKET_SNAPSHOT_LOADERS)) expect(existsSync(path.join(dir, `${key}.json`)), key).toBe(true)
  })
})

describe("Sandbox seed: the starter wallet", () => {
  // Venue-wide health alerts show their venue's logo, which is a venue, not an asset the wallet holds.
  const venueLogos = new Set(
    BORROW_MARKET_OPTIONS.map((option) => option.iconSrc?.match(/\/([^/]+)\.png$/)?.[1]?.toUpperCase()).filter(Boolean),
  )

  // The owner dropped the "Avana assets only" rule for starter positions (Dec 2026): a Sandbox wallet holds about half
  // of every table's markets, whatever their tokens. What stays checked: the wallet opens with history, and every
  // notification icon names a real asset, the rewards icon or a venue.
  it("opens with Activity and notifications", async () => {
    const engine = await bootEngine({ seed: seed as never, wallet: SANDBOX_WALLET })
    const transactions = engine.db.dumpTables(["transactions"]).tables.transactions as any[]
    expect(transactions.length).toBeGreaterThan(0)
    const notifications = (await engine.runQuery("wallet/notifications:list", { wallet: SANDBOX_WALLET, limit: 100 })) as any[]
    expect(notifications.length).toBeGreaterThan(0)
    for (const row of notifications) {
      for (const symbol of resolveNotificationIcon(row).symbols) {
        expect(symbol.trim().length > 0 || symbol === REWARDS_ICON_SYMBOL || venueLogos.has(symbol.toUpperCase()), row.title).toBe(true)
      }
    }
  }, 60_000)
})
