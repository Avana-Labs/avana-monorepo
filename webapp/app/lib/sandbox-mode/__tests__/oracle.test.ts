import { readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { MAINNET_FEEDS, mainnetFeedFor, sandboxOracleConfiguration } from "../oracle"

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../..")
const forkTest = (name: string) => readFileSync(path.join(REPO_ROOT, "contracts/test/fork", name), "utf8")

describe("the mainnet feeds the Sandbox mirrors", () => {
  it("are the feeds the repo's fork tests record, address and heartbeat alike", () => {
    const chainlink = forkTest("ChainlinkFeeds.fork.t.sol")
    const listed = forkTest("ListedPoolPrices.fork.t.sol")
    // Feed("USDC/USD", 0x…, 86_400, true): the feed's address and heartbeat.
    const recorded = new Map(
      [...chainlink.matchAll(/Feed\("[A-Z]+\/USD", (0x[0-9a-fA-F]{40}), ([0-9_]+)/g)].map((m) => [
        m[1]!,
        Number(m[2]!.replaceAll("_", "")),
      ]),
    )
    for (const feeds of Object.values(MAINNET_FEEDS)) {
      for (const feed of Object.values(feeds)) {
        if (recorded.has(feed.address)) {
          expect(feed.heartbeatSeconds, feed.pair).toBe(recorded.get(feed.address))
          // TEST-117 asserts 8 decimals for every feed it lists.
          expect(feed.decimals, feed.pair).toBe(8)
        } else {
          expect(listed, feed.address).toContain(feed.address)
          expect(feed.heartbeatSeconds).toBeNull()
          expect(feed.decimals).toBeNull()
        }
      }
    }
    // The deviation thresholds ListedPoolPrices names.
    expect(listed).toContain("(0.5% ETH/USD and 0.25%")
    expect(listed).toContain("USDC/USD and USDT/USD on Ethereum, 0.15% ETH/USD and 0.3% USDT/USD on Base)")
    expect([MAINNET_FEEDS.ethereum.ETH?.deviationBps, MAINNET_FEEDS.ethereum.USDC?.deviationBps]).toEqual([50, 25])
    expect([MAINNET_FEEDS.ethereum.USDT?.deviationBps, MAINNET_FEEDS.base.ETH?.deviationBps]).toEqual([25, 15])
    expect(MAINNET_FEEDS.base.USDT?.deviationBps).toBe(30)
  })
})

describe("sandboxOracleConfiguration", () => {
  const base = { priceUsd: 2, nowSeconds: 1_800_000_000 }

  it("names an Ethereum pool's recorded feeds with Etherscan links, and only the pair of a token without one", () => {
    const oracle = sandboxOracleConfiguration({
      ...base,
      slug: "pool:uni-v3-stable-crvusd-usdc",
      symbol: "crvUSD",
      pairSymbol: "USDC",
      unitLabel: "crvUSD / USDC LP",
      lp: true,
      chain: "Ethereum",
      feedPrices: [0.999, 1],
    })
    expect(oracle.symbol).toBe("crvUSD / USDC LP")
    // The Sandbox's contract rows are synthetic: no oracle contract is named.
    expect(oracle.oracleContract).toBeNull()
    const [crvusd, usdc] = oracle.feeds
    // No crvUSD feed is recorded: the row names the Sandbox's own market price, never an invented feed.
    expect(crvusd).toEqual({ pair: "crvUSD / USD", provider: "Avana", token: "crvUSD", source: "sandbox", priceUsd: 0.999 })
    expect(usdc).toMatchObject({
      pair: "USDC / USD",
      provider: "Chainlink",
      source: "feed",
      priceUsd: 1,
      address: "0x8fFfFfd4AfB6115b954Bd326cbe7B4BA576818f6",
      href: "https://etherscan.io/address/0x8fFfFfd4AfB6115b954Bd326cbe7B4BA576818f6",
      heartbeatSeconds: 86_400,
      deviationBps: 25,
      decimals: 8,
      updatedAt: null,
    })
  })

  it("links a Base market's feeds on Basescan, WETH on the ETH / USD feed", () => {
    const weth = mainnetFeedFor("WETH", "Base")
    expect(weth).toMatchObject({
      pair: "ETH / USD",
      token: "WETH",
      address: "0x71041dddad3595F9CEd3DcCFBe3D1F4b0a16Bb70",
      href: "https://basescan.org/address/0x71041dddad3595F9CEd3DcCFBe3D1F4b0a16Bb70",
      heartbeatSeconds: 1_200,
      deviationBps: 15,
    })
    expect(mainnetFeedFor("USDC", "Base").href).toBe(
      "https://basescan.org/address/0x7e860098F58bBFC8648a4311b374B1D669a2bc6B",
    )
  })

  it("links WBTC and cbBTC on Ethereum to Chainlink's BTC feeds, and leaves Base's WBTC unlinked (C34)", () => {
    expect(mainnetFeedFor("WBTC", "Ethereum", 90_000)).toMatchObject({
      pair: "BTC / USD",
      provider: "Chainlink",
      source: "feed",
      href: "https://etherscan.io/address/0xF4030086522a5bEEa4988F8cA5B36dbC97BeE88c",
      heartbeatSeconds: 3_600,
      deviationBps: 50,
    })
    expect(mainnetFeedFor("cbBTC", "Ethereum")).toMatchObject({
      pair: "cbBTC / USD",
      href: "https://etherscan.io/address/0x2665701293fCbEB223D11A08D826563EDcCE423A",
      heartbeatSeconds: 86_400,
      deviationBps: 200,
    })
    expect(mainnetFeedFor("WBTC", "Base")).toMatchObject({ provider: "Avana", source: "sandbox" })
  })

  it("names the source for what it is where the repo records no feed: GHO's fixed price, a Solana market", () => {
    expect(mainnetFeedFor("GHO", "Ethereum")).toEqual({ pair: "GHO / USD", provider: "Aave", token: "GHO", source: "fixed", priceUsd: 1 })
    expect(mainnetFeedFor("USDC", "Solana", 1)).toEqual({
      pair: "USDC / USD",
      provider: "Avana",
      token: "USDC",
      source: "sandbox",
      priceUsd: 1,
    })
    const asset = sandboxOracleConfiguration({ ...base, slug: "asset:x", symbol: "DAI" })
    expect(asset.feeds).toHaveLength(1)
    expect(asset.feeds[0]?.href).toBe("https://etherscan.io/address/0xAed0c38402a5d19df6E4c03F4E2DceD6e29c1ee9")
    expect(asset.feeds[0]?.deviationBps).toBeNull()
  })
})
