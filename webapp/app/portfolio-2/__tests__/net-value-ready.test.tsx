import { renderHook } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({ sandbox: true, sessions: null as unknown }))

vi.mock("@/app/dashboard/use-dashboard-portfolio-summary", () => ({
  useDashboardPortfolioSummary: () => ({ netValueUsd: 1_000, ready: true }),
}))
vi.mock("@/app/lib/network-mode/client", () => ({ useIsSandbox: () => state.sandbox }))
vi.mock("@/app/lib/umbrella/use-umbrella-stakes", () => ({ useUmbrellaStakes: () => ({ totalUsd: 10, loaded: true }) }))
vi.mock("@/app/lib/avana-session/avana-sessions-context", () => ({ useOptionalAvanaSessions: () => state.sessions }))

import { usePortfolioNetValue } from "../use-net-value"

const loop = { markets: [{}], positions: [], marketsLoaded: true, positionsLoaded: false }

beforeEach(() => Object.assign(state, { sandbox: true, sessions: null }))

// S7-16: the account sheet showed net value about $250K short until the Sandbox's loops arrived.
describe("usePortfolioNetValue", () => {
  it("waits for the Sandbox's loops", () => {
    state.sessions = { loop }
    const { result, rerender } = renderHook(() => usePortfolioNetValue("0x1"))
    expect(result.current.ready).toBe(false)
    state.sessions = { loop: { ...loop, positionsLoaded: true } }
    rerender()
    expect(result.current).toEqual({ netValueUsd: 1_010, ready: true })
  })

  it("does not wait for loops on a chain", () => {
    state.sandbox = false
    expect(renderHook(() => usePortfolioNetValue("0x1")).result.current.ready).toBe(true)
  })
})
