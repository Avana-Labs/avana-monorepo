import { describe, expect, it } from "vitest"
import { lpPickerLabel } from "../lp-picker-label"
import { formatLpPoolDetail } from "../market-labels"

const english = (key: string) => key
const text = (input: Parameters<typeof lpPickerLabel>[0]) => {
  const label = lpPickerLabel(input)
  return [label.pair, formatLpPoolDetail(label.detail, english)]
}

// The LP pickers' two lines (Collect fees, Select collateral position): the pair, then a short kind and fee tier.
describe("lpPickerLabel", () => {
  it("names a Uniswap pool by its version and fee tier", () => {
    expect(text({ name: "WETH / USDC", venue: "Uniswap v3 Blue-Chip LPs", feeTier: "Uniswap v3 Blue-Chip LPs 0.30%" })).toEqual([
      "WETH / USDC",
      "v3 · 0.30%",
    ])
    expect(text({ name: "USDC/USDT", venue: "Uniswap v4 LPs", feeTier: "0.01%" })).toEqual(["USDC / USDT", "v4 · 0.01%"])
  })

  it("moves a weighted pool's weights out of its name", () => {
    expect(text({ name: "80/20 WETH/AAVE", venue: "Balancer Weighted LPs", feeTier: "0.30%" })).toEqual([
      "WETH / AAVE",
      "80/20 weighted",
    ])
  })

  it("names Slipstream, reCLAMM and a stable pool with their fee tier, never the long venue", () => {
    expect(text({ name: "WETH / cbBTC", venue: "Aerodrome Slipstream Blue-Chip LPs", feeTier: "0.05%" })[1]).toBe(
      "Slipstream · 0.05%",
    )
    expect(text({ name: "WETH / USDC", venue: "Balancer reCLAMM LPs", feeTier: "0.30%" })[1]).toBe("reCLAMM · 0.30%")
    expect(text({ name: "USDC / DAI", venue: "Aerodrome Basic Stable LPs", feeTier: "0.05%" })[1]).toBe("Stable · 0.05%")
  })

  it("keeps what it knows when the kind or the fee is missing", () => {
    expect(text({ name: "WETH / USDC", venue: "Uniswap v2 LPs", feeTier: "" })[1]).toBe("v2")
    expect(text({ name: "WETH / USDC", venue: "Some DEX", feeTier: "1%" })[1]).toBe("1% fee")
    expect(text({ name: "WETH / USDC", venue: "Some DEX" })[1]).toBe("")
  })

  it("translates the kind", () => {
    const fr: Record<string, string> = { Stable: "Stable FR" }
    const label = lpPickerLabel({ name: "USDC / DAI", venue: "Aerodrome Basic Stable LPs", feeTier: "0.05%" })
    expect(formatLpPoolDetail(label.detail, (key) => fr[key] ?? key)).toBe("Stable FR · 0.05%")
  })
})
