import { describe, expect, it } from "vitest"
import { chainOracleConfiguration } from "../oracle-view"

const leg = (symbol: string, token: string, priceSource: string, description: string) => ({
  symbol,
  token,
  priceSource,
  provider: "Chainlink",
  description,
  priceUsd: 49_376.15,
  updatedAt: 1_000_000,
  heartbeatSeconds: 3_600,
})

const configOf = (tokens: ReturnType<typeof leg>[]) =>
  ({ kind: "lp", lpOracle: "0xlp", aaveOracle: "0xaave", priceUsd: 98_000, updatedAt: 1_000_000, heartbeatSeconds: 3_600, tokens }) as never

const feedsOf = (tokens: ReturnType<typeof leg>[]) =>
  chainOracleConfiguration({ config: configOf(tokens), lp: true, symbol: "WBTC", pairSymbol: "cbBTC", price: 49_000, lpPrice: 98_000, rows: [], explorerBase: null }).feeds

describe("an LP's price feeds", () => {
  it("lists a feed both tokens read once", () => {
    const feeds = feedsOf([leg("WBTC", "0xa", "0xFEED", "BTC / USD"), leg("cbBTC", "0xb", "0xfeed", "BTC / USD")])
    expect(feeds.map((feed) => feed.pair)).toEqual(["BTC / USD"])
  })

  it("keeps each token's own feed", () => {
    const feeds = feedsOf([leg("WBTC", "0xa", "0xbtc", "BTC / USD"), leg("USDC", "0xb", "0xusdc", "USDC / USD")])
    expect(feeds.map((feed) => feed.pair)).toEqual(["BTC / USD", "USDC / USD"])
  })
})
