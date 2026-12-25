import { renderHook } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

const { run, auth } = vi.hoisted(() => ({ run: vi.fn(async (..._args: unknown[]) => ({ status: "done" })), auth: { isAuthenticated: true } }))
vi.mock("convex/react", () => ({ useAction: () => run, useConvexAuth: () => auth }))
vi.mock("@/app/lib/convex/has-convex-client", () => ({ hasConvexClient: true }))

import { useHistoryBackfill } from "@/app/lib/rewards/use-history-backfill"
import type { WalletRewards } from "@/app/lib/rewards/use-wallet-rewards"

const WALLET = "0x00000000000000000000000000000000000000Aa"
const rewards = (historyChecked: boolean): WalletRewards => ({
  earnedPoints: 0,
  questPoints: 0,
  feePoints: 0,
  tenurePoints: 0,
  completedQuests: new Set(),
  historyChecked,
  availablePoints: 0,
  redemption: { pointsPerStep: 1000, bpsPerStep: 2, days: 30, maxBps: 4 },
  activeRedemptions: [],
})

beforeEach(() => {
  run.mockClear()
  auth.isAuthenticated = true
})

describe("history backfill trigger", () => {
  it("reads the history once when it has not been read, for the lower-case wallet", () => {
    const { rerender } = renderHook(({ r }) => useHistoryBackfill(WALLET, r), { initialProps: { r: rewards(false) } })
    rerender({ r: rewards(false) })
    expect(run).toHaveBeenCalledTimes(1)
    expect(run.mock.calls[0]![0]).toEqual({ wallet: WALLET.toLowerCase() })
  })
})
