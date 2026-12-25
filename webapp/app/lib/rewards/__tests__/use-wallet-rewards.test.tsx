import { renderHook } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

const { useQuery } = vi.hoisted(() => ({ useQuery: vi.fn((..._args: unknown[]) => undefined as unknown) }))
vi.mock("convex/react", () => ({ useQuery }))
vi.mock("@/app/lib/convex/has-convex-client", () => ({ hasConvexClient: true }))

import { useWalletRewards } from "@/app/lib/rewards/use-wallet-rewards"

afterEach(() => useQuery.mockReset())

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
})
