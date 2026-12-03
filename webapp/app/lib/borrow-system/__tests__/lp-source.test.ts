import { afterEach, describe, expect, it, vi } from "vitest"
import { isTestNetwork } from "@/app/lib/borrow-system/lp-source"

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
