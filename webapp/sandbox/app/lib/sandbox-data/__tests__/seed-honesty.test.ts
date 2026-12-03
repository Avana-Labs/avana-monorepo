/* eslint-disable @typescript-eslint/no-explicit-any */
import { existsSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { BORROW_MARKET_OPTIONS, borrowMarketForSpoke } from "@/app/lib/markets/filters"
import { resolveNotificationIcon, REWARDS_ICON_SYMBOL } from "@/app/lib/notifications/notification-icon"
import { SWAP_ASSETS } from "@/app/lib/swap-system/catalog"
import { BORROW_DEX_CHAIN, BORROW_DEXES, BORROW_SPOKES, type BorrowChain } from "@sandbox/app/lib/borrow-sim"
import { buildBorrowCatalogBaselineState } from "@sandbox/app/lib/borrow-system/mock"
import { LEND_ASSET_GROUPS } from "@sandbox/app/lib/data/catalog/lend/asset-groups"
import { MULTIPLY_MARKET_CATALOG } from "@sandbox/app/lib/multiply-system/catalog"
import { AVANA_ASSET_SYMBOLS, isAvanaAsset, isAvanaPair, pairTokens } from "@sandbox/app/lib/sandbox-data/avana-assets"
import seed from "@sandbox/app/lib/sandbox-data/engine-seed.json"
import globals from "@sandbox/app/lib/sandbox-data/snapshot/globals.json"
import { MARKET_SNAPSHOT_LOADERS } from "@sandbox/app/lib/sandbox-data/snapshot"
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
    const appTokens = SWAP_ASSETS.filter((asset) => !asset.isLpToken).map((asset) => asset.symbol.toUpperCase())
    expect([...AVANA_ASSET_SYMBOLS].sort()).toEqual([...new Set([...appTokens, "CBBTC"])].sort())
  })

  it("lends and loops only Avana's assets, in the seed, its snapshots and the catalogs", () => {
    const g = globals as unknown as Record<string, SeedMarket[]>
    const lend = [
      ...MARKETS.filter((market) => market.scope === "lend"),
      ...g["markets.listLendMarketSnapshots"]!,
      ...g["markets.listMarketSnapshots"]!.filter((market) => market.scope === "lend"),
    ]
    const loops = [
      ...MARKETS.filter((market) => market.scope === "multiply"),
      ...g["markets.listMultiplyMarketSnapshots"]!,
      ...g["markets.listMarketSnapshots"]!.filter((market) => market.scope === "multiply"),
    ]
    for (const market of lend) expect(isAvanaAsset(market.symbol), market.slug).toBe(true)
    for (const market of loops) expect(isAvanaPair(market.name), market.slug).toBe(true)
    for (const row of LEND_ASSET_GROUPS.flatMap((group) => group.rows)) expect(isAvanaAsset(row.symbol), row.symbol).toBe(true)
    for (const market of MULTIPLY_MARKET_CATALOG) {
      expect(isAvanaAsset(market.collateralAsset.symbol), market.id).toBe(true)
      expect(isAvanaAsset(market.borrowAsset.symbol), market.id).toBe(true)
    }
    // The starter's Lend bucket takes eight markets: Avana still lists that many.
    expect(MARKETS.filter((market) => market.scope === "lend").length).toBeGreaterThanOrEqual(8)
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

  it("opens with Activity and notifications that name only Avana's assets", async () => {
    const engine = await bootEngine({ seed: seed as never, wallet: SANDBOX_WALLET })
    const bySlug = new Map(MARKETS.map((market) => [`${market.scope}:${market.slug}`, market]))
    const transactions = engine.db.dumpTables(["transactions"]).tables.transactions as any[]
    expect(transactions.length).toBeGreaterThan(0)
    for (const tx of transactions) {
      if (tx.product === "lend") expect(isAvanaAsset(bySlug.get(`lend:${tx.marketSlug}`)?.symbol ?? tx.marketSlug), tx.marketSlug).toBe(true)
      if (tx.product === "multiply") expect(isAvanaPair(bySlug.get(`multiply:${tx.marketSlug}`)?.name ?? ""), tx.marketSlug).toBe(true)
      if (tx.product === "borrow" && tx.kind === "deposit") {
        expect(isAvanaPair(bySlug.get(`pool:${tx.marketSlug}`)?.name ?? ""), tx.marketSlug).toBe(true)
      }
      if (tx.product === "borrow" && (tx.kind === "borrow" || tx.kind === "repay") && tx.assetId) {
        const debt = String(tx.assetId).slice(String(tx.assetId).lastIndexOf(":") + 1)
        expect(isAvanaAsset(debt), tx.assetId).toBe(true)
      }
      if (tx.product === "swap") {
        for (const symbol of [tx.swapInputSymbol, tx.swapOutputSymbol].filter(Boolean)) expect(isAvanaAsset(symbol), symbol).toBe(true)
      }
    }

    const notifications = (await engine.runQuery("wallet/notifications:list", { wallet: SANDBOX_WALLET, limit: 100 })) as any[]
    expect(notifications.length).toBeGreaterThan(0)
    for (const row of notifications) {
      for (const symbol of resolveNotificationIcon(row).symbols) {
        const honest = isAvanaAsset(symbol) || symbol === REWARDS_ICON_SYMBOL || venueLogos.has(symbol.toUpperCase())
        expect(honest, `${row.title}: ${row.body}`).toBe(true)
      }
      // A body naming a pair names Avana's tokens on both sides.
      const pair = row.body.split(" · ").find((segment: string) => /\S\s*\/\s*\S/.test(segment))
      if (pair && pairTokens(pair).length >= 2) expect(isAvanaPair(pair), `${row.title}: ${row.body}`).toBe(true)
    }
  }, 60_000)
})
