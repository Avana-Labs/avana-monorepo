import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { SANDBOX_MARKET_ADDRESSES } from "@/app/lib/market-address/sandbox-addresses"
import { swapAssetIdForSymbol } from "@/app/components/action-page/sidebar-swap-action"
import { SWAP_ASSETS, swapPickerAssets } from "@/app/lib/swap-system/catalog"
import { PRICE_FIXTURE } from "@sandbox/app/lib/prices/price-fixture"
import { isSwapPairRoutable } from "@sandbox/app/lib/sandbox-engine/sandbox/swapQuoteEngine"

const earnSymbols = SANDBOX_MARKET_ADDRESSES.filter((entry) => entry.kind === "earn").map((entry) => {
  const file = path.join(process.cwd(), "sandbox/app/lib/sandbox-data/snapshot/lend", `${entry.id}.json`)
  // A market without a snapshot of its own (DAI, crvUSD) is named by its id.
  if (!existsSync(file)) return entry.id
  return (JSON.parse(readFileSync(file, "utf8")) as Record<string, { symbol: string }>)["markets.getMarketSnapshot"]!.symbol
})

// An Earn asset the wallet lacks offers "Swap for X": the Swap tab must open on X and the Sandbox must fill it.
describe("every Sandbox Earn asset can be bought in the Sandbox swap", () => {
  const listed = swapPickerAssets(SWAP_ASSETS, Object.keys(PRICE_FIXTURE).map((symbol) => ({ symbol })))

  it.each(earnSymbols)("%s", (symbol) => {
    const id = swapAssetIdForSymbol(symbol)
    expect(id, symbol).toBeDefined()
    expect(listed.some((asset) => asset.id === id)).toBe(true)
    expect(isSwapPairRoutable(id === "usdc" ? "usdt" : "usdc", id!)).toBe(true)
  })
})
