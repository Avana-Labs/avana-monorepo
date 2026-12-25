import { describe, expect, it } from "vitest"
import { defaultSellAssetId } from "@/app/lib/swap-system/default-sell-asset"

const PRICES: Record<string, number> = { eth: 3_000, usdc: 1, gho: 1, wbtc: 90_000 }
const options = {
  swappable: (assetId: string) => assetId !== "eth-usdc-lp",
  valueUsd: (assetId: string, amount: number) => (PRICES[assetId] ?? Number.NaN) * amount,
}
const wallet = (assetId: string, amount: number) => ({ assetId, amount, sourceType: "wallet" })

// A market's Swap tab buys the market's token and never sells the same token.
describe("default Sell token of a swap that names what it buys", () => {
  it("is USDC while the wallet holds some, never the bought token", () => {
    expect(defaultSellAssetId("eth", [wallet("eth", 7.5), wallet("usdc", 10), wallet("wbtc", 1)], options)).toBe("usdc")
  })
})
