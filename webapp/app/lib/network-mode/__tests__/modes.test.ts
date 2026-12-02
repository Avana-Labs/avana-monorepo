import { afterEach, describe, expect, it, vi } from "vitest"
import {
  availableNetworkModes,
  DEFAULT_NETWORK_MODE,
  isNetworkModeDeployed,
  networkSwitchDestination,
  parseNetworkMode,
} from "../modes"

afterEach(() => {
  vi.unstubAllEnvs()
})

describe("network modes", () => {
  it("lists Anvil, Sandbox, Ethereum Sepolia and Base Sepolia in a developer build", () => {
    vi.stubEnv("NEXT_PUBLIC_AVANA_HOSTED_BUILD", "")
    expect(availableNetworkModes().map((mode) => mode.label)).toEqual([
      "Anvil",
      "Sandbox",
      "Ethereum Sepolia",
      "Base Sepolia",
    ])
  })

  it("lists Ethereum Sepolia, Base Sepolia and Sandbox in a hosted build, without Anvil", () => {
    vi.stubEnv("NEXT_PUBLIC_AVANA_HOSTED_BUILD", "1")
    expect(availableNetworkModes().map((mode) => mode.id)).toEqual(["ethereum-sepolia", "base-sepolia", "sandbox"])
    expect(parseNetworkMode("anvil")).toBeNull()
  })

  it("opens on Sandbox: new visitors land there (Josue, 2 Dec 2026)", () => {
    expect(DEFAULT_NETWORK_MODE).toBe("sandbox")
  })

  it("parses only listed modes", () => {
    vi.stubEnv("NEXT_PUBLIC_AVANA_HOSTED_BUILD", "")
    expect(parseNetworkMode("sandbox")).toBe("sandbox")
    expect(parseNetworkMode("mainnet")).toBeNull()
    expect(parseNetworkMode(undefined)).toBeNull()
  })

  it("treats a chain mode as deployed only when the build's chain id is that network's", () => {
    vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "31337")
    vi.stubEnv("NEXT_PUBLIC_AVANA_BASE_CHAIN_ID", "31338")
    expect(isNetworkModeDeployed("anvil")).toBe(true)
    expect(isNetworkModeDeployed("ethereum-sepolia")).toBe(false)
    expect(isNetworkModeDeployed("sandbox")).toBe(true)

    vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "11155111")
    vi.stubEnv("NEXT_PUBLIC_AVANA_BASE_CHAIN_ID", "84532")
    expect(isNetworkModeDeployed("ethereum-sepolia")).toBe(true)
    expect(isNetworkModeDeployed("base-sepolia")).toBe(true)
    expect(isNetworkModeDeployed("anvil")).toBe(false)
  })

  it("keeps a switch on pages every mode has, and opens the product list from a market of one deployment", () => {
    expect(networkSwitchDestination("/borrow", "sandbox")).toBe("/borrow")
    expect(networkSwitchDestination("/dashboard", "base-sepolia")).toBe("/dashboard")
    expect(networkSwitchDestination("/umbrella", "ethereum-sepolia")).toBe("/umbrella")
    expect(networkSwitchDestination("/borrow/pool/raydium-sol-usdc", "ethereum-sepolia")).toBe("/borrow")
    expect(networkSwitchDestination("/lend/markets/usdc", "sandbox")).toBe("/lend")
    expect(networkSwitchDestination("/actions/borrow/supply", "sandbox")).toBe("/borrow")
    expect(networkSwitchDestination("/loop/markets/usdc-gho--gho", "base-sepolia")).toBe("/loop")
    expect(networkSwitchDestination("/sandbox/transactions/0xabc", "ethereum-sepolia")).toBe("/dashboard")
  })
})
