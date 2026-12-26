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
vi.mock("@/app/lib/network-mode/client", () => ({ useSandboxPage: () => state.sandbox }))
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

// A daily wallet snapshot in Convex feeds Portfolio 2's chart on a chain.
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

  // The hero's Pledged and Staked follow the hover, so each point keeps them; the stored rows carry them back.
  it("sends pledged and staked with the point, and reads them back as the summary's extras", async () => {
    const day = Date.UTC(2026, 11, 1)
    state.rows = [{ day, netValueUsd: 900, suppliedUsd: 300, borrowedUsd: 50, lowestHealthFactor: 2, pledgedUsd: 70, stakedUsd: 20 }]
    const held = { ...figures, pledgedUsd: 80, stakedUsd: 25 }
    const { result } = renderHook(() => usePortfolioHistory(WALLET, held, label))
    expect(result.current.history.pledged).toEqual([{ time: day, value: 70, label: String(day) }])
    expect(result.current.history.staked).toEqual([{ time: day, value: 20, label: String(day) }])
    await act(async () => {
      vi.advanceTimersByTime(5_000)
    })
    expect(state.record).toHaveBeenCalledWith({ wallet: WALLET, ...held })
  })

  it("records nothing while a figure is still loading", async () => {
    state.balances = undefined
    renderHook(() => usePortfolioHistory(WALLET, figures, label))
    await act(async () => {
      vi.advanceTimersByTime(60_000)
    })
    expect(state.record).not.toHaveBeenCalled()
  })

  // A point taken before the loops or the Umbrella stake were in stayed on the chart as a false jump.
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
})

// Portfolio 2 in Sandbox is fully filled; never the "History appears here" note.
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

  // Measured on the live Portfolio: a new Sandbox tab had every figure at 0.9 s and showed its total at
  // 1.9 s. The hero waited out the second in which the history's figures are left to settle before they are kept.
  it("draws the history the moment the figures are ready, and keeps it a second later on the figures as they then stand", async () => {
    state.sandbox = true
    const view = renderHook(({ now }) => usePortfolioHistory(WALLET, now, label), { initialProps: { now: figures } })
    // No wait: the hero opens with the figures.
    expect(view.result.current.pending).toBe(false)
    expect(view.result.current.history.netValue.length).toBeGreaterThan(365)
    expect(view.result.current.history.netValue.at(-1)!.value).toBeCloseTo(figures.netValueUsd, 6)
    expect(sessionStorage.getItem(SANDBOX_ANCHOR_KEY)).toBeNull()

    // A price lands inside that second: the history follows it, and that is what the session keeps.
    const repriced = { ...figures, netValueUsd: 1_010 }
    view.rerender({ now: repriced })
    expect(view.result.current.history.netValue.at(-1)!.value).toBeCloseTo(1_010, 6)
    const before = view.result.current.history.netValue
    await act(async () => {
      vi.advanceTimersByTime(1_000)
    })
    expect(JSON.parse(sessionStorage.getItem(SANDBOX_ANCHOR_KEY)!)).toMatchObject({ wallet: WALLET, figures: repriced })
    // Keeping it changes nothing on screen: the same times, the same values.
    expect(view.result.current.pending).toBe(false)
    expect(view.result.current.history.netValue).toEqual(before)

    // Later moves leave the kept past alone.
    view.rerender({ now: { ...figures, netValueUsd: 9_999 } })
    expect(view.result.current.history.netValue.at(-1)!.value).toBeCloseTo(1_010, 6)
  })
})

describe("usePortfolioHistory after a refresh", () => {
  it("draws the chart this device last drew while the history loads again", () => {
    const day = Date.UTC(2026, 11, 1)
    state.rows = [{ day, netValueUsd: 900, suppliedUsd: 300, borrowedUsd: 50, lowestHealthFactor: 2 }]
    const first = renderHook(() => usePortfolioHistory(WALLET, figures, label))
    expect(first.result.current.pending).toBe(false)
    first.unmount()

    state.rows = undefined
    const { result } = renderHook(() => usePortfolioHistory(WALLET, figures, label))
    expect(result.current.pending).toBe(false)
    expect(result.current.history.netValue.map((point) => point.value)).toContain(900)
  })

  it("keeps the last chart through a signed-out frame, which reads no history", () => {
    const day = Date.UTC(2026, 11, 1)
    state.rows = [{ day, netValueUsd: 900, suppliedUsd: 300, borrowedUsd: 50, lowestHealthFactor: 2 }]
    renderHook(() => usePortfolioHistory(WALLET, figures, label)).unmount()

    state.authenticated = false
    renderHook(() => usePortfolioHistory(WALLET, figures, label)).unmount()

    state.authenticated = true
    state.rows = undefined
    const { result } = renderHook(() => usePortfolioHistory(WALLET, figures, label))
    expect(result.current.history.netValue.map((point) => point.value)).toContain(900)
  })

  it("still waits on a first visit", () => {
    state.rows = undefined
    const { result } = renderHook(() => usePortfolioHistory(WALLET, figures, label))
    expect(result.current.pending).toBe(true)
  })
})
