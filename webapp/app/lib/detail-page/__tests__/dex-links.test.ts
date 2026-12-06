import { describe, expect, it } from "vitest"
import { dexLinksFor } from "../dex-links"

const POOL_ID = `0x${"ab".repeat(32)}`

// UX21 (Josue, 5 Dec): an LP page's globe menu opens the pool on its DEX, the DEX's website and the explorer.
describe("dexLinksFor", () => {
  it("opens a Uniswap v4 pool's own explore page on a real chain", () => {
    expect(dexLinksFor({ venue: "Uniswap v4", chainLabel: "Base", poolKey: POOL_ID, realNetwork: true })).toEqual({
      dex: "uniswap-v4",
      name: "Uniswap",
      logoSrc: "/asset-icons/uni.png",
      poolHref: `https://app.uniswap.org/explore/pools/base/${POOL_ID}`,
      poolIsExact: true,
      websiteHref: "https://uniswap.org",
    })
  })

  it("opens the DEX's pools list in Sandbox, Anvil and Sepolia, whose pools are not on the real DEX", () => {
    const links = dexLinksFor({ venue: "Uniswap v4", chainLabel: "Ethereum", poolKey: POOL_ID, realNetwork: false })
    expect(links?.poolHref).toBe("https://app.uniswap.org/explore/pools/ethereum")
    expect(links?.poolIsExact).toBe(false)
  })

  it("opens the pools list when the page has no pool id, as a Borrow pool page", () => {
    const links = dexLinksFor({ venue: "Uniswap v3 Blue-Chip LPs", chainLabel: "Ethereum", realNetwork: true })
    expect(links).toMatchObject({ dex: "uniswap-v3", poolIsExact: false })
    expect(links?.poolHref).toBe("https://app.uniswap.org/explore/pools/ethereum")
  })

  it("names every other DEX with its own pools list and website", () => {
    expect(dexLinksFor({ venue: "Aerodrome Slipstream", chainLabel: "Base", realNetwork: true })).toMatchObject({
      name: "Aerodrome",
      poolHref: "https://aerodrome.finance/liquidity",
      websiteHref: "https://aerodrome.finance",
      poolIsExact: false,
    })
    expect(dexLinksFor({ venue: "Curve Stable LPs", chainLabel: "Ethereum", realNetwork: true })?.name).toBe("Curve")
    expect(dexLinksFor({ venue: "Balancer Weighted LPs", chainLabel: "Ethereum", realNetwork: true })?.name).toBe(
      "Balancer",
    )
  })

  it("reads an unknown chain as Ethereum on Uniswap and ignores a malformed pool id", () => {
    const links = dexLinksFor({ venue: "Uniswap v3", chainLabel: "—", poolKey: "0x1234", realNetwork: true })
    expect(links?.poolHref).toBe("https://app.uniswap.org/explore/pools/ethereum")
    expect(links?.poolIsExact).toBe(false)
  })

  it("has no DEX links for a venue the app does not list", () => {
    expect(dexLinksFor({ venue: "Avana Ethereum Hub", chainLabel: "Ethereum", realNetwork: true })).toBeNull()
    expect(dexLinksFor({ venue: undefined, chainLabel: "Ethereum", realNetwork: true })).toBeNull()
  })
})
