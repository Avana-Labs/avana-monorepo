import { describe, expect, it } from "vitest"
import { BORROW_MARKET_OPTIONS, borrowMarketForSpoke } from "@/app/lib/markets/filters"
import { BORROW_DEX_CHAIN, BORROW_DEXES, BORROW_SPOKES, type BorrowChain } from "@sandbox/app/lib/borrow-sim"
import { buildBorrowCatalogBaselineState } from "@sandbox/app/lib/borrow-system/mock"
import seed from "@sandbox/app/lib/sandbox-data/engine-seed.json"

/**
 * Keeps the Sandbox to Avana's own venues and Hubs (C3): Josue found an Aerodrome group under the Ethereum Hub and a
 * placeholder letter for Balancer's logo.
 */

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
    const markets = (seed as { markets: Array<{ scope: string; slug: string; spokeId?: string; chainId?: number }> }).markets
    for (const market of markets.filter((entry) => entry.scope === "pool" || entry.scope === "asset")) {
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
