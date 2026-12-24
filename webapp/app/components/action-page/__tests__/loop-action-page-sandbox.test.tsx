import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { LoopMarket, LoopPosition } from "@/app/lib/loop-system/types"
import type { LoopTransactionPreview } from "@/app/lib/loop-system/contracts"

const state = vi.hoisted(() => ({
  replace: vi.fn(),
  push: vi.fn(),
  previewTransaction: vi.fn(),
  session: null as unknown,
}))

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: state.push, replace: state.replace }),
  usePathname: () => "/actions/loop",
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
  useIsSandbox: () => true,
  isSandboxPage: () => true,
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (value: string) => value, language: "EN" }),
}))
vi.mock("@/app/components/action-page/action-flow-header", () => ({ ActionFlowHeader: () => null, ActionFlowSteps: () => null }))

import { LoopActionPageClient } from "@/app/components/action-page/loop-action-page-client"

const token = (symbol: string) => ({ address: "0x0000000000000000000000000000000000000010" as const, symbol, decimals: 18, priceUsd: 1 })

// The Sandbox's USDC / GHO loop market (one band, max 5.5x).
const market: LoopMarket = {
  id: "usdc-gho--GHO",
  chainId: 1,
  marketId: "17",
  integrationId: 0,
  poolSlug: "usdc-gho",
  poolId: `0x${"0".repeat(64)}`,
  hook: "0x0000000000000000000000000000000000000000",
  pairLabel: "USDC / GHO",
  token0: token("USDC"),
  token1: token("GHO"),
  debt: { ...token("GHO"), reserveId: "usdc-gho:GHO", borrowApy: 0.039 },
  feeMode: "stable",
  bands: [],
  tickLower: -887_272,
  tickUpper: 887_272,
  collateralFactor: 0.88,
  liquidationThreshold: 0.92,
  minHealthFactor: 1.12,
  maxLeverage: 5.5,
  swapFeeApr: 0.05,
  donations24hUsd: 0,
  netApyAtMax: 0.1,
  tvlUsd: 0,
  availableLiquidityUsd: null,
  status: "active",
}

// The owner's loop: $40,201.50 of USDC at 1.50x.
const held: LoopPosition = {
  id: "pos-1",
  marketSlug: market.poolSlug,
  chainId: 1,
  marketId: market.marketId,
  positionKey: `0x${"0".repeat(64)}`,
  tickLower: market.tickLower,
  tickUpper: market.tickUpper,
  liquidity: 1n,
  collateralValueUsd: 40_201.5,
  debtValueUsd: 13_400.5,
  healthFactor: 2.76,
  collateralFactor: 0.88,
  leverage: 1.5,
  debtReserveIds: [market.debt.reserveId],
  sharesAccount: false,
}

function preview(intent: Record<string, unknown>, after: { collateralValueUsd: number; debtValueUsd: number }): LoopTransactionPreview {
  const equity = after.collateralValueUsd - after.debtValueUsd
  return {
    intent,
    allowed: true,
    warnings: [],
    validationErrors: [],
    riskLabel: "safe",
    before: { collateralValueUsd: held.collateralValueUsd, debtValueUsd: held.debtValueUsd, leverage: 1.5, ltv: 0.33, healthFactor: 2.76, netApy: 0.06 },
    after: { ...after, leverage: after.collateralValueUsd / equity, ltv: after.debtValueUsd / after.collateralValueUsd, healthFactor: 1.6, netApy: 0.08 },
    stepCount: 1,
    collateralFactor: 0.88,
    amounts: { borrowedUsd: after.debtValueUsd - held.debtValueUsd, repaidUsd: 0, liquidityValueChangeUsd: 0, returnedUsd: 0 },
    rates: { swapFeeApr: 0.05, borrowApy: 0.039 },
    executionCostUsd: 0,
    otherSymbol: "USDC",
    trade: null,
    platformFee: { action: "loop", usd: 0 },
    reviewed: { chainId: 1, router: "0x0000000000000000000000000000000000000000", call: { functionName: "loop", args: [] }, deadline: 0, fee: null },
  } as unknown as LoopTransactionPreview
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
    openingBudgetUsd: () => 15_636,
    executeTransaction: vi.fn(),
  }
}

beforeEach(() => {
  state.previewTransaction.mockReset()
  state.previewTransaction.mockImplementation(async (intent: Record<string, unknown>) =>
    preview(intent, { collateralValueUsd: 101_158.55, debtValueUsd: 74_537.88 }),
  )
})
afterEach(cleanup)

