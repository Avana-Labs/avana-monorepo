import { afterEach, describe, expect, it } from "vitest"
import { resetCanonicalPrices, setCanonicalPrices } from "@/app/lib/prices/canonical"
import { PriceStatusContext, TokenPricesContext } from "@/app/lib/prices/token-prices-context"
import { canonicalPriceUsd as sandboxCanonicalPriceUsd } from "@sandbox/app/lib/prices/canonical"
import {
  PriceStatusContext as SandboxPriceStatusContext,
  TokenPricesContext as SandboxTokenPricesContext,
} from "@sandbox/app/lib/prices/token-prices-context"
import { buildLendCatalogMarketsRecord } from "@sandbox/app/lib/lend-system/catalog"
import { mergeConvexLendSnapshots, type LendConvexSnapshot } from "@sandbox/app/lib/lend-system/market-hydration"
import { simulateDeposit } from "@sandbox/app/lib/lend-engine/simulation"

// SQ9: in Sandbox the Lend and Borrow forms valued 30,000 USDC at $30,000 while the token line read $0.999693. The
// Sandbox engine read its own price store and context, which nothing in the app fed or provided, so it fell back to
// the $1 fixture. Both now read the app's live price.

const USDC = 0.999693

afterEach(() => resetCanonicalPrices())

describe("Sandbox prices come from the app's live price source", () => {
  it("shares the app's price contexts", () => {
    expect(SandboxTokenPricesContext).toBe(TokenPricesContext)
    expect(SandboxPriceStatusContext).toBe(PriceStatusContext)
  })

  it("reads the app's live canonical store before the fixture", () => {
    expect(sandboxCanonicalPriceUsd("USDC")).toBe(1)
    setCanonicalPrices({ USDC })
    expect(sandboxCanonicalPriceUsd("USDC")).toBe(USDC)
    expect(sandboxCanonicalPriceUsd("usdc")).toBe(USDC)
  })

  it("values a lend deposit at the live price the form shows", () => {
    setCanonicalPrices({ USDC })
    const markets = buildLendCatalogMarketsRecord()
    const market = Object.values(markets).find((entry) => entry.asset.symbol.toUpperCase() === "USDC")!
    expect(market.assetPriceUsd).toBe(USDC)
    const simulation = simulateDeposit({ market, depositAmount: 30_000, now: market.updatedAt })
    expect(simulation.after.suppliedValueUsd).toBeCloseTo(30_000 * USDC, 4)
  })

  it("keeps the live price when the lend snapshot hydrates", () => {
    const markets = buildLendCatalogMarketsRecord()
    const market = Object.values(markets).find((entry) => entry.asset.symbol.toUpperCase() === "USDC")!
    const state = { markets, positions: {}, wallets: {}, transactions: [] } as unknown as Parameters<
      typeof mergeConvexLendSnapshots
    >[0]
    const snapshot = {
      scope: "lend",
      slug: market.marketId,
      symbol: "USDC",
      name: "USD Coin",
      suppliedUsd: 1_000_000,
      borrowedUsd: 300_000,
      availableUsd: 700_000,
      utilizationPct: 30,
      supplyApyPct: 4.58,
      rewardsApyPct: 0,
      reserveFactorPct: 10,
      assetPriceUsd: USDC,
      priceUpdatedAt: Date.now(),
    } as unknown as LendConvexSnapshot
    const next = mergeConvexLendSnapshots(state, [snapshot])
    expect(next.markets[market.marketId]!.assetPriceUsd).toBe(USDC)
  })
})
