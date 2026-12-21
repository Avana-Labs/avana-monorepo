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
      "v4 · 0.01% fee tier",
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

  it("says Stable or Volatile pool where the venue names one, else the fee tier", () => {
    expect(text({ name: "USDC / DAI", venue: "Aerodrome Basic Stable LPs", feeTier: "0.05%" })[1]).toBe("Stable pool")
    expect(text({ name: "AERO / USDC", venue: "Aerodrome Basic Volatile LPs", feeTier: "0.30%" })[1]).toBe(
      "Volatile pool",
    )
    expect(text({ name: "WETH / cbBTC", venue: "Aerodrome Slipstream Blue-Chip LPs", feeTier: "0.05%" })[1]).toBe(
      "0.05% fee tier",
    )
    expect(text({ name: "WETH / USDC", venue: "Balancer reCLAMM LPs" })).toEqual(["WETH / USDC", ""])
  })

  it("translates the key and each value in it", () => {
    const fr: Record<string, string> = { "{version} · {range}": "{version} · {range}", "Full range": "Plage complète" }
    const label = lpPoolLabel({ name: "WBTC/WETH LP", venue: "Uniswap v3", range: "Full range" })
    expect(label.pair).toBe("WBTC / WETH")
    expect(formatLpPoolDetail(label.detail, (key) => fr[key] ?? key)).toBe("v3 · Plage complète")
  })
})
