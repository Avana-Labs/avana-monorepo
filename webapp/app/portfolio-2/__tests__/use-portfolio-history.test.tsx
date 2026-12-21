import { act, cleanup, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({
  sandbox: false,
  authenticated: true,
  loaded: true,
  balances: [] as unknown[] | undefined,
  rows: undefined as unknown[] | undefined,
  record: vi.fn(async () => ({ day: 0 })),
  queryArgs: [] as unknown[],
}))

vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: state.authenticated, isLoading: false }),
  useQuery: (_ref: unknown, args: unknown) => {
    state.queryArgs.push(args)
    return args === "skip" ? undefined : state.rows
  },
  useMutation: () => state.record,
}))
vi.mock("@/app/lib/convex/has-convex-client", () => ({ hasConvexClient: true }))
vi.mock("@/app/lib/network-mode/client", () => ({ isSandboxPage: () => state.sandbox }))
vi.mock("@/app/lib/avana-session/avana-sessions-context", () => ({
  useBorrowSessionContextOptional: () => ({ positionsLoaded: state.loaded }),
  useLendSessionContextOptional: () => ({ positionsLoaded: state.loaded }),
  useLoopSessionContextOptional: () => ({ positionsLoaded: state.loaded }),
}))
vi.mock("@/app/lib/swap-system/use-convex-wallet-balances", () => ({ useConvexProductWalletBalances: () => state.balances }))
vi.mock("../chart/use-borrow-history", () => ({ useBorrowHistory: () => ({ borrowed: [], loading: false }) }))

import { SANDBOX_ANCHOR_KEY, usePortfolioHistory } from "../chart/use-portfolio-history"

const WALLET = "0x00000000000000000000000000000000000000aa"
const label = (time: number) => String(time)
const figures = { netValueUsd: 1_000, suppliedUsd: 400, borrowedUsd: 100, lowestHealthFactor: 1.7 }

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] })
  vi.setSystemTime(Date.UTC(2026, 11, 2, 12))
  localStorage.clear()
  sessionStorage.clear()
  Object.assign(state, { sandbox: false, authenticated: true, loaded: true, balances: [], rows: [], queryArgs: [] })
  state.record.mockClear()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

// Josue (2 Dec 2026): a daily wallet snapshot in Convex feeds Portfolio 2's chart on a chain.
describe("usePortfolioHistory on a chain", () => {
  it("records today's figures once every one has loaded and settled, and once a day only", async () => {
    const { unmount } = renderHook(() => usePortfolioHistory(WALLET, figures, label))
    expect(state.record).not.toHaveBeenCalled()
    await act(async () => {
      vi.advanceTimersByTime(5_000)
    })
    expect(state.record).toHaveBeenCalledTimes(1)
    expect(state.record).toHaveBeenCalledWith({ wallet: WALLET, ...figures })
    unmount()

    // Same day, another visit: no second write.
    renderHook(() => usePortfolioHistory(WALLET, figures, label))
    await act(async () => {
      vi.advanceTimersByTime(10_000)
    })
    expect(state.record).toHaveBeenCalledTimes(1)
  })

  it("records nothing while a figure is still loading", async () => {
    state.balances = undefined
    renderHook(() => usePortfolioHistory(WALLET, figures, label))
    await act(async () => {
      vi.advanceTimersByTime(60_000)
    })
    expect(state.record).not.toHaveBeenCalled()
  })

  // S7-16: a point taken before the loops or the Umbrella stake were in stayed on the chart as a false jump.
  it("records nothing until the headline itself has settled", async () => {
    const view = renderHook(({ settled }) => usePortfolioHistory(WALLET, figures, label, settled), {
      initialProps: { settled: false },
    })
    await act(async () => {
      vi.advanceTimersByTime(60_000)
    })
    expect(state.record).not.toHaveBeenCalled()
    view.rerender({ settled: true })
    await act(async () => {
      vi.advanceTimersByTime(5_000)
    })
    expect(state.record).toHaveBeenCalledTimes(1)
  })

  it("draws the stored days and waits while they load", () => {
    state.rows = undefined
    const loading = renderHook(() => usePortfolioHistory(WALLET, figures, label))
    expect(loading.result.current.pending).toBe(true)
    loading.unmount()

    const day = Date.UTC(2026, 11, 1)
    state.rows = [{ day, netValueUsd: 900, suppliedUsd: 300, borrowedUsd: 50, lowestHealthFactor: 2 }]
    const { result } = renderHook(() => usePortfolioHistory(WALLET, figures, label))
    expect(result.current.pending).toBe(false)
    expect(result.current.history.netValue).toEqual([{ time: day, value: 900, label: String(day) }])
  })

  it("reads nothing for a wallet that is not signed in", () => {
    state.authenticated = false
    renderHook(() => usePortfolioHistory(WALLET, figures, label))
    expect(state.queryArgs.every((args) => args === "skip")).toBe(true)
  })
})

// Josue (2 Dec 2026): Portfolio 2 in Sandbox is fully filled; never the "History appears here" note.
describe("usePortfolioHistory in Sandbox", () => {
  it("waits for the figures, then draws a seeded year ending on them and keeps it for the session", async () => {
    state.sandbox = true
    state.loaded = false
    const first = renderHook(() => usePortfolioHistory(WALLET, figures, label))
    expect(first.result.current.pending).toBe(true)

    state.loaded = true
    first.rerender()
    await act(async () => {
      vi.advanceTimersByTime(1_000)
    })
    expect(first.result.current.pending).toBe(false)
    expect(first.result.current.history.netValue.length).toBeGreaterThan(365)
    expect(first.result.current.history.netValue.at(-1)!.value).toBeCloseTo(figures.netValueUsd, 6)
    expect(JSON.parse(sessionStorage.getItem(SANDBOX_ANCHOR_KEY)!)).toMatchObject({ wallet: WALLET, figures })
    first.unmount()

    // A reload in the same session draws the same history at once, ending on the first figures.
    const later = renderHook(() => usePortfolioHistory(WALLET, { ...figures, netValueUsd: 5_000 }, label))
    expect(later.result.current.pending).toBe(false)
    expect(later.result.current.history.netValue.at(-1)!.value).toBeCloseTo(figures.netValueUsd, 6)
    expect(state.record).not.toHaveBeenCalled()
  })
})
