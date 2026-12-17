import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { LoopMarket, LoopPosition } from "@/app/lib/loop-system/types"

const state = vi.hoisted(() => ({
  replace: vi.fn(),
  push: vi.fn(),
  previewTransaction: vi.fn(),
  session: null as unknown,
  sandbox: false,
}))

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: state.push, replace: state.replace }),
  usePathname: () => "/actions/loop/deleverage",
}))
vi.mock("@/app/lib/avana-session/avana-sessions-context", () => ({
  useLoopSessionContext: () => state.session,
  useLoopSessionContextOptional: () => state.session,
  useAvanaIdentity: () => ({ walletId: "0x00000000000000000000000000000000000000aa" }),
  useBorrowSessionContextOptional: () => null,
}))
vi.mock("@/app/lib/loop-system/use-loop-cashflow", () => ({ useLoopPositionCashflow: () => null }))
vi.mock("@/app/lib/network-mode/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/network-mode/client")>()),
  useIsSandbox: () => state.sandbox,
  isSandboxPage: () => state.sandbox,
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (value: string) => value, language: "EN" }),
}))
vi.mock("@/app/components/action-page/action-flow-header", () => ({ ActionFlowHeader: () => null, ActionFlowSteps: () => null }))

import { LoopActionPageClient } from "@/app/components/action-page/loop-action-page-client"

const token = (symbol: string, index: number) => ({
  address: `0x${index.toString(16).padStart(40, "0")}` as `0x${string}`,
  symbol,
  decimals: 6,
  priceUsd: 1,
})

function loopMarket(pool: string, pairLabel: string, [token0, token1]: [string, string], index: number): LoopMarket {
  return {
    id: `${pool}--gho`,
    chainId: 31337,
    marketId: String(index),
    integrationId: 1,
    poolSlug: pool,
    poolId: `0x${String(index).repeat(64).slice(0, 64)}`,
    hook: "0x0000000000000000000000000000000000000003",
    pairLabel,
    token0: token(token0, index * 10),
    token1: token(token1, index * 10 + 1),
    debt: { ...token("GHO", index * 10 + 2), reserveId: "8", borrowApy: 0.05 },
    feeMode: "stable",
    bands: [],
    tickLower: -10,
    tickUpper: 10,
    collateralFactor: 0.9,
    minHealthFactor: 1.05,
    maxLeverage: 10,
    swapFeeApr: 0.0079,
    donations24hUsd: 0,
    netApyAtMax: 0,
    tvlUsd: 0,
    availableLiquidityUsd: null,
    status: "active",
  }
}

const MARKET_A = loopMarket("pool-a", "USDC / USDT", ["USDC", "USDT"], 1)
const MARKET_B = loopMarket("pool-b", "WETH / USDC", ["WETH", "USDC"], 2)
const MARKET_C = loopMarket("pool-c", "WBTC / USDC", ["WBTC", "USDC"], 3)

function loopPosition(
  market: LoopMarket,
  key: number,
  collateralValueUsd: number,
  debtValueUsd: number,
  healthFactor: number | null,
  sandbox: boolean,
): LoopPosition {
  const position: LoopPosition = {
    id: `loop:31337:${market.marketId}:0x${key}`,
    marketSlug: market.poolSlug,
    chainId: 31337,
    marketId: market.marketId,
    positionKey: `0x${key.toString(16).padStart(64, "0")}`,
    tickLower: -10,
    tickUpper: 10,
    liquidity: 1_000_000n,
    collateralValueUsd,
    debtValueUsd,
    healthFactor,
    collateralFactor: 0.9,
    leverage: debtValueUsd > 0 ? collateralValueUsd / (collateralValueUsd - debtValueUsd) : 1,
    debtReserveIds: debtValueUsd > 0 ? ["8"] : [],
    sharesAccount: false,
  }
  // The Sandbox's multiply engine also records when a loop opened and its liquidation price.
  return sandbox ? { ...position, openedAtMs: Date.UTC(2026, 10, 1), liquidationPriceUsd: 0.8 } : position
}

