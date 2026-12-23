import { describe, expect, it } from "vitest"
import { poolLearnLinks, tokenLearnLinks } from "../learn-links"
import { versionedVenue } from "../dex-links"

describe("the detail pages' learn-more links (C36)", () => {
  it("gives a pool page its DEX pool, X on the pair and the DEX on DeFiLlama, in that order", () => {
    const links = poolLearnLinks({
      venue: "Uniswap v3 Blue-Chip LPs",
      chainLabel: "Ethereum",
      realNetwork: false,
      symbols: ["WBTC", "USDC"],
    })
    expect(links.map((link) => link.kind)).toEqual(["dex", "x", "defillama"])
    expect(links[0]).toMatchObject({ label: "Uniswap pool", href: "https://app.uniswap.org/explore/pools/ethereum" })
    expect(links[1]?.href).toBe("https://x.com/search?q=%24WBTC%20%24USDC&f=live")
    expect(links[2]?.href).toBe("https://defillama.com/protocol/uniswap-v3")
  })

  it("opens the exact pool on a real chain and names each DEX's DeFiLlama page", () => {
    const poolId = `0x${"ab".repeat(32)}`
    const loop = poolLearnLinks({
      venue: "Uniswap v4",
      chainLabel: "Base",
      poolKey: poolId,
      realNetwork: true,
      symbols: ["ETH", "USDC"],
    })
    expect(loop[0]?.href).toBe(`https://app.uniswap.org/explore/pools/base/${poolId}`)
    expect(loop[2]?.href).toBe("https://defillama.com/protocol/uniswap-v4")
    const slug = (venue: string) =>
      poolLearnLinks({ venue, chainLabel: "Base", realNetwork: false, symbols: ["A", "B"] })[2]?.href
    expect(slug("Aerodrome Slipstream Blue-Chip LPs")).toBe("https://defillama.com/protocol/aerodrome-slipstream")
    expect(slug("Aerodrome Basic Stable LPs")).toBe("https://defillama.com/protocol/aerodrome-v1")
    expect(slug("Curve Stable LPs")).toBe("https://defillama.com/protocol/curve-dex")
  })

  // B8 (23 Dec): a Sepolia Uniswap v4 pool linked DeFiLlama's Uniswap V3 and Uniswap's Ethereum (mainnet) pools list.
  it("names the DEX's version on DeFiLlama and gives a testnet pool no DEX pool link", () => {
    const slug = (venue: string) =>
      poolLearnLinks({ venue, chainLabel: "Ethereum", realNetwork: false, symbols: ["A", "B"] }).find((link) => link.kind === "defillama")?.href
    expect(slug("Uniswap v2 Volatile LPs")).toBe("https://defillama.com/protocol/uniswap-v2")
    expect(slug("Uniswap v3 Stable LPs")).toBe("https://defillama.com/protocol/uniswap-v3")
    expect(slug("Uniswap v4 Stable LPs")).toBe("https://defillama.com/protocol/uniswap-v4")
    // A Borrow pool's DEX label is "Uniswap" alone: the page names the venue that carries the version.
    expect(slug(versionedVenue("Uniswap", "Uniswap v4 Stable LPs")!)).toBe("https://defillama.com/protocol/uniswap-v4")
    const testnet = poolLearnLinks({
      venue: "Uniswap v4 Stable LPs",
      chainLabel: "Ethereum",
      poolKey: `0x${"ab".repeat(32)}`,
      realNetwork: false,
      testnet: true,
      symbols: ["USDC", "USDT"],
    })
    expect(testnet.map((link) => link.kind)).toEqual(["x", "defillama"])
    expect(testnet.some((link) => link.href.includes("app.uniswap.org"))).toBe(false)
  })

  it("keeps X and Google News for a pool on a venue without a DEX", () => {
    const links = poolLearnLinks({ venue: "Unknown venue", chainLabel: "Ethereum", realNetwork: false, symbols: ["A", "B"] })
    expect(links.map((link) => link.kind)).toEqual(["x", "news"])
    expect(links[1]?.href).toBe("https://news.google.com/search?q=A%20B")
  })

  it("gives a token page CoinGecko, X and Google News: the coin's own page when known, else CoinGecko's search", () => {
    const usdc = tokenLearnLinks({ symbol: "USDC", name: "USD Coin" })
    expect(usdc.map((link) => link.kind)).toEqual(["coingecko", "x", "news"])
    expect(usdc[0]?.href).toBe("https://www.coingecko.com/en/coins/usd-coin")
    expect(usdc[1]?.href).toBe("https://x.com/search?q=%24USDC&f=live")
    expect(usdc[2]?.href).toBe("https://news.google.com/search?q=USD%20Coin")
    expect(tokenLearnLinks({ symbol: "cbETH" })[0]?.href).toBe(
      "https://www.coingecko.com/en/coins/coinbase-wrapped-staked-eth",
    )
    expect(tokenLearnLinks({ symbol: "GOOGLc" })[0]?.href).toBe("https://www.coingecko.com/en/search?query=GOOGLc")
  })
})

describe("the learn-more links' logos (C36: real logos, no generic icons)", () => {
  it("gives every link but X its site's own logo, each a file in public/", async () => {
    const { existsSync } = await import("node:fs")
    const { join } = await import("node:path")
    const links = [
      ...poolLearnLinks({ venue: "Uniswap v3 Stable LPs", chainLabel: "Ethereum", realNetwork: false, symbols: ["DAI", "USDC"] }),
      ...tokenLearnLinks({ symbol: "USDC" }),
    ]
    for (const link of links) {
      if (link.kind === "x") {
        expect(link.logoSrc).toBeUndefined()
        continue
      }
      expect(link.logoSrc, link.kind).toBeTruthy()
      expect(existsSync(join(process.cwd(), "public", link.logoSrc!)), link.logoSrc).toBe(true)
    }
  })
})
