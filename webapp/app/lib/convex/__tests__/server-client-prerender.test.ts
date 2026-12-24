import { afterEach, beforeEach, expect, it, vi } from "vitest"

/**
 * Next's prerender check (cacheComponents) reported `Math.random()` from the root layout (23 Dec): the Convex HTTP
 * client's constructor draws it, and the layout's price seed made one before anything marked the render as per
 * request. The client is now made only after `io()`, and never for the Sandbox, which reads its snapshot.
 */
const state = vi.hoisted(() => ({ order: [] as string[], mode: "sandbox" as string | null }))
vi.mock("server-only", () => ({}))
vi.mock("next/cache", () => ({
  io: async () => {
    state.order.push("io")
  },
}))
vi.mock("convex/browser", () => ({
  ConvexHttpClient: class {
    constructor() {
      state.order.push("client")
    }
    async query() {
      return null
    }
  },
}))
vi.mock("@/app/lib/network-mode/server", () => ({ readNetworkMode: async () => state.mode }))
vi.mock("@/app/lib/network-mode/modes", async (original) => ({
  ...(await original<typeof import("@/app/lib/network-mode/modes")>()),
  isNetworkModeRolloutEnabled: () => true,
  isNetworkModeDeployed: () => true,
}))

import { scopedPublicConvexClient } from "../server-client"

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://example.convex.cloud")
  state.order = []
})
afterEach(() => vi.unstubAllEnvs())

it("makes no Convex client for the Sandbox", async () => {
  state.mode = "sandbox"
  const { client, scopeKey } = await scopedPublicConvexClient()
  expect(client).not.toBeNull()
  expect(scopeKey).toBe("sandbox")
  expect(state.order).toEqual([])
})

it("makes a chain mode's client only after io()", async () => {
  state.mode = "ethereum-sepolia"
  const { scopeKey } = await scopedPublicConvexClient()
  expect(scopeKey).toBe("ethereum-sepolia:https://example.convex.cloud")
  expect(state.order[0]).toBe("io")
  expect(state.order).toContain("client")
})
