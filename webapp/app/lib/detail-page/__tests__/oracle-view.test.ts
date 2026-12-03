import { describe, expect, it } from "vitest"
import type { OracleConfig } from "@/app/lib/detail-page/use-oracle-config"
import { chainOracleConfiguration, explorerAddressUrl, feedPair } from "../oracle-view"

const LP_ORACLE = "0x00000000000000000000000000000000000000a1"
const AAVE_ORACLE = "0x00000000000000000000000000000000000000a2"
const WETH_FEED = "0x00000000000000000000000000000000000000f1"
const USDC_FEED = "0x00000000000000000000000000000000000000f2"
const SEPOLIA = "https://sepolia.etherscan.io"

const lpConfig: OracleConfig = {
  kind: "lp",
  lpOracle: LP_ORACLE,
  description: "WETH / USDC LP",
  priceUsd: 120,
  aaveOracle: AAVE_ORACLE,
  method: "fair price from both token prices, clamped to the band",
  updatedAt: 1_800_000_000_000,
  heartbeatSeconds: 3_600,
  governedBy: null,
  tokens: [
    {
      token: "0x00000000000000000000000000000000000000e1",
      symbol: "WETH",
      reserveId: "1",
      priceSource: WETH_FEED,
      provider: "Chainlink",
      description: "WETH / USD primary",
      priceUsd: 3_000,
      updatedAt: 1_800_000_000_000,
      heartbeatSeconds: 3_600,
    },
    {
      token: "0x00000000000000000000000000000000000000e2",
      symbol: "USDC",
      reserveId: "2",
      priceSource: USDC_FEED,
      provider: "Chainlink",
      description: "USDC / USD",
      priceUsd: 1,
      updatedAt: 1_799_999_000_000,
      heartbeatSeconds: 86_400,
    },
  ],
}

const args = { lp: true, symbol: "WETH", pairSymbol: "USDC", price: 3_000, lpPrice: 110, rows: undefined }

describe("chainOracleConfiguration", () => {
  it("links the LP oracle and both feeds on the network's explorer, with the feeds' own pairs and heartbeats", () => {
    const oracle = chainOracleConfiguration({ ...args, config: lpConfig, explorerBase: SEPOLIA })
    expect(oracle.oracleContract).toEqual({ address: LP_ORACLE, href: `${SEPOLIA}/address/${LP_ORACLE}` })
    expect(oracle.feeds).toEqual([
      {
        pair: "WETH / USD",
        provider: "Chainlink",
        source: "feed",
        priceUsd: 3_000,
        token: "WETH",
        address: WETH_FEED,
        href: `${SEPOLIA}/address/${WETH_FEED}`,
        heartbeatSeconds: 3_600,
        deviationBps: null,
        decimals: null,
        updatedAt: 1_800_000_000,
      },
      {
        pair: "USDC / USD",
        provider: "Chainlink",
        source: "feed",
        priceUsd: 1,
        token: "USDC",
        address: USDC_FEED,
        href: `${SEPOLIA}/address/${USDC_FEED}`,
        heartbeatSeconds: 86_400,
        deviationBps: null,
        decimals: null,
        updatedAt: 1_799_999_000,
      },
    ])
    expect(oracle.symbol).toBe("WETH / USDC LP")
    expect(oracle.oraclePriceUsd).toBe(120)
    expect(oracle.marketPriceUsd).toBe(110)
  })

  it("links nothing on a chain without an explorer", () => {
    const oracle = chainOracleConfiguration({ ...args, config: lpConfig, explorerBase: null })
    expect(oracle.oracleContract?.href).toBeNull()
    expect(oracle.feeds.map((feed) => feed.href)).toEqual([null, null])
  })

  it("names an asset's AaveOracle and its reserve's feed", () => {
    const config: OracleConfig = {
      kind: "asset",
      aaveOracle: AAVE_ORACLE,
      priceSource: USDC_FEED,
      provider: "Chainlink",
      description: "USDC / USD",
      priceUsd: 1,
      updatedAt: 1_800_000_000_000,
      heartbeatSeconds: 86_400,
      governedBy: null,
    }
    const oracle = chainOracleConfiguration({ ...args, lp: false, symbol: "USDC", config, explorerBase: SEPOLIA })
    expect(oracle.oracleContract).toEqual({ address: AAVE_ORACLE, href: `${SEPOLIA}/address/${AAVE_ORACLE}` })
    expect(oracle.feeds).toHaveLength(1)
    expect(oracle.feeds[0]?.href).toBe(`${SEPOLIA}/address/${USDC_FEED}`)
  })

  it("names only the page's tokens' pairs until the index answers, never another network's feed", () => {
    const oracle = chainOracleConfiguration({ ...args, config: undefined, explorerBase: SEPOLIA })
    expect(oracle.oracleContract).toBeNull()
    expect(oracle.feeds).toEqual([
      { pair: "WETH / USD", provider: "Chainlink", token: "WETH" },
      { pair: "USDC / USD", provider: "Chainlink", token: "USDC" },
    ])
  })
})

describe("feed helpers", () => {
  it("reads a feed's pair from its description and builds explorer links", () => {
    expect(feedPair("ETH / USD")).toBe("ETH / USD")
    expect(feedPair("GHO / USD fixed")).toBe("GHO / USD")
    expect(feedPair(null)).toBeNull()
    expect(explorerAddressUrl("https://etherscan.io/", "0xabc")).toBe("https://etherscan.io/address/0xabc")
    expect(explorerAddressUrl(null, "0xabc")).toBeNull()
  })
})
