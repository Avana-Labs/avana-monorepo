import { beforeEach, expect, it, vi } from "vitest"

/** Public reads have one copy shared by every server instance: a new instance asks Convex nothing it already has. */
const convex = vi.hoisted(() => ({ calls: [] as string[], fail: false, shared: new Map<string, Promise<unknown>>() }))
vi.mock("server-only", () => ({}))
vi.mock("next/cache", () => ({
  io: async () => undefined,
  unstable_cache: (read: () => Promise<unknown>, keyParts: readonly string[]) => () => {
    const key = JSON.stringify(keyParts)
    const kept = convex.shared.get(key)
    if (kept) return kept
    const value = read()
    convex.shared.set(key, value)
    value.catch(() => convex.shared.delete(key))
    return value
  },
}))
vi.mock("convex/browser", () => ({
  ConvexHttpClient: class {
    async query(query: unknown, args: unknown) {
      const { getFunctionName } = await import("convex/server")
      convex.calls.push(`${getFunctionName(query as never)}:${JSON.stringify(args)}`)
      if (convex.fail) throw new Error("Convex is down")
      return { rows: [{ slug: "usdc", tvl: 1n }] }
    }
  },
}))
vi.mock("@/app/lib/network-mode/server", () => ({ isSandboxRequest: async () => false, readNetworkMode: async () => null }))
vi.mock("@/app/lib/network-mode/modes", async (original) => ({
  ...(await original<typeof import("@/app/lib/network-mode/modes")>()),
  isNetworkModeRolloutEnabled: () => false,
}))

import { api } from "@/convex/_generated/api"
import { isShareableRead, publicConvexClient, resetSharedReads } from "../server-client"

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://example.convex.cloud")
  resetSharedReads()
  convex.shared.clear()
  Object.assign(convex, { calls: [], fail: false })
})

it("serves a new server instance from the shared copy, with no Convex call", async () => {
  const read = () => publicConvexClient()!.query(api.markets.listMarketSnapshots, {})
  await expect(read()).resolves.toEqual({ rows: [{ slug: "usdc", tvl: 1n }] })
  for (let instance = 0; instance < 5; instance++) {
    resetSharedReads()
    await expect(read()).resolves.toEqual({ rows: [{ slug: "usdc", tvl: 1n }] })
  }
  expect(convex.calls).toHaveLength(1)
})

it("reads Convex again when the shared copy is over a minute old", async () => {
  const read = () => publicConvexClient()!.query(api.markets.listMarketSnapshots, {})
  await read()
  const now = Date.now()
  const later = vi.spyOn(Date, "now").mockReturnValue(now + 61_000)
  try {
    resetSharedReads()
    await expect(read()).resolves.toEqual({ rows: [{ slug: "usdc", tvl: 1n }] })
    expect(convex.calls).toHaveLength(2)
  } finally {
    later.mockRestore()
  }
})

it("never keeps a failed read", async () => {
  convex.fail = true
  await expect(publicConvexClient()!.query(api.markets.listMarketSnapshots, {})).rejects.toThrow("Convex is down")
  expect(convex.shared.size).toBe(0)
  convex.fail = false
  resetSharedReads()
  await expect(publicConvexClient()!.query(api.markets.listMarketSnapshots, {})).resolves.toBeTruthy()
})

it("never shares a read that names a wallet", () => {
  expect(isShareableRead({ wallet: "0xabc" })).toBe(false)
  expect(isShareableRead({ owner: "0xabc", slug: "x" })).toBe(false)
  expect(isShareableRead({ slug: "usdc-usdt" })).toBe(true)
  expect(isShareableRead({})).toBe(true)
})
