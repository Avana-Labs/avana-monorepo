import { renderHook } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { PortfolioLendTabData } from "@/app/lib/data/providers/portfolio/types"

// The Earn and Leverage tabs on a Sandbox reload (opened by ?tab=): the tab's last values at once, never the loading
// frame until the Sandbox engine starts; and the deposits only at the live prices, as the hero's Deposited.
const app = vi.hoisted(() => ({
  lend: null as PortfolioLendTabData | null,
  positionsLoaded: false,
  pricesLive: false,
  price: 1,
  loops: { positions: [] as unknown[], positionsLoaded: false },
  borrow: { supplies: [] as unknown[], debts: [] as unknown[], loaded: false },
}))
const { identity, lendSession, loopSession, borrowSession } = vi.hoisted(() => ({
  identity: { walletId: "sandbox-wallet" },
  lendSession: () => ({ positionsLoaded: app.positionsLoaded, state: { markets: {} } }),
  loopSession: () => ({ positions: app.loops.positions, markets: [{ id: "m" }], marketsLoaded: true, positionsLoaded: app.loops.positionsLoaded }),
  borrowSession: { state: { markets: {} } },
}))
vi.mock("@/app/lib/avana-session/avana-sessions-provider", () => ({ useAvanaIdentity: () => identity, useLendSessionContext: lendSession }))
vi.mock("@/app/lib/avana-session/avana-sessions-context", () => ({
  useAvanaIdentity: () => identity,
  useLendSessionContext: lendSession,
  useLoopSessionContext: loopSession,
  useBorrowSessionContext: () => borrowSession,
  useBorrowSessionContextOptional: () => borrowSession,
}))
vi.mock("@/app/dashboard/use-dashboard-lend-live", () => ({ useDashboardLendLive: () => app.lend }))
vi.mock("@/app/lib/prices/token-prices-context", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useCanonicalPriceFor: () => () => app.price,
}))
vi.mock("@/app/portfolio-2/use-live-prices", () => ({ usePricesLive: () => app.pricesLive }))
vi.mock("@/app/lib/network-mode/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useSandboxPage: () => true,
}))
vi.mock("@/app/lib/convex/has-convex-client", () => ({ hasConvexClient: false }))
vi.mock("@/app/dashboard/dashboard-loop-tab", () => ({
  buildDashboardLoopRows: (positions: Array<{ id: string }>) =>
    positions.map((position) => ({ position, market: { id: "m", pairLabel: "USDC / USDT" }, netApyPct: 4 })),
}))
vi.mock("@/app/dashboard/_rewards-components/account-sections-shared", () => ({ buildLoopAvailableMarketRows: () => [] }))
vi.mock("@/app/lib/borrow-system/use-wallet-borrow-accounts", () => ({
  useWalletBorrowAccounts: () => ({ ...app.borrow, session: borrowSession, walletId: identity.walletId }),
}))
vi.mock("../borrow-groups", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  groupBorrowAccountsBySpoke: (supplies: Array<{ id: string }>) => supplies.map((supply) => ({ spokeId: supply.id, venue: "Uniswap v3", hub: "", accounts: [], lowestHealthFactor: 1.6, collateralUsd: 50_000, borrowedUsd: 20_000, availableUsd: 5_000 })),
}))

import { usePortfolioLendData } from "../tabs/earn-tab"
import { usePortfolioLoops } from "../tabs/loop-tab"
import { usePortfolioBorrow } from "../use-portfolio-borrow"

const deposit = (balance: number) => ({ id: "usdc", symbol: "USDC", balance, suppliedUsd: balance, apyPct: 4, status: "open" })
const lendTab = (balance: number) => ({ investments: [deposit(balance)], positions: [], strategyBuckets: [], history: [] }) as unknown as PortfolioLendTabData

afterEach(() => {
  Object.assign(app, { lend: null, positionsLoaded: false, pricesLive: false, price: 1, loops: { positions: [], positionsLoaded: false }, borrow: { supplies: [], debts: [], loaded: false } })
  window.sessionStorage.clear()
})

describe("the Earn tab", () => {
  it("shows the tab's last deposits on a reload while the engine starts", () => {
    Object.assign(app, { lend: lendTab(300_000), positionsLoaded: true, pricesLive: true, price: 0.99987 })
    renderHook(() => usePortfolioLendData()).unmount()
    Object.assign(app, { lend: null, positionsLoaded: false, pricesLive: false, price: 1 })
    const { result } = renderHook(() => usePortfolioLendData())
    expect(result.current.tabReady).toBe(true)
    expect(result.current.tabData?.investments[0]?.suppliedUsd).toBeCloseTo(299_961)
  })

  it("waits for the live prices: never Total deposited at the seed's, then at the live ones", () => {
    Object.assign(app, { lend: lendTab(300_000), positionsLoaded: true, pricesLive: false, price: 1 })
    const { result, rerender } = renderHook(() => usePortfolioLendData())
    expect(result.current.tabReady).toBe(false)
    Object.assign(app, { pricesLive: true, price: 0.99987 })
    rerender()
    expect(result.current.tabReady).toBe(true)
    expect(result.current.tabData?.investments[0]?.suppliedUsd).toBeCloseTo(299_961)
  })
})

describe("the Leverage tab", () => {
  it("shows the tab's last loops on a reload while the engine starts, liquidity and all", () => {
    app.loops = { positions: [{ id: "loop-1", marketSlug: "m", liquidity: 123_456_789_012_345_678_901n, collateralValueUsd: 30_000, debtValueUsd: 20_000, healthFactor: 1.4 }], positionsLoaded: true }
    renderHook(() => usePortfolioLoops()).unmount()
    app.loops = { positions: [], positionsLoaded: false }
    const { result } = renderHook(() => usePortfolioLoops())
    expect(result.current.loading).toBe(true)
    expect(result.current.tab.loading).toBe(false)
    expect(result.current.tab.rows[0]?.position.liquidity).toBe(123_456_789_012_345_678_901n)
    expect(result.current.tab.rows[0]?.position.healthFactor).toBe(1.4)
  })

  it("waits in a new tab", () => {
    const { result } = renderHook(() => usePortfolioLoops())
    expect(result.current.tab.loading).toBe(true)
  })
})

describe("the Borrow tab", () => {
  it("shows the tab's last accounts on a reload while the engine starts", () => {
    app.borrow = { supplies: [{ id: "spoke-1" }], debts: [], loaded: true }
    renderHook(() => usePortfolioBorrow()).unmount()
    app.borrow = { supplies: [], debts: [], loaded: false }
    const { result } = renderHook(() => usePortfolioBorrow())
    expect(result.current.loaded).toBe(false)
    expect(result.current.tabLoaded).toBe(true)
    expect(result.current.tabGroups.map((group) => [group.spokeId, group.borrowedUsd])).toEqual([["spoke-1", 20_000]])
  })

  it("waits in a new tab", () => {
    const { result } = renderHook(() => usePortfolioBorrow())
    expect(result.current.tabLoaded).toBe(false)
  })
})
