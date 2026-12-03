import { describe, expect, it } from "vitest"
import { DEFAULT_SELL_ASSET_ID, defaultSellAssetId } from "@/app/lib/swap-system/default-sell-asset"

const PRICES: Record<string, number> = { eth: 3_000, usdc: 1, gho: 1, wbtc: 90_000 }
const options = {
  swappable: (assetId: string) => assetId !== "eth-usdc-lp",
  valueUsd: (assetId: string, amount: number) => (PRICES[assetId] ?? Number.NaN) * amount,
}
const wallet = (assetId: string, amount: number) => ({ assetId, amount, sourceType: "wallet" })

// Josue, 2 Dec 2026: a market's Swap tab buys the market's token and never sells the same token.
describe("default Sell token of a swap that names what it buys", () => {
  it("is USDC while the wallet holds some, never the bought token", () => {
    expect(defaultSellAssetId("eth", [wallet("eth", 7.5), wallet("usdc", 10), wallet("wbtc", 1)], options)).toBe("usdc")
  })

  it("is the wallet's largest other balance by value when it holds no USDC", () => {
    expect(defaultSellAssetId("eth", [wallet("eth", 7.5), wallet("gho", 500), wallet("wbtc", 0.1)], options)).toBe("wbtc")
    expect(defaultSellAssetId("usdc", [wallet("usdc", 100), wallet("eth", 1), wallet("gho", 50)], options)).toBe("eth")
  })

  it("leaves out empty, locked and unswappable balances", () => {
    const balances = [
      wallet("gho", 0),
      { assetId: "wbtc", amount: 2, sourceType: "lend_deposited" },
      wallet("eth-usdc-lp", 1_000),
      wallet("eth", 1),
    ]
    expect(defaultSellAssetId("usdc", balances, options)).toBe("eth")
  })

  it("is USDC before the balances load, or ETH when the swap buys USDC", () => {
    expect(defaultSellAssetId("eth", [], options)).toBe("usdc")
    expect(defaultSellAssetId("gho", [wallet("gho", 5)], options)).toBe("usdc")
    expect(defaultSellAssetId("usdc", [], options)).toBe(DEFAULT_SELL_ASSET_ID)
  })
})
