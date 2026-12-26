import { describe, expect, it } from "vitest"
import { poolSymbolsFromId, readablePoolName } from "@/app/lib/pool-names"

describe("pool names from a market id", () => {
  it("keeps mixed-case symbols the app has icons for", () => {
    expect(readablePoolName("USDe-USDT-100")).toBe("USDe / USDT")
    expect(readablePoolName("tBTC-WBTC-500")).toBe("tBTC / WBTC")
    expect(readablePoolName("cbETH-WETH-500")).toBe("cbETH / WETH")
    expect(readablePoolName("wstETH-WETH-100")).toBe("wstETH / WETH")
    expect(readablePoolName("rETH-WETH-500")).toBe("rETH / WETH")
    expect(readablePoolName("cbBTC-WBTC-100")).toBe("cbBTC / WBTC")
  })

  it("leaves out words that are not tokens", () => {
    expect(poolSymbolsFromId("uniswap-v3-USDC-WETH-500")).toEqual(["USDC", "WETH"])
    expect(poolSymbolsFromId("Uniswap-USDC-USDe")).toEqual(["USDC", "USDe"])
    expect(poolSymbolsFromId("USDC-full")).toBeNull()
  })

  it("reads a pair that already has a slash as it is", () => {
    expect(poolSymbolsFromId("WBTC / tBTC LP")).toEqual(["WBTC", "tBTC"])
    expect(readablePoolName("WBTC / tBTC")).toBe("WBTC / tBTC")
  })
})
