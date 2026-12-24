import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const jar = vi.hoisted(() => ({ values: {} as Record<string, string> }))
vi.mock("server-only", () => ({}))
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (name in jar.values ? { value: jar.values[name] } : undefined) }),
}))

import { readNetworkMode } from "../server"

beforeEach(() => {
  jar.values = {}
  vi.stubEnv("NEXT_PUBLIC_AVANA_SANDBOX_MODE", "1")
  vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "11155111")
})
afterEach(() => vi.unstubAllEnvs())

describe("the network a request is rendered in", () => {
  it("is Sandbox for a new visitor", async () => {
    expect(await readNetworkMode()).toBe("sandbox")
  })

  it("is the last chain mode for a returning browser whose tab cookie is gone", async () => {
    jar.values = { avana_last_chain_mode: "ethereum-sepolia" }
    expect(await readNetworkMode()).toBe("ethereum-sepolia")
  })

  it("is the tab's own mode ahead of the last chain mode", async () => {
    jar.values = { avana_network_mode: "sandbox", avana_last_chain_mode: "ethereum-sepolia" }
    expect(await readNetworkMode()).toBe("sandbox")
  })

  it("is Sandbox when this build does not deploy the last chain mode, or does not know it", async () => {
    jar.values = { avana_last_chain_mode: "nowhere" }
    expect(await readNetworkMode()).toBe("sandbox")
    vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "31337")
    jar.values = { avana_last_chain_mode: "ethereum-sepolia" }
    expect(await readNetworkMode()).toBe("sandbox")
  })
})
