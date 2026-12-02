import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { LoopMarket, LoopPosition } from "@/app/lib/loop-system/types"

const state = vi.hoisted(() => ({
  replace: vi.fn(),
  push: vi.fn(),
  previewTransaction: vi.fn(),
  session: null as unknown,
}))

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: state.push, replace: state.replace }),
  usePathname: () => "/actions/loop/deleverage",
}))
vi.mock("@/app/lib/avana-session/avana-sessions-context", () => ({
  useLoopSessionContext: () => state.session,
  useLoopSessionContextOptional: () => state.session,
}))
vi.mock("@/app/lib/loop-system/use-loop-cashflow", () => ({ useLoopPositionCashflow: () => null }))
vi.mock("@/app/lib/network-mode/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/network-mode/client")>()),
  useIsSandbox: () => false,
  isSandboxPage: () => false,
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (value: string) => value, language: "EN" }),
}))
vi.mock("@/app/components/action-page/action-flow-header", () => ({ ActionFlowHeader: () => null, ActionFlowSteps: () => null }))

import { LoopActionPageClient } from "@/app/components/action-page/loop-action-page-client"

const token = (symbol: string, address: string) => ({
  address: address as `0x${string}`,
  symbol,
  decimals: 6,
  priceUsd: 1,
})

const market: LoopMarket = {
  id: "chain-31337-market-3-8--gho",
  chainId: 31337,
  marketId: "3",
  integrationId: 1,
  poolSlug: "chain-31337-market-3",
  poolId: `0x${"1".repeat(64)}`,
  hook: "0x0000000000000000000000000000000000000003",
  pairLabel: "USDC / USDT",
  token0: token("USDC", "0x0000000000000000000000000000000000000010"),
  token1: token("USDT", "0x0000000000000000000000000000000000000011"),
  debt: { ...token("GHO", "0x0000000000000000000000000000000000000012"), reserveId: "8", borrowApy: 0.05 },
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

// $10,000 pledged with $570.67 of GHO debt: 1.06x, too close to 1x for a 0.1 ruler step.
const position: LoopPosition = {
  id: "loop:31337:3:0x01",
  marketSlug: market.poolSlug,
  chainId: 31337,
  marketId: "3",
  positionKey: `0x${"0".repeat(63)}1`,
  tickLower: -10,
  tickUpper: 10,
  liquidity: 1_000_000n,
  collateralValueUsd: 10_000,
  debtValueUsd: 570.67,
  healthFactor: 15,
  collateralFactor: 0.9,
  leverage: 10_000 / (10_000 - 570.67),
  debtReserveIds: ["8"],
  sharesAccount: false,
}

function sessionWith(positions: LoopPosition[]) {
  return {
    walletId: "0x00000000000000000000000000000000000000aa",
    markets: [market],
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

beforeEach(() => {
  state.replace.mockReset()
  state.push.mockReset()
  state.previewTransaction.mockReset()
  state.previewTransaction.mockImplementation(() => new Promise(() => undefined))
})
afterEach(cleanup)

describe("Loop action page", () => {
  it("opens Deleverage without a market on the position picker, then configures the picked position", () => {
    state.session = sessionWith([position])
    render(<LoopActionPageClient kind="deleverage" />)

    const picker = screen.getByTestId("action-select-stage")
    expect(screen.queryByText("Try a smaller amount")).not.toBeInTheDocument()
    fireEvent.click(within(picker).getByText("USDC / USDT · #1"))

    expect(screen.queryByTestId("action-select-stage")).not.toBeInTheDocument()
    expect(screen.getByRole("textbox", { name: "Debt to repay amount" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Enter an amount" })).toBeDisabled()
    expect(state.replace).toHaveBeenCalledWith(expect.stringContaining(`market=${market.id}`))
  })

  it("opens Loop without a market on the market picker", () => {
    state.session = sessionWith([])
    render(<LoopActionPageClient kind="loop" />)
    expect(within(screen.getByTestId("action-select-stage")).getByText(/USDC \/ USDT/)).toBeInTheDocument()
  })

  it("gives the sidebar Deleverage a repay input with Max that quotes a lower target leverage", async () => {
    state.session = sessionWith([position])
    render(
      <LoopActionPageClient
        kind="deleverage"
        embedded
        sidebar
        initialMarketId={market.id}
        onRequestClose={() => undefined}
      />,
    )

    // Close lives on its own tab: Deleverage's main action is the repay, not a close button.
    expect(screen.queryByTestId("loop-close-position")).not.toBeInTheDocument()
    expect(screen.getByTestId("action-footer-primary")).toHaveTextContent("Enter an amount")

    fireEvent.change(screen.getByRole("textbox", { name: "Debt to repay amount" }), { target: { value: "300" } })
    await waitFor(() => expect(state.previewTransaction).toHaveBeenCalled(), { timeout: 2_000 })
    const intent = state.previewTransaction.mock.calls.at(-1)![0] as { actionType: string; targetLeverage: number }
    expect(intent.actionType).toBe("deleverage")
    expect(intent.targetLeverage).toBeGreaterThan(1)
    expect(intent.targetLeverage).toBeLessThan(position.leverage)

    // Max repays all of the debt: the loop unwinds to 1x.
    fireEvent.click(screen.getByRole("button", { name: /Current debt/ }))
    await waitFor(
      () =>
        expect(
          (state.previewTransaction.mock.calls.at(-1)![0] as { targetLeverage: number }).targetLeverage,
        ).toBe(1),
      { timeout: 2_000 },
    )
  })

  it("names the missing LP and links to get it when the wallet has none in the market", () => {
    state.session = sessionWith([])
    render(<LoopActionPageClient kind="loop" embedded sidebar initialMarketId={market.id} />)

    expect(screen.getByTestId("action-footer-primary")).toHaveTextContent("No USDC / USDT LP in this wallet")
    // A local chain has no Uniswap page: the app's Swap page for the pool's tokens.
    expect(screen.getByRole("link", { name: "Swap for USDC / USDT" })).toHaveAttribute(
      "href",
      expect.stringMatching(/^\/swap\?to=usdc&return=/),
    )
  })
})