/** The wallet's loops: $10K on A and $30K on B with debt, $8K on C with none. */
function walletLoops(sandbox: boolean) {
  return {
    small: loopPosition(MARKET_A, 1, 10_000, 5_000, 1.8, sandbox),
    large: loopPosition(MARKET_B, 2, 30_000, 9_000, 2.7, sandbox),
    debtFree: loopPosition(MARKET_C, 3, 8_000, 0, null, sandbox),
  }
}

function sessionWith(positions: LoopPosition[]) {
  return {
    walletId: "0x00000000000000000000000000000000000000aa",
    markets: [MARKET_A, MARKET_B, MARKET_C],
    marketsLoaded: true,
    positions,
    positionsLoaded: true,
    transactionHistory: [],
    isPending: false,
    isHydrated: true,
    hydrateMarkets: vi.fn(),
    hydratePositionRefs: vi.fn(),
    createIntent: (input: Record<string, unknown>) => ({ id: "intent-1", requestedAt: 0, walletId: "0xaa", ...input }),
    previewTransaction: state.previewTransaction,
    readLive: vi.fn(),
    openingBudgetUsd: () => null,
    executeTransaction: vi.fn(),
  }
}

/** The position the page quotes Close on: the one it opened on. */
async function quotedPositionId() {
  await waitFor(() => expect(state.previewTransaction).toHaveBeenCalled(), { timeout: 2_000 })
  return (state.previewTransaction.mock.calls.at(-1)![0] as { positionId: string }).positionId
}

beforeEach(() => {
  state.replace.mockReset()
  state.push.mockReset()
  state.previewTransaction.mockReset()
  state.previewTransaction.mockImplementation(() => new Promise(() => undefined))
})
afterEach(cleanup)

describe.each([
  ["chain", false],
  ["Sandbox", true],
] as const)("C15 Loop Deleverage and Close pickers, %s loops", (_label, sandbox) => {
  const loops = walletLoops(sandbox)
  const positions = [loops.small, loops.debtFree, loops.large]

  beforeEach(() => {
    state.sandbox = sandbox
    state.session = sessionWith(positions)
  })

  it.each(["deleverage", "close"] as const)("%s lists the loops with debt, largest first, each with its health factor", (kind) => {
    render(<LoopActionPageClient kind={kind} />)
    const items = within(screen.getByTestId("action-select-stage"))
    const text = screen.getByTestId("action-select-stage").textContent ?? ""
    expect(text.indexOf("WETH / USDC")).toBeGreaterThan(-1)
    expect(text.indexOf("WETH / USDC")).toBeLessThan(text.indexOf("USDC / USDT"))
    // A loop with no debt has nothing to deleverage or close.
    expect(items.queryByText(/WBTC \/ USDC/)).toBeNull()
    expect(text).toContain("HF 2.70")
    expect(text).toContain("HF 1.80")
  })

  it("Close never stands in another loop for a linked debt-free one, and opens on a linked market's own loop", async () => {
    // Close on ETH/USDT at 1.00x closed cbBTC/WBTC (17 Dec Sandbox run): a debt-free loop has nothing to close.
    render(<LoopActionPageClient kind="close" initialMarketId={MARKET_C.id} />)
    await act(async () => undefined)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(state.previewTransaction).not.toHaveBeenCalled()
    cleanup()
    state.previewTransaction.mockClear()

    render(<LoopActionPageClient kind="close" initialMarketId={MARKET_A.id} />)
    await act(async () => undefined)
    expect(await quotedPositionId()).toBe(loops.small.id)
  })

  it("Close ignores a linked position that is not one of the wallet's loops", async () => {
    render(<LoopActionPageClient kind="close" initialMarketId={MARKET_A.id} initialPositionId="loop:31337:9:0x9" />)
    await act(async () => undefined)
    expect(await quotedPositionId()).toBe(loops.small.id)
    cleanup()
    state.previewTransaction.mockClear()

    render(<LoopActionPageClient kind="close" initialPositionId={loops.large.id} initialMarketId={MARKET_B.id} />)
    await act(async () => undefined)
    expect(await quotedPositionId()).toBe(loops.large.id)
  })
})
