import { afterEach, describe, expect, it, vi } from "vitest"
import { BORROW_DEXES } from "@sandbox/app/lib/borrow-sim"
import { isTestNetwork, VENUE_POOLS_PAGES, venuePoolsPageHref } from "@/app/lib/borrow-system/lp-source"

afterEach(() => vi.unstubAllEnvs())

describe("isTestNetwork", () => {
  it("is never Sandbox, whose wallet is simulated", () => {
    expect(isTestNetwork("sandbox")).toBe(false)
  })

  it("counts the Sepolia chain modes and a local Anvil as test networks", () => {
    expect(isTestNetwork("ethereum-sepolia")).toBe(true)
    expect(isTestNetwork("base-sepolia")).toBe(true)
    vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "31337")
    expect(isTestNetwork("anvil")).toBe(true)
  })

  it("with network modes off, follows the build's chain ids: 1 and 8453 are mainnet", () => {
    vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "1")
    vi.stubEnv("NEXT_PUBLIC_AVANA_BASE_CHAIN_ID", "8453")
    expect(isTestNetwork(null)).toBe(false)
    vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "11155111")
    expect(isTestNetwork(null)).toBe(true)
  })
})

// C20 (3 Dec 2026): Sandbox's Add liquidity opens the venue's own pools page, since a simulated pool has no address.
describe("venuePoolsPageHref", () => {
  it("names the pools page of the venue a market's label contains", () => {
    expect(venuePoolsPageHref("Uniswap")).toBe("https://app.uniswap.org/explore/pools")
    expect(venuePoolsPageHref("Uniswap v3 Stable LPs")).toBe("https://app.uniswap.org/explore/pools")
    expect(venuePoolsPageHref("Curve Stable LPs")).toBe("https://www.curve.finance/dex/ethereum/pools/")
    expect(venuePoolsPageHref("PumpSwap")).toBe("https://swap.pump.fun/")
  })

  it("has none for Balancer, which stopped taking new liquidity, or for an unknown or missing venue", () => {
    expect(venuePoolsPageHref("Balancer")).toBeNull()
    expect(venuePoolsPageHref("Sandbox Loop")).toBeNull()
    expect(venuePoolsPageHref("")).toBeNull()
    expect(venuePoolsPageHref(undefined)).toBeNull()
  })

  it("covers every venue the Sandbox lists, Balancer aside, with an https page", () => {
    for (const dex of BORROW_DEXES) {
      const href = venuePoolsPageHref(dex.label)
      if (dex.id === "balancer") expect(href).toBeNull()
      else expect(href, dex.label).toMatch(/^https:\/\//)
    }
    for (const href of Object.values(VENUE_POOLS_PAGES)) expect(href).toMatch(/^https:\/\/[^\s]+$/)
  })
})
