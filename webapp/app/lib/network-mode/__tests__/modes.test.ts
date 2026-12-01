import { afterEach, describe, expect, it, vi } from "vitest"
import {
  availableNetworkModes,
  DEFAULT_NETWORK_MODE,
  isNetworkModeDeployed,
  parseNetworkMode,
  switchHeadline,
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

  it("opens on Ethereum Sepolia", () => {
    expect(DEFAULT_NETWORK_MODE).toBe("ethereum-sepolia")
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

  it("names the switch by its destination", () => {
    expect(switchHeadline("sandbox")).toBe("Opening Sandbox…")
    expect(switchHeadline("ethereum-sepolia")).toBe("Switching to Ethereum Sepolia…")
  })
})
