import { describe, expect, it } from "vitest"
import { formatLpPoolDetail, lpPoolLabel } from "../market-labels"

const english = (key: string) => key
const text = (input: Parameters<typeof lpPoolLabel>[0]) => {
  const label = lpPoolLabel(input)
  return [label.pair, formatLpPoolDetail(label.detail, english)]
}

// The LP rows' two lines (Portfolio Borrow, Loop and Wallet): the pair alone, then what kind of pool it is.
describe("lpPoolLabel", () => {
  it("names a Uniswap pool's version and fee tier, or its band's range", () => {
    expect(text({ name: "USDC / USDT", venue: "Uniswap v4 LPs", feeTier: "0.01%" })).toEqual([
      "USDC / USDT",
      "v4 · 0.01%",
    ])
    expect(text({ name: "WBTC / WETH", venue: "Uniswap v3 Blue-Chip LPs", feeTier: "0.30%", range: "Full range" })).toEqual([
      "WBTC / WETH",
      "v3 · Full range",
    ])
    expect(text({ name: "WETH / USDC", venue: "Uniswap v2 LPs", feeTier: "" })).toEqual(["WETH / USDC", "v2"])
  })

  it("moves a Balancer weighted pool's weights out of its name", () => {
    expect(text({ name: "80/20 WETH/AAVE", venue: "Balancer Weighted LPs", feeTier: "0.30%" })).toEqual([
      "WETH / AAVE",
      "80/20 weighted",
    ])
    expect(text({ name: "50/25/25 WETH/WBTC/USDC", venue: "Balancer Weighted LPs" })).toEqual([
      "WETH / WBTC / USDC",
      "50/25/25 weighted",
    ])
  })

  it("names Stable, Volatile, Slipstream and reCLAMM pools with their fee tier, never the long venue", () => {
    expect(text({ name: "USDC / DAI", venue: "Aerodrome Basic Stable LPs", feeTier: "0.05%" })[1]).toBe("Stable · 0.05%")
    expect(text({ name: "AERO / USDC", venue: "Aerodrome Basic Volatile LPs", feeTier: "0.30%" })[1]).toBe(
      "Volatile · 0.30%",
    )
    expect(text({ name: "WETH / cbBTC", venue: "Aerodrome Slipstream Blue-Chip LPs", feeTier: "0.05%" })[1]).toBe(
      "Slipstream · 0.05%",
    )
    expect(text({ name: "WETH / USDC", venue: "Balancer reCLAMM LPs" })).toEqual(["WETH / USDC", "reCLAMM"])
    expect(text({ name: "WETH / USDC", venue: "Some DEX", feeTier: "1%" })[1]).toBe("1% fee")
    expect(text({ name: "WETH / USDC", venue: "Some DEX" })[1]).toBe("")
  })

  it("reads the same as the pickers", () => {
    const input = { name: "WETH / USDC", venue: "Uniswap v3 Blue-Chip LPs", feeTier: "Uniswap v3 Blue-Chip LPs 0.30%" }
    expect(text(input)).toEqual(["WETH / USDC", "v3 · 0.30%"])
  })

  // R2#18: a Portfolio row or picker names the pool as the Borrow list, its page and search do.
  it("names native ETH as WETH, as the Borrow list does", () => {
    expect(lpPoolLabel({ name: "weETH/ETH LP", venue: "Uniswap v3" }).pair).toBe("weETH / WETH")
  })

  it("translates the key and each value in it", () => {
    const fr: Record<string, string> = { "{version} · {range}": "{version} · {range}", "Full range": "Plage complète" }
    const label = lpPoolLabel({ name: "WBTC/WETH LP", venue: "Uniswap v3", range: "Full range" })
    expect(label.pair).toBe("WBTC / WETH")
    expect(formatLpPoolDetail(label.detail, (key) => fr[key] ?? key)).toBe("v3 · Plage complète")
  })
})
