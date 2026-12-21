import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

/**
 * S7-121: a history page that fails was asked again every 15 seconds for as long as the page stayed open, one red console
 * line each time. It now waits longer after each failure, stops after four in a row, and asks nothing in a hidden tab.
 */
const WALLET = "0x00000000000000000000000000000000000000a1"
const older = vi.hoisted(() => vi.fn())
const HUB_ASSETS = vi.hoisted(() => [
  { chainId: 1, slug: "usdc", underlying: `0x${"c".repeat(40)}`, decimals: 6, lendReserves: [{ spoke: `0x${"b".repeat(40)}`, reserveId: "1" }] },
])

vi.mock("convex/react", () => ({
  useQuery: () => HUB_ASSETS,
  useAction: () => older,
  useConvexAuth: () => ({ isAuthenticated: true }),
}))
vi.mock("@/app/lib/chain/public-client", () => ({
  chainPublicClient: () => ({ readContract: async () => 0n, getBlockNumber: async () => 100n }),
}))
const activity = vi.hoisted(() => ({ rows: [] }))
vi.mock("@/app/lib/activity/use-wallet-activity", () => ({ useWalletActivity: () => activity }))
const session = vi.hoisted(() => ({ hydratePositions: () => {}, state: { markets: { usdc: { asset: { symbol: "USDC" } } } } }))
vi.mock("@/app/lib/avana-session/avana-sessions-context", () => ({ useLendSessionContext: () => session }))

import { useChainLendPositions } from "../use-chain-lend-positions"

const visibility = vi.spyOn(document, "visibilityState", "get")

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  older.mockReset()
  visibility.mockReturnValue("visible")
})
afterEach(() => vi.useRealTimers())

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

it("waits longer after each failed history page and stops after four", async () => {
  older.mockRejectedValue(new Error("Server Error"))
  const { unmount } = renderHook(() => useChainLendPositions(WALLET))
  await pass(0)
  expect(older).toHaveBeenCalledTimes(1)
  await pass(15_000)
  expect(older).toHaveBeenCalledTimes(2)
  await pass(15_000)
  expect(older).toHaveBeenCalledTimes(2)
  await pass(15_000)
  expect(older).toHaveBeenCalledTimes(3)
  await pass(60 * 60_000)
  expect(older).toHaveBeenCalledTimes(4)
  unmount()
})

it("asks nothing while the tab is hidden", async () => {
  visibility.mockReturnValue("hidden")
  older.mockRejectedValue(new Error("Server Error"))
  const { unmount } = renderHook(() => useChainLendPositions(WALLET))
  await pass(10 * 60_000)
  expect(older).not.toHaveBeenCalled()
  unmount()
})
