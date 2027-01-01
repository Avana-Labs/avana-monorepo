import { describe, expect, it } from "vitest"
import { marketTokenName, nameRepeatsTicker, tokenDisplayName, tokenRowName } from "@/app/lib/markets/token-names"
import { EXTRA_NAMES } from "@/app/lib/markets/extra-token-names"
import { SWAP_ASSETS } from "@/app/lib/swap-system/catalog"

describe("a token row prints its token once", () => {
  it("names a token given only by its ticker with the catalog's name", () => {
    expect(tokenRowName("USDC", "USDC")).toBe("USD Coin")
    expect(tokenRowName("usdc", "USDC")).toBe("USD Coin")
  })

  it("keeps a given name that is not the ticker", () => {
    expect(tokenRowName("Wrapped Ether", "WETH")).toBe("Wrapped Ether")
  })

  it("keeps the ticker when the catalog names the token by it", () => {
    expect(tokenRowName("GHO", "GHO")).toBe("GHO")
    expect(nameRepeatsTicker(tokenRowName("GHO", "GHO"), "GHO")).toBe(true)
  })

  it("leaves the ticker beside a name that differs", () => {
    expect(nameRepeatsTicker("USD Coin", "USDC")).toBe(false)
    expect(nameRepeatsTicker(" gho ", "GHO")).toBe(true)
  })
})

describe("one name per token everywhere", () => {
  it("names cbETH and cbBTC the app's way, whatever a listing calls them", () => {
    expect(tokenDisplayName("cbETH")).toBe("Coinbase ETH")
    expect(tokenDisplayName("CBBTC")).toBe("Coinbase BTC")
    expect(marketTokenName("cbETH", "Coinbase Wrapped Staked ETH")).toBe("Coinbase ETH")
  })

  it("gives the swap picker the same name as every list", () => {
    for (const asset of SWAP_ASSETS) {
      const canonical = EXTRA_NAMES[asset.symbol.toUpperCase()]
      if (canonical) expect(asset.name, asset.symbol).toBe(canonical)
    }
  })
})
