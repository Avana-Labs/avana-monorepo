import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const request = vi.hoisted(() => ({ cookie: "ethereum-sepolia" }))
vi.mock("server-only", () => ({}))
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: request.cookie }) }) }))

import { networkWithoutSandboxMarket } from "../sandbox-only-market"

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_AVANA_SANDBOX_MODE", "1")
  vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "11155111")
  request.cookie = "ethereum-sepolia"
})
afterEach(() => vi.unstubAllEnvs())

describe("a Sandbox market's address on a chain network", () => {
  it("names the network that does not have it", async () => {
    await expect(networkWithoutSandboxMarket("pool", "uni-v2-weth-usdc")).resolves.toBe("Sepolia")
    await expect(networkWithoutSandboxMarket("lend", "gho")).resolves.toBe("Sepolia")
    await expect(networkWithoutSandboxMarket("loop", "eth-gho--gho")).resolves.toBe("Sepolia")
  })

  it("is null for an address no network has, a chain market's, a broken one, and in the Sandbox itself", async () => {
    for (const slug of ["zzz", "sepolia-market-9-99", "%E0%A4%A", "constructor"])
      await expect(networkWithoutSandboxMarket("pool", slug)).resolves.toBeNull()
    await expect(networkWithoutSandboxMarket("pool", "gho")).resolves.toBeNull()
    request.cookie = "sandbox"
    await expect(networkWithoutSandboxMarket("pool", "uni-v2-weth-usdc")).resolves.toBeNull()
  })
})
