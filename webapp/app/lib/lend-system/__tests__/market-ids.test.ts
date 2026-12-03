import { describe, expect, it } from "vitest"
import { resolveRequestedLendMarketId } from "@/app/lib/lend-system/market-ids"

const market = (symbol: string) => ({ asset: { symbol } })

// Lend market ids are services/convex slugs (`chain-31337-core-usdc`); links built from a token symbol (`?market=usdc`)
// opened the picker instead of the market (QA F-036).
describe("resolveRequestedLendMarketId", () => {
  const markets = {
    "chain-31337-core-usdc": market("USDC"),
    "chain-31337-core-gho": market("GHO"),
    "chain-31337-core-usdt": market("USDT"),
  }

  it("keeps a market's own slug", () => {
    expect(resolveRequestedLendMarketId(markets, "chain-31337-core-gho")).toBe("chain-31337-core-gho")
  })

  it("resolves a token symbol to the one market that lends it, in any case", () => {
    expect(resolveRequestedLendMarketId(markets, "usdc")).toBe("chain-31337-core-usdc")
    expect(resolveRequestedLendMarketId(markets, "USDT")).toBe("chain-31337-core-usdt")
  })

  it("leaves a symbol two Hubs lend to the picker", () => {
    const twoHubs = { ...markets, "ethereum-prime-usdc": market("USDC") }
    expect(resolveRequestedLendMarketId(twoHubs, "usdc")).toBeUndefined()
  })

  it("names no market for an unknown id, no id, or a catalog still loading", () => {
    expect(resolveRequestedLendMarketId(markets, "dai")).toBeUndefined()
    expect(resolveRequestedLendMarketId(markets, undefined)).toBeUndefined()
    expect(resolveRequestedLendMarketId({}, "usdc")).toBeUndefined()
  })
})