describe("Sandbox Loop on a loop the wallet holds (SQ4)", () => {
  it("takes collateral to add, with the wallet's balance and Max, and quotes the top-up", async () => {
    state.session = sessionWith([held])
    render(<LoopActionPageClient kind="loop" initialMarketId={market.id} />)

    const field = screen.getByRole("textbox", { name: "Add collateral amount" })
    expect(field).not.toHaveAttribute("readonly")
    // Like Borrow's field: the typed dollars under it, no "Total collateral" detail (Josue, 23 Dec).
    expect(screen.queryByText(/Total collateral:/)).toBeNull()
    expect(screen.getByRole("button", { name: /Available/ })).toBeInTheDocument()

    fireEvent.change(field, { target: { value: "5000" } })
    await waitFor(() => expect(state.previewTransaction).toHaveBeenCalled(), { timeout: 2_000 })
    const intent = state.previewTransaction.mock.calls.at(-1)![0] as { actionType: string; positionId: string; targetLeverage: number }
    expect(intent.actionType).toBe("loop")
    expect(intent.positionId).toBe("sandbox-add:pos-1:5000")
    // The ruler holds the loop's own leverage: the top-up keeps it.
    expect(intent.targetLeverage).toBe(1.5)

    // Once the quote lands the field states the typed dollars only, and the Debt box carries no leverage line.
    await waitFor(() => expect(screen.getByText("$5,000.00")).toBeInTheDocument())
    expect(screen.getByTestId("loop-debt-card")).not.toHaveTextContent(/Leverage:/)
    expect(screen.getByTestId("action-footer-primary")).toBeEnabled()
  })

  // Ask AI's "Loop 500 USDC on USDC/USDT at 3x" opened on a held loop with Add collateral 0 and "Increase leverage" (QA).
  it("an amount in the link fills the field, so the card loops it in at the leverage asked", async () => {
    state.session = sessionWith([held])
    render(<LoopActionPageClient kind="loop" initialMarketId={market.id} initialAmount="500" initialLeverage="2" />)
    expect(screen.getByRole("textbox", { name: "Add collateral amount" })).toHaveValue("500")
    await waitFor(() => expect(state.previewTransaction).toHaveBeenCalled(), { timeout: 2_000 })
    const intent = state.previewTransaction.mock.calls.at(-1)![0] as { positionId: string }
    expect(intent.positionId).toBe("sandbox-add:pos-1:500")
    expect(screen.getByTestId("action-footer-primary")).not.toHaveTextContent("Increase leverage")
  })

  // The page's 3.14x (its Net APY's) and the slider's figure were both just "Leverage" (24 Dec).
  it("names the slider's figure as the visitor's own", () => {
    state.session = sessionWith([])
    render(<LoopActionPageClient kind="loop" initialMarketId={market.id} />)
    expect(screen.getByText("Your leverage")).toBeInTheDocument()
    // Josue, 23 Dec: no "Max" at the slider's end.
    expect(screen.queryByTestId("action-leverage-max")).toBeNull()
  })

  // Josue, 24 Dec: the pool's chip is its two icons only, on the full page, the market's sidebar and Ask AI's card.
  it("shows the pool as its two icons, with no letters", () => {
    state.session = sessionWith([])
    const { rerender } = render(<LoopActionPageClient kind="loop" initialMarketId={market.id} />)
    // What is seen: the pair's name is there for screen readers alone.
    const seen = () => {
      const card = screen.getAllByTestId("action-amount-card")[0]!.cloneNode(true) as HTMLElement
      card.querySelectorAll(".sr-only").forEach((node) => node.remove())
      return card.textContent
    }
    expect(seen()).not.toMatch(/LP|USDC|GHO/)
    rerender(<LoopActionPageClient kind="loop" embedded initialMarketId={market.id} />)
    expect(seen()).not.toMatch(/LP|USDC|GHO/)
    rerender(<LoopActionPageClient kind="loop" embedded sidebar initialMarketId={market.id} />)
    expect(seen()).not.toMatch(/LP|USDC|GHO/)
  })

  it("names the collateral the loop leaves on Review", async () => {
    state.session = sessionWith([held])
    render(<LoopActionPageClient kind="loop" initialMarketId={market.id} />)
    fireEvent.change(screen.getByRole("textbox", { name: "Add collateral amount" }), { target: { value: "5000" } })
    // The estimate shows at once with the button ignoring presses ("refreshing"); Review opens on the quote.
    await waitFor(
      () => {
        const button = screen.getByTestId("action-footer-primary")
        expect(button).toBeEnabled()
        expect(button).not.toHaveAttribute("data-look", "refreshing")
      },
      { timeout: 2_000 },
    )
    fireEvent.click(screen.getByTestId("action-footer-primary"))

    fireEvent.click(await screen.findByTestId("action-summary-more-toggle"))
    const row = (await screen.findByText("Total collateral")).closest("[data-testid], div")!.parentElement!
    // Both sides in full, to the cent (F4): never "$40,201.50 → $101.16K".
    expect(row).toHaveTextContent("$40,201.50→$101,158.55")
  })

  // Josue, 24 Dec: the card names the pool's LP as the form does; "You receive" names the token the Sandbox pays out.
  it("keeps the form's LP on a Sandbox close and names the token it pays out, each figure once", async () => {
    state.session = sessionWith([held])
    state.previewTransaction.mockImplementation(async (intent: Record<string, unknown>) => ({
      ...preview(intent, { collateralValueUsd: 0, debtValueUsd: 0 }),
      tokenCollateral: true,
      receives: [{ symbol: "USDC", amount: 26_800, usd: 26_800 }],
      amounts: { borrowedUsd: 0, repaidUsd: 13_400.5, liquidityValueChangeUsd: -40_201.5, returnedUsd: 26_800 },
    }))
    render(<LoopActionPageClient kind="close" initialMarketId={market.id} />)
    await waitFor(
      () => {
        const button = screen.getByTestId("action-footer-primary")
        expect(button).toBeEnabled()
        expect(button).not.toHaveAttribute("data-look", "refreshing")
      },
      { timeout: 2_000 },
    )
    fireEvent.click(screen.getByTestId("action-footer-primary"))

    const review = await screen.findByTestId("action-review-stage")
    // What was unwound and repaid reads once, as the collateral and the debt going to nothing.
    expect(within(review).getByText("Total collateral")).toBeInTheDocument()
    expect(within(review).getByText("Debt")).toBeInTheDocument()
    expect(within(review).queryByText("Debt repaid")).toBeNull()
    expect(within(review).queryByText("LP")).toBeNull()
    expect(within(review).getByTestId("metric-you-receive")).toHaveTextContent("26,800.00 USDC")
    expect(within(review).queryByText("Minimum received")).toBeNull()
  })
})
