import { renderHook } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

const { useQuery } = vi.hoisted(() => ({ useQuery: vi.fn((..._args: unknown[]) => undefined as unknown) }))
vi.mock("convex/react", () => ({ useQuery }))
vi.mock("@/app/lib/convex/has-convex-client", () => ({ hasConvexClient: true }))
vi.mock("@/app/lib/network-mode/client", () => ({ useNetworkMode: () => "ethereum-sepolia" }))

import { useWalletRewards } from "@/app/lib/rewards/use-wallet-rewards"

afterEach(() => {
  useQuery.mockReset()
  window.localStorage.clear()
})

const WALLET = "0x00000000000000000000000000000000000000aa"
const SUMMARY = {
  earnedPoints: 120,
  questPoints: 100,
  feePoints: 20,
  tenurePoints: 0,
  completedQuests: ["connect-wallet"],
  historyChecked: false,
  availablePoints: 120,
  redemption: { pointsPerStep: 100, bpsPerStep: 0.2, days: 30, maxBps: 2 },
  activeRedemptions: [],
}

describe("wallet reward points", () => {
  it("reads nothing for a guest id and answers zero", () => {
    const { result } = renderHook(() => useWalletRewards("guest-1"))
    expect(result.current).toEqual({
      earnedPoints: 0,
      questPoints: 0,
      feePoints: 0,
      tenurePoints: 0,
      completedQuests: new Set(),
      historyChecked: true,
      availablePoints: 0,
      redemption: { pointsPerStep: 100, bpsPerStep: 0.2, days: 30, maxBps: 2 },
      activeRedemptions: [],
    })
    expect(useQuery.mock.calls.every((c) => c[1] === "skip")).toBe(true)
  })

  it("paints the points this device last read while the live read loads, without starting the backfill", () => {
    useQuery.mockImplementation(() => SUMMARY)
    renderHook(() => useWalletRewards(WALLET)).unmount()
    useQuery.mockImplementation(() => undefined)
    const { result } = renderHook(() => useWalletRewards(WALLET))
    expect(result.current?.availablePoints).toBe(120)
    expect(result.current?.completedQuests.has("connect-wallet")).toBe(true)
    expect(result.current?.historyChecked).toBe(true)
    // Shown, never spent: Redeem waits for the live read.
    expect(result.current?.kept).toBe(true)
    useQuery.mockImplementation(() => SUMMARY)
    const live = renderHook(() => useWalletRewards(WALLET))
    expect(live.result.current?.kept).toBeUndefined()
  })

  it("still loads on a first visit", () => {
    useQuery.mockImplementation(() => undefined)
    const { result } = renderHook(() => useWalletRewards(WALLET))
    expect(result.current).toBeUndefined()
  })
})
