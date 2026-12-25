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
})
