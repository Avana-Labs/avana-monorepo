import { describe, expect, it } from "vitest"
import { orderPair, pagePairOrder, vaultTokenPair } from "../transaction-token-cell"

describe("vaultTokenPair", () => {
  it("reads the pair from an Avana vault token symbol, nothing from a plain token", () => {
    expect(vaultTokenPair("avuni-USDC-USDT-100-F")).toEqual(["USDC", "USDT"])
    expect(vaultTokenPair("avuni-v2-WBTC-USDC-F")).toEqual(["WBTC", "USDC"])
    expect(vaultTokenPair("avuni-loop-USDC-USDT-F")).toEqual(["USDC", "USDT"])
    expect(vaultTokenPair("avuni-v4-cbBTC-WBTC-500-C")).toEqual(["cbBTC", "WBTC"])
    expect(vaultTokenPair("USDC")).toBeNull()
    expect(vaultTokenPair("aave")).toBeNull()
  })
})

describe("orderPair", () => {
  it("writes a row's pair in the page title's order", () => {
    expect(orderPair(["WETH", "USDC"], ["USDC", "WETH"])).toEqual(["USDC", "WETH"])
    expect(orderPair(["cbBTC", "WBTC"], ["WBTC", "cbBTC"])).toEqual(["WBTC", "cbBTC"])
    expect(orderPair(["usdc", "GHO"], ["GHO", "USDC"])).toEqual(["GHO", "usdc"])
  })

  it("keeps a pair as it came when the title names other tokens or none", () => {
    expect(orderPair(["USDC", "WETH"], ["USDC", "WETH"])).toEqual(["USDC", "WETH"])
    expect(orderPair(["WETH", "USDC"], ["USDT", "WETH"])).toEqual(["WETH", "USDC"])
    expect(orderPair(["WETH", "USDC"], null)).toEqual(["WETH", "USDC"])
  })
})

describe("pagePairOrder", () => {
  it("reads the pool's two tokens, else a Loop page's pair label", () => {
    expect(pagePairOrder({ token0Symbol: "USDC", token1Symbol: "WETH" })).toEqual(["USDC", "WETH"])
    expect(pagePairOrder({ collateralSymbol: "WBTC / tBTC", borrowableSymbol: "WBTC" })).toEqual(["WBTC", "tBTC"])
    expect(pagePairOrder({ assetSymbol: "USDC" })).toBeNull()
    expect(pagePairOrder({ collateralSymbol: "USDC" })).toBeNull()
  })
})
