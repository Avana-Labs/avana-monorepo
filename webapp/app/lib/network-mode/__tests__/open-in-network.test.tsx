import { cleanup, render } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({ router: { refresh: vi.fn(), push: vi.fn() } }))
const request = vi.hoisted(() => ({ cookie: undefined as string | undefined }))
vi.mock("server-only", () => ({}))
vi.mock("next/navigation", () => ({ useRouter: () => nav.router }))
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => (request.cookie ? { value: request.cookie } : undefined) }),
}))
// The chain session tree brings viem and the chain readers; the switch only loads it ahead.
vi.mock("@/app/components/chain-session-tree", () => ({ ChainSessionProviders: () => null }))

import { OpenInNetwork } from "@/app/components/network-mode/open-in-network"
import { finishNetworkSwitch, NetworkModeProvider } from "../client"
import { NETWORK_MODE_COOKIE, NETWORK_MODE_STORAGE_KEY, networkModeOfMarketSlug } from "../modes"
import { networkOfMissingMarket } from "../server"

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_AVANA_SANDBOX_MODE", "1")
  vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "11155111")
  vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://example.convex.cloud")
  request.cookie = undefined
})
afterEach(() => {
  cleanup()
  finishNetworkSwitch()
  window.sessionStorage.clear()
  nav.router.refresh.mockClear()
  vi.unstubAllEnvs()
})

// Every new visitor starts in Sandbox, so a shared Sepolia market link showed "404, this page isn't available".
describe("a market link from another network", () => {
  it("names its network by the address's chain prefix", () => {
    expect(networkModeOfMarketSlug("sepolia-market-1-5")).toBe("ethereum-sepolia")
    expect(networkModeOfMarketSlug("sepolia-main-usdc")).toBe("ethereum-sepolia")
    expect(networkModeOfMarketSlug("base-sepolia-market-1-2")).toBe("base-sepolia")
    expect(networkModeOfMarketSlug("eth-usdc")).toBeNull()
  })

  it("is opened on its network from a Sandbox tab and from a new visitor's first request", async () => {
    request.cookie = "sandbox"
    await expect(networkOfMissingMarket("sepolia-market-1-5")).resolves.toBe("ethereum-sepolia")
    request.cookie = undefined
    await expect(networkOfMissingMarket("sepolia-market-1-5")).resolves.toBe("ethereum-sepolia")
  })

  it("stays a 404 when the market's own network does not have it, or the build does not serve that network", async () => {
    request.cookie = "ethereum-sepolia"
    await expect(networkOfMissingMarket("sepolia-market-9-99")).resolves.toBeNull()
    request.cookie = "sandbox"
    await expect(networkOfMissingMarket("no-such-market")).resolves.toBeNull()
    await expect(networkOfMissingMarket("base-sepolia-market-1-2")).resolves.toBeNull()
    await expect(networkOfMissingMarket("%E0%A4%A")).resolves.toBeNull()
  })

  it("moves the tab to that network once and renders the same address again", () => {
    const view = render(
      <NetworkModeProvider mode="sandbox">
        <OpenInNetwork mode="ethereum-sepolia" />
      </NetworkModeProvider>,
    )
    expect(window.sessionStorage.getItem(NETWORK_MODE_STORAGE_KEY)).toBe("ethereum-sepolia")
    expect(document.cookie).toContain(`${NETWORK_MODE_COOKIE}=ethereum-sepolia`)
    expect(nav.router.refresh).toHaveBeenCalledTimes(1)
    expect(nav.router.push).not.toHaveBeenCalled()
    view.rerender(
      <NetworkModeProvider mode="sandbox">
        <OpenInNetwork mode="ethereum-sepolia" />
      </NetworkModeProvider>,
    )
    expect(nav.router.refresh).toHaveBeenCalledTimes(1)
  })
})
