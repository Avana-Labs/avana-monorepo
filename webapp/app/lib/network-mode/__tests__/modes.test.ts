import { afterEach, describe, expect, it, vi } from "vitest"
import {
  availableNetworkModes,
  DEFAULT_NETWORK_MODE,
  defaultChainMode,
  deployedChainModes,
  isNetworkModeDeployed,
  networkSwitchDestination,
  parseNetworkMode,
  SWITCH_CHAIN_MODE,
} from "../modes"

// R7: /onboarding switched a Sandbox tab to Ethereum Sepolia in a build without it; its market pages then 404'd.
describe("the chain mode a flow switches to on its own", () => {
  it("is Ethereum Sepolia, the constant's, now that Sepolia is deployed", () => {
    expect(SWITCH_CHAIN_MODE).toBe("ethereum-sepolia")
  })

  it("is Anvil in a developer build on the local chain, never the listed but undeployed Ethereum Sepolia", () => {
    vi.stubEnv("NEXT_PUBLIC_AVANA_HOSTED_BUILD", "")
    vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "31337")
    expect(deployedChainModes().map((mode) => mode.id)).toEqual(["anvil"])
    expect(defaultChainMode()).toBe("anvil")
  })

  it("is Ethereum Sepolia where that is the deployment, in a developer or a hosted build", () => {
    vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "11155111")
    vi.stubEnv("NEXT_PUBLIC_AVANA_HOSTED_BUILD", "")
    expect(defaultChainMode()).toBe("ethereum-sepolia")
    vi.stubEnv("NEXT_PUBLIC_AVANA_HOSTED_BUILD", "1")
    expect(defaultChainMode()).toBe("ethereum-sepolia")
  })

  it("is none when the build deploys no listed chain mode", () => {
    vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "1")
    expect(deployedChainModes()).toEqual([])
    expect(defaultChainMode()).toBeNull()
  })
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe("network modes", () => {
  it("lists Ethereum Sepolia and Sandbox in a developer build off the local chain, without Anvil", () => {
    vi.stubEnv("NEXT_PUBLIC_AVANA_HOSTED_BUILD", "")
    for (const chainId of ["11155111", "1"]) {
      vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", chainId)
      expect(availableNetworkModes().map((mode) => mode.label)).toEqual(["Ethereum Sepolia", "Sandbox"])
      expect(parseNetworkMode("anvil")).toBeNull()
    }
  })

  it("keeps Anvil for local development: listed in a developer build on the local chain, never a hosted one", () => {
    vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "31337")
    vi.stubEnv("NEXT_PUBLIC_AVANA_HOSTED_BUILD", "")
    expect(availableNetworkModes().map((mode) => mode.label)).toEqual(["Ethereum Sepolia", "Sandbox", "Anvil"])
    expect(parseNetworkMode("anvil")).toBe("anvil")
    vi.stubEnv("NEXT_PUBLIC_AVANA_HOSTED_BUILD", "1")
    expect(parseNetworkMode("anvil")).toBeNull()
  })

  it("lists Ethereum Sepolia and Sandbox in a hosted build, without Anvil", () => {
    vi.stubEnv("NEXT_PUBLIC_AVANA_HOSTED_BUILD", "1")
    expect(availableNetworkModes().map((mode) => mode.id)).toEqual(["ethereum-sepolia", "sandbox"])
    expect(parseNetworkMode("anvil")).toBeNull()
  })

  // Josue, 2 Dec 2026: the testnet is Sandbox plus Ethereum Sepolia; the Base Sepolia mode stays defined, unlisted.
  it("no longer lists Base Sepolia, so a saved Base Sepolia mode is not used", () => {
    for (const hosted of ["", "1"]) {
      vi.stubEnv("NEXT_PUBLIC_AVANA_HOSTED_BUILD", hosted)
      expect(availableNetworkModes().map((mode) => mode.id)).not.toContain("base-sepolia")
      expect(parseNetworkMode("base-sepolia")).toBeNull()
    }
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
    expect(networkSwitchDestination("/portfolio", "ethereum-sepolia")).toBe("/portfolio")
    expect(networkSwitchDestination("/umbrella", "ethereum-sepolia")).toBe("/umbrella")
    expect(networkSwitchDestination("/borrow/collateral/raydium-sol-usdc", "ethereum-sepolia")).toBe("/borrow")
    expect(networkSwitchDestination("/borrow/assets/uni-v3-stable:dai", "ethereum-sepolia")).toBe("/borrow")
    expect(networkSwitchDestination("/earn/assets/usdc", "sandbox")).toBe("/earn")
    // An action opens the page its Close goes to.
    expect(networkSwitchDestination("/actions/pledge", "sandbox")).toBe("/borrow")
    expect(networkSwitchDestination("/actions/deposit", "ethereum-sepolia")).toBe("/earn")
    expect(networkSwitchDestination("/actions/close", "sandbox")).toBe("/loop")
    expect(networkSwitchDestination("/actions/redeem", "sandbox")).toBe("/rewards")
    expect(networkSwitchDestination("/actions/unknown", "sandbox")).toBe("/portfolio")
    expect(networkSwitchDestination("/loop/markets/usdc-gho--gho", "sandbox")).toBe("/loop")
    expect(networkSwitchDestination("/sandbox/transactions/0xabc", "ethereum-sepolia")).toBe("/portfolio")
    // A receipt names a transaction on one network, so a switch leaves it for the Portfolio.
    expect(networkSwitchDestination(`/activity/0x${"a".repeat(64)}`, "ethereum-sepolia")).toBe("/portfolio")
    expect(networkSwitchDestination("/activity/sim_lend_abc123", "anvil")).toBe("/portfolio")
  })

  // UX10 (Josue, 5 Dec): Sandbox picked on the testnet's onboarding stayed on it, and the page switched back to Anvil.
  it("leaves the testnet's onboarding for Trade on a switch to Sandbox, and keeps it on a chain switch", () => {
    expect(networkSwitchDestination("/onboarding", "sandbox")).toBe("/")
    expect(networkSwitchDestination("/onboarding/", "sandbox")).toBe("/")
    expect(networkSwitchDestination("/onboarding", "anvil")).toBe("/onboarding")
    expect(networkSwitchDestination("/onboardings", "sandbox")).toBe("/onboardings")
  })
})
