import { act, cleanup, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const health = vi.hoisted(() => ({
  sandbox: false,
  signedIn: false,
  priceStatus: undefined as unknown,
  blockNumber: (async () => 1n) as () => Promise<bigint>,
}))

vi.mock("@/app/lib/convex/has-convex-client", () => ({ hasConvexClient: true }))
vi.mock("@/app/lib/monitoring/sentry-client", () => ({ captureException: vi.fn() }))
vi.mock("@/app/lib/convex/shared-client-query", () => ({
  useSharedQuery: (_query: unknown, args: unknown) => (args === "skip" ? undefined : health.priceStatus),
}))
// The published copy is out of reach here: the footer falls back to the live read above.
vi.mock("@/app/lib/convex/public-reads", () => ({
  PRICES_STALE_AFTER_MS: 600_000,
  usePublicRead: (_name: string, args: unknown) => (args ? { status: "failed" } : null),
}))
vi.mock("@/app/lib/network-mode/client", () => ({ useIsSandbox: () => health.sandbox }))
vi.mock("@/app/lib/siwe/use-siwe-auth", () => ({
  useSiweAuth: () => ({ isSignedIn: health.signedIn, authedWallet: null }),
}))
vi.mock("@/app/lib/web3/active-chain", () => ({ useActiveChainKey: () => "ethereum" }))
vi.mock("@/app/lib/chain/public-client", () => ({
  chainPublicClient: () => ({ getBlockNumber: () => health.blockNumber() }),
}))

import { MARKETS_LOAD_TIMEOUT_MS, resetMarketsOutageReport } from "@/app/lib/avana-session/use-markets-load-state"
import { SANDBOX_FAILURE_EVENT } from "@/app/lib/sandbox-mode/session-signals"
import { siteHealthOf, useSiteHealth } from "../site-health"

const NOW = 1_000_000_000
const fresh = (now = Date.now()) => ({ updatedAt: now - 60_000, staleAfterMs: 300_000, count: 4 })

beforeEach(() => {
  health.sandbox = false
  health.signedIn = false
  health.priceStatus = undefined
  health.blockNumber = async () => 1n
  resetMarketsOutageReport()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

// Empty-states spec, section 5 (Josue, 2 Dec 2026): "Operational" only when markets, wallet reads and prices load.
describe("siteHealthOf", () => {
  const ready = { markets: "ready" as const, walletReadsFailed: false, now: NOW }

  it("is unknown while the market data loads, and an outage when it can't load at all", () => {
    expect(siteHealthOf({ ...ready, markets: "loading", priceStatus: undefined })).toBeNull()
    expect(siteHealthOf({ ...ready, markets: "failed", priceStatus: undefined })).toBe("outage")
    expect(siteHealthOf({ ...ready, priceStatus: { ...fresh(NOW), count: 0 } })).toBe("outage")
  })

  it("is degraded when prices are stale, missing or unreadable, or a wallet read fails", () => {
    expect(siteHealthOf({ ...ready, priceStatus: { ...fresh(NOW), updatedAt: NOW - 300_001 } })).toBe("degraded")
    expect(siteHealthOf({ ...ready, priceStatus: { ...fresh(NOW), updatedAt: null } })).toBe("degraded")
    expect(siteHealthOf({ ...ready, priceStatus: null })).toBe("degraded")
    expect(siteHealthOf({ ...ready, priceStatus: fresh(NOW), walletReadsFailed: true })).toBe("degraded")
  })

  it("is operational when everything loads", () => {
    expect(siteHealthOf({ ...ready, priceStatus: fresh(NOW) })).toBe("operational")
  })
})

describe("useSiteHealth", () => {
  it("reads operational from fresh oracle prices", () => {
    health.priceStatus = fresh()
    const { result } = renderHook(() => useSiteHealth())
    expect(result.current).toBe("operational")
  })

  it("reads degraded from stale prices", () => {
    health.priceStatus = { ...fresh(), updatedAt: Date.now() - 660_000 }
    const { result } = renderHook(() => useSiteHealth())
    expect(result.current).toBe("degraded")
  })

  it("is unknown until the markets answer, and an outage once they time out", () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useSiteHealth())
    expect(result.current).toBeNull()
    act(() => {
      vi.advanceTimersByTime(MARKETS_LOAD_TIMEOUT_MS)
    })
    expect(result.current).toBe("outage")
  })

  it("reads degraded when a signed-in wallet's chain fails two checks in a row, not one", async () => {
    vi.useFakeTimers()
    health.priceStatus = fresh()
    health.signedIn = true
    health.blockNumber = async () => {
      throw new Error("rpc down")
    }
    const { result } = renderHook(() => useSiteHealth())
    await act(async () => undefined)
    expect(result.current).toBe("operational")
    await act(async () => {
      vi.advanceTimersByTime(10_000)
    })
    await act(async () => undefined)
    expect(result.current).toBe("degraded")
    vi.useRealTimers()
  })

  it("leaves a guest's health to the markets and prices", async () => {
    health.priceStatus = fresh()
    health.blockNumber = async () => {
      throw new Error("rpc down")
    }
    const { result } = renderHook(() => useSiteHealth())
    await act(async () => undefined)
    expect(result.current).toBe("operational")
  })

  it("reads Sandbox as operational until its engine fails to start", () => {
    health.sandbox = true
    const { result } = renderHook(() => useSiteHealth())
    expect(result.current).toBe("operational")
    act(() => {
      window.dispatchEvent(new CustomEvent(SANDBOX_FAILURE_EVENT))
    })
    expect(result.current).toBe("outage")
  })
})
