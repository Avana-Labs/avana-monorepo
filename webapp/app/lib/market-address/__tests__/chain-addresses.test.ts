import { describe, expect, it } from "vitest"
import { chainMarketAddresses, sharedMarketAddresses } from "@/app/lib/market-address/chain-addresses"
import { spokeSegment, withFeeTierWhereShared } from "@/convex/lib/marketPaths"

const SEPOLIA = 11155111

describe("chain market addresses", () => {
  const rows = [
    { scope: "lend", slug: "sepolia-avana-hub-usdc", chainId: SEPOLIA, symbol: "USDC" },
    { scope: "asset", slug: "sepolia-uniswap-v3-stable-gho", chainId: SEPOLIA, symbol: "GHO", spokeId: "0xabc" },
    { scope: "pool", slug: "sepolia-market-1-1", chainId: SEPOLIA, symbol: "GHO / USDC", spokeId: "0xabc", spokeName: "Uniswap v3 Stable LPs" },
    { scope: "pool", slug: "sepolia-market-1-2", chainId: SEPOLIA, symbol: "GHO / USDC", spokeId: "0xabc", spokeName: "Uniswap v3 Stable LPs" },
    { scope: "pool", slug: "sepolia-market-1-3", chainId: SEPOLIA, symbol: "WETH / USDC", spokeId: "0xabc", spokeName: "Uniswap v3 Stable LPs" },
    { scope: "pool", slug: "sepolia-market-2-1", chainId: SEPOLIA, symbol: "GHO / USDC", spokeId: "0xdef", spokeName: "Uniswap v4 Loop Stable" },
  ]
  const loops = [
    { id: "sepolia-market-2-1--usdc", chainId: SEPOLIA, poolSlug: "sepolia-market-2-1", token0: { symbol: "GHO" }, token1: { symbol: "USDC" }, debt: { symbol: "USDC" } },
  ]

  it("build each kind's address from the Spoke name and symbols", () => {
    const entries = chainMarketAddresses(rows, loops)
    const at = (id: string) => entries.find((entry) => entry.id === id)?.path
    expect(at("sepolia-avana-hub-usdc")).toBe("/earn/sepolia/usdc")
    expect(at("sepolia-uniswap-v3-stable-gho")).toBe("/borrow/sepolia/borrowable/uniswap-v3-stable/gho")
    expect(at("sepolia-market-1-3")).toBe("/borrow/sepolia/collateral/uniswap-v3-stable/weth-usdc")
    expect(at("sepolia-market-2-1")).toBe("/borrow/sepolia/collateral/uniswap-v4-dynamic-stable/gho-usdc")
    expect(at("sepolia-market-2-1--usdc")).toBe("/leverage/sepolia/uniswap-v4-loop-stable/gho-usdc?borrow=usdc")
  })

  it("end a shared pair's address with each pool's fee tier, and only there", () => {
    const tiers = new Map([["sepolia-market-1-1", "0.05%"], ["sepolia-market-1-2", "0.3%"], ["sepolia-market-1-3", "0.3%"]])
    const entries = chainMarketAddresses(rows, loops, new Map(), tiers)
    const at = (id: string) => entries.find((entry) => entry.id === id)?.path
    expect(at("sepolia-market-1-1")).toBe("/borrow/sepolia/collateral/uniswap-v3-stable/gho-usdc-0.05")
    expect(at("sepolia-market-1-2")).toBe("/borrow/sepolia/collateral/uniswap-v3-stable/gho-usdc-0.3")
    expect(at("sepolia-market-1-3")).toBe("/borrow/sepolia/collateral/uniswap-v3-stable/weth-usdc")
    expect(sharedMarketAddresses(entries)).toEqual([])
  })

  it("keep one address for a pool's bands", () => {
    const bands = withFeeTierWhereShared([
      { path: "/borrow/sepolia/collateral/s/gho-usdc", feeTier: "0.05%" },
      { path: "/borrow/sepolia/collateral/s/gho-usdc", feeTier: "0.05%" },
    ])
    expect(bands.map((band) => band.path)).toEqual(["/borrow/sepolia/collateral/s/gho-usdc", "/borrow/sepolia/collateral/s/gho-usdc"])
  })

  it("drop a trailing LPs from the Spoke name", () => {
    expect(spokeSegment("Uniswap v3 Blue-Chip LPs", "borrow")).toBe("uniswap-v3-blue-chip")
    expect(spokeSegment("Uniswap v4 Loop Stable", "loop")).toBe("uniswap-v4-loop-stable")
  })
})
