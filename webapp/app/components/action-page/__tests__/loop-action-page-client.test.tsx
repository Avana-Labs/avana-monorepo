import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { LoopMarket, LoopPosition } from "@/app/lib/loop-system/types"
import type { LoopIntent, LoopTransactionPreview, LoopTransactionResult } from "@/app/lib/loop-system/contracts"

const state = vi.hoisted(() => ({
  replace: vi.fn(),
  push: vi.fn(),
  previewTransaction: vi.fn(),
  session: null as unknown,
  borrowSession: null as unknown,
  translate: (value: string) => value,
}))

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: state.push, replace: state.replace }),
  usePathname: () => "/actions/deleverage",
}))
vi.mock("@/app/lib/avana-session/avana-sessions-context", () => ({
  useLoopSessionContext: () => state.session,
  useLoopSessionContextOptional: () => state.session,
  useAvanaIdentity: () => ({ walletId: "0x00000000000000000000000000000000000000aa" }),
  useBorrowSessionContextOptional: () => state.borrowSession ?? null,
}))
vi.mock("@/app/lib/loop-system/use-loop-cashflow", () => ({ useLoopPositionCashflow: () => null }))
vi.mock("@/app/lib/network-mode/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/network-mode/client")>()),
  useIsSandbox: () => false,
  isSandboxPage: () => false,
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: state.translate, language: "EN" }),
}))
vi.mock("@/app/components/action-page/action-flow-header", () => ({ ActionFlowHeader: () => null, ActionFlowSteps: () => null }))

import { LoopActionPageClient, loopReviewLeadRows } from "@/app/components/action-page/loop-action-page-client"
import { loopOpeningLeverage } from "@/app/lib/loop-system/leverage-limits"
import { resetAppSettingsForTests, setAppSettings } from "@/app/lib/settings/app-settings"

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
    expect(screen.getByTestId("action-footer-primary")).toHaveTextContent("Enter amount")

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

  // A link to a market that does not list (…3-104--usdc) names the problem above the markets that do.
  it("says Market not found for an unknown market in the link, with the Loop markets to pick from", () => {
    state.session = sessionWith([])
    render(<LoopActionPageClient kind="loop" initialMarketId="sepolia-market-3-104--usdc" closeHref="/leverage" />)
    expect(screen.getByText("Market not found")).toBeInTheDocument()
    expect(screen.getByPlaceholderText("Search markets")).toBeInTheDocument()
    expect(screen.queryByTestId("action-footer-primary")).toBeNull()
  })

  // A 1.50x loop opened on the full page showed the ruler at 1x and the LP's value twice.
  describe("on a loop the wallet already holds", () => {
    const at150: LoopPosition = { ...position, debtValueUsd: 10_000 / 3, leverage: 1.5, healthFactor: 2.7 }

    it("starts the ruler at the position's leverage after a pick on the market picker", () => {
      state.session = sessionWith([at150])
      render(<LoopActionPageClient kind="loop" />)
      const picker = within(screen.getByTestId("action-select-stage"))
      // The held market's line leads with its debt, so a pool's markets (one per debt) still tell apart.
      expect(picker.getByTitle("GHO · Position · $10,000.00")).toBeInTheDocument()
      fireEvent.click(picker.getByText("USDC / USDT"))

      // Neutral until the user acts: the ruler at the loop's own 1.50x and the Debt empty.
      expect(screen.getByTestId("action-leverage-thumb").textContent).toBe("1.50×")
      expect(screen.getAllByText("1.50×").length).toBeGreaterThan(0)
      expect(screen.getByTestId("action-footer-primary")).toHaveTextContent("Adjust leverage")
      expect(state.previewTransaction).not.toHaveBeenCalled()
    })

    it("states the pledged LP's value once, in dollars", () => {
      state.session = sessionWith([at150])
      render(<LoopActionPageClient kind="loop" initialMarketId={market.id} />)

      // The amount card also draws an aria-hidden copy to fit the font: only shown text counts.
      const shown = (text: string) => screen.queryAllByText(text).filter((node) => !node.closest("[aria-hidden='true']"))
      expect(shown("$10,000.00")).toHaveLength(1)
      expect(shown("10,000")).toHaveLength(0)
      expect(screen.queryByText(/^Position/)).toBeNull()
      expect(screen.getByTestId("action-leverage-thumb").textContent).toBe("1.50×")
    })
  })
})

/** Quotes the test answers one by one, in the order the page asks for them. */
function controlledQuotes() {
  const requests: { intent: LoopIntent; resolve: (preview: LoopTransactionPreview) => void }[] = []
  let taken = 0
  state.previewTransaction.mockImplementation(
    (intent: LoopIntent) => new Promise<LoopTransactionPreview>((resolve) => requests.push({ intent, resolve })),
  )
  return {
    async next() {
      await waitFor(() => expect(requests.length).toBeGreaterThan(taken), { timeout: 2_000 })
      return requests[taken++]!
    },
  }
}

/** A quote for the intent: the position at the intent's target leverage, the call ready to sign. */
function quoteFor(intent: LoopIntent, base: LoopPosition): LoopTransactionPreview {
  const target = intent.targetLeverage ?? 1
  const debtAfter = base.collateralValueUsd - base.collateralValueUsd / target
  const snapshot = (debt: number, leverage: number) => ({
    collateralValueUsd: base.collateralValueUsd,
    debtValueUsd: debt,
    leverage,
    ltv: debt / base.collateralValueUsd,
    healthFactor: debt > 0 ? (base.collateralValueUsd * 0.9) / debt : ("infinity" as const),
    netApy: 0,
  })
  return {
    intent,
    allowed: true,
    warnings: [],
    validationErrors: [],
    riskLabel: "safe",
    before: snapshot(base.debtValueUsd, base.leverage),
    after: snapshot(debtAfter, target),
    stepCount: 1,
    collateralFactor: 0.9,
    amounts: {
      borrowedUsd: Math.max(0, debtAfter - base.debtValueUsd),
      repaidUsd: Math.max(0, base.debtValueUsd - debtAfter),
      liquidityValueChangeUsd: 0,
      returnedUsd: 0,
    },
    rates: { swapFeeApr: 0.0079, borrowApy: 0.05 },
    executionCostUsd: 0.1,
    otherSymbol: "USDT",
    trade: null,
    platformFee: { action: intent.actionType, usd: 0 },
    reviewed: {
      chainId: 31337,
      router: "0x0000000000000000000000000000000000000020",
      call: {} as never,
      deadline: 4_102_444_800,
      fee: null,
    },
  }
}

function executedAs(intent: LoopIntent): LoopTransactionResult {
  return {
    id: intent.id,
    hash: `0x${"ab".repeat(32)}`,
    status: "success",
    actionType: intent.actionType,
    timestamp: 0,
    chainId: 31337,
    feeIncluded: false,
  }
}

describe("Loop quotes answer the inputs on screen (no stale quotes)", () => {
  it("Deleverage: a changed amount keeps Review disabled until its own quote lands, and signs that quote", async () => {
    const quotes = controlledQuotes()
    const execute = vi.fn(async (intent: LoopIntent) => executedAs(intent))
    state.session = { ...sessionWith([position]), executeTransaction: execute }
    render(
      <LoopActionPageClient
        kind="deleverage"
        embedded
        sidebar
        initialMarketId={market.id}
        onRequestClose={() => undefined}
      />,
    )
    const field = screen.getByRole("textbox", { name: "Debt to repay amount" })
    const primary = () => screen.getByTestId("action-footer-primary")

    fireEvent.change(field, { target: { value: "500" } })
    const first = await quotes.next()
    await act(async () => first.resolve(quoteFor(first.intent, position)))
    await waitFor(() => expect(primary()).toHaveAttribute("data-look", "ready"))

    // The LP lowers the amount and presses Review before the new amount's quote lands (the race: $2,000, then $200).
    fireEvent.change(field, { target: { value: "50" } })
    expect(primary()).toHaveAttribute("aria-busy", "true")
    fireEvent.click(primary())
    expect(screen.queryByTestId("action-review-stage")).toBeNull()

    const second = await quotes.next()
    expect(second.intent.targetLeverage!).toBeGreaterThan(first.intent.targetLeverage!)
    expect(primary()).toHaveAttribute("aria-busy", "true")
    const fresh = quoteFor(second.intent, position)
    await act(async () => second.resolve(fresh))
    await waitFor(() => expect(primary()).toHaveAttribute("data-look", "ready"))

    fireEvent.click(primary())
    const review = await screen.findByTestId("action-review-stage")
    fireEvent.click(within(review).getByRole("button", { name: "Deleverage" }))

    await waitFor(() => expect(execute).toHaveBeenCalledTimes(1))
    expect(execute.mock.calls[0]![0]).toMatchObject({ targetLeverage: second.intent.targetLeverage })
    // The receipt states what was executed: the fresh quote's leverage, in a row.
    await screen.findByTestId("action-success-stage")
    expect(screen.getByTestId("action-success-stage")).toHaveTextContent(`Leverage${fresh.after.leverage.toFixed(2)}×`)
  })

  it.each(["You rejected the transaction.", "Cancelled in your wallet."])("reads %s as cancelled in another language", async (error) => {
    state.translate = (value) => `~${value}`
    try {
      const quotes = controlledQuotes()
      const execute = vi.fn(async (intent: LoopIntent) => ({ ...executedAs(intent), status: "failed" as const, error }))
      state.session = { ...sessionWith([position]), executeTransaction: execute }
      render(<LoopActionPageClient kind="deleverage" embedded sidebar initialMarketId={market.id} onRequestClose={() => undefined} />)
      fireEvent.change(screen.getByRole("textbox", { name: /Debt to repay/ }), { target: { value: "500" } })
      const first = await quotes.next()
      await act(async () => first.resolve(quoteFor(first.intent, position)))
      const primary = () => screen.getByTestId("action-footer-primary")
      await waitFor(() => expect(primary()).toHaveAttribute("data-look", "ready"))
      fireEvent.click(primary())
      await screen.findByTestId("action-review-stage")
      fireEvent.click(primary())
      expect(await screen.findByTestId("action-cancelled-notice")).toHaveTextContent("~Transaction cancelled")
      expect(screen.queryByTestId("action-failure-notice")).toBeNull()
    } finally {
      state.translate = (value) => value
    }
  })

  it("Loop: moving the ruler after a quote disables Review until the new target's quote lands", async () => {
    const quotes = controlledQuotes()
    const levered: LoopPosition = { ...position, debtValueUsd: 5_000, leverage: 2, healthFactor: 1.8 }
    state.session = sessionWith([levered])
    render(<LoopActionPageClient kind="loop" embedded sidebar initialMarketId={market.id} />)
    const ruler = screen.getByRole("slider")
    const primary = () => screen.getByTestId("action-footer-primary")

    fireEvent.change(ruler, { target: { value: "3" } })
    const first = await quotes.next()
    expect(first.intent.targetLeverage).toBe(3)
    await act(async () => first.resolve(quoteFor(first.intent, levered)))
    await waitFor(() => expect(["ready", "warning"]).toContain(primary().getAttribute("data-look")))

    fireEvent.change(ruler, { target: { value: "4" } })
    expect(primary()).toHaveAttribute("aria-busy", "true")

    const second = await quotes.next()
    expect(second.intent.targetLeverage).toBe(4)
    await act(async () => second.resolve(quoteFor(second.intent, levered)))
    await waitFor(() => expect(["ready", "warning"]).toContain(primary().getAttribute("data-look")))
  })
})

// At the ruler's end the slider, the review and the signed call are one leverage: the position's own band's maximum.
describe("Loop at the maximum leverage", () => {
  const band = (marketId: string, collateralFactor: number, maxLeverage: number) => ({
    slug: `band-${marketId}`,
    marketId,
    integrationId: 1,
    range: { kind: "custom" as const, lowerPct: 1, upperPct: 1 },
    tickLower: -10,
    tickUpper: 10,
    collateralFactor,
    maxLeverage,
    swapFeeApr: 0.0079,
    tvlUsd: 0,
  })
  // The position sits in the weaker band; the pool's best band allows more.
  const twoBands: LoopMarket = { ...market, bands: [band("3", 0.8, 3.66), band("9", 0.9, 10)] }
  const levered: LoopPosition = { ...position, debtValueUsd: 5_000, leverage: 2, healthFactor: 1.8, collateralFactor: 0.8 }

  it("stops the ruler at the band's maximum, quotes it, reviews it and signs that quote", async () => {
    const quotes = controlledQuotes()
    const execute = vi.fn(async (intent: LoopIntent) => executedAs(intent))
    state.session = { ...sessionWith([levered]), markets: [twoBands], executeTransaction: execute }
    render(<LoopActionPageClient kind="loop" embedded sidebar initialMarketId={market.id} />)
    const { loopMarketForBand } = await import("@/app/lib/loop-system/data")
    const { loopRulerMax } = await import("@/app/lib/loop-system/leverage-limits")
    const max = loopRulerMax(loopMarketForBand(twoBands, "3")!)
    expect(max).toBeLessThan(loopRulerMax(twoBands))

    fireEvent.change(screen.getByRole("slider"), { target: { value: "10" } })
    await waitFor(() => expect(screen.getByTestId("action-leverage-thumb").textContent).toBe(`${max.toFixed(2)}×`))
    let request = await quotes.next()
    while (request.intent.targetLeverage !== max) request = await quotes.next()
    // The chain's simulation lands a hair under the target.
    const quoted = quoteFor(request.intent, levered)
    const reviewed = { ...quoted, after: { ...quoted.after, leverage: max - 0.002 } }
    await act(async () => request.resolve(reviewed))
    const primary = () => screen.getByTestId("action-footer-primary")
    await waitFor(() => expect(["ready", "warning"]).toContain(primary().getAttribute("data-look")))
    fireEvent.click(primary())

    const review = await screen.findByTestId("action-review-stage")
    fireEvent.click(within(review).getByTestId("action-summary-more-toggle"))
    expect(within(review).getByTestId("metric-leverage")).toHaveTextContent(`${max.toFixed(2)}×`)
    fireEvent.click(within(review).getByRole("button", { name: "Increase leverage" }))

    await waitFor(() => expect(execute).toHaveBeenCalledTimes(1))
    expect(execute.mock.calls[0]![0]).toMatchObject({ targetLeverage: max })
    expect(execute.mock.calls[0]![1]).toBe(reviewed.reviewed)
    expect(await screen.findByTestId("action-success-stage")).toHaveTextContent(`Leverage${max.toFixed(2)}×`)
  })
})

// Loop's Review showed the Collateral alone. It names the Debt, in its token as the form's Debt field
// reads it, and the Leverage the quote runs at, above the health factor.
describe("Loop on an LP held at 1x", () => {
  const unlooped: LoopPosition = { ...position, debtValueUsd: 0, leverage: 1, healthFactor: null, debtReserveIds: [] }
  const at85: LoopMarket = { ...market, collateralFactor: 0.85, targetLeverage: 5 }
  const primary = () => screen.getByTestId("action-footer-primary")

  it("opens at the market's opening leverage, quoted, with Review ready", async () => {
    const quotes = controlledQuotes()
    state.session = { ...sessionWith([unlooped]), markets: [at85] }
    render(<LoopActionPageClient kind="loop" initialMarketId={market.id} />)

    const opening = loopOpeningLeverage(at85)
    expect(opening).toBe(2.17)
    expect(screen.getByTestId("action-leverage-thumb").textContent).toBe("2.17×")
    expect(primary()).not.toHaveTextContent("Adjust leverage")

    const first = await quotes.next()
    expect(first.intent).toMatchObject({ actionType: "loop", positionId: unlooped.id, targetLeverage: opening })
    await act(async () => first.resolve(quoteFor(first.intent, unlooped)))
    await waitFor(() => expect(primary()).toHaveAttribute("data-look", "ready"))
    fireEvent.click(primary())
    expect(await screen.findByTestId("action-review-stage")).toBeInTheDocument()
  })

  it("opens an embedded card at the leverage it was asked for", async () => {
    const quotes = controlledQuotes()
    state.session = { ...sessionWith([unlooped]), markets: [at85] }
    render(<LoopActionPageClient kind="loop" embedded initialMarketId={market.id} initialLeverage="1.8" />)

    expect(screen.getByTestId("action-leverage-thumb").textContent).toBe("1.80×")
    expect((await quotes.next()).intent.targetLeverage).toBe(1.8)
  })
})

describe("Loop Review states the debt and the leverage", () => {
  it("lists them in its one summary, under the health factor", async () => {
    const quotes = controlledQuotes()
    const levered: LoopPosition = { ...position, debtValueUsd: 5_000, leverage: 2, healthFactor: 1.8 }
    state.session = sessionWith([levered])
    render(<LoopActionPageClient kind="loop" embedded sidebar initialMarketId={market.id} />)
    fireEvent.change(screen.getByRole("slider"), { target: { value: "3" } })
    const first = await quotes.next()
    await act(async () => first.resolve(quoteFor(first.intent, levered)))
    const primary = screen.getByTestId("action-footer-primary")
    await waitFor(() => expect(primary).toBeEnabled())
    fireEvent.click(primary)

    const review = await screen.findByTestId("action-review-stage")
    // The debt card is above; its row is with the rest of the long list, under "Show more".
    fireEvent.click(within(review).getByTestId("action-summary-more-toggle"))
    // $10,000 at 3x leaves $6,666.67 of GHO debt: two decimals, a stablecoin.
    const debt = within(review).getByTestId("metric-debt")
    expect(debt).toHaveTextContent("6,666.67 GHO")
    expect(within(review).getByTestId("metric-leverage")).toHaveTextContent("3.00×")
    // Each row reads before → after: the debt, the leverage and the net equity.
    // One line: the symbol once, no dollars.
    expect(debt).toHaveTextContent("5,000.00→6,666.67 GHO")
    // One Debt row (token and dollars): the older "Position debt" dollar row is not in the review.
    expect(within(review).queryByTestId("metric-position-debt")).toBeNull()
    expect(within(review).getByTestId("metric-leverage")).toHaveTextContent("2.00×")
    const rows = loopReviewLeadRows(quoteFor(first.intent, levered), market)
    expect(rows.map((row) => row.id)).toEqual(["review-collateral", "review-debt", "review-leverage", "review-equity"])
    expect(rows[1]!.before).toBe("5,000.00 GHO")
    expect(rows[1]!.after).toBe("6,666.67 GHO ($6,666.67)")
    // Deleverage and Close reviews lead with the same rows: the debt and leverage fall, a close leaves no debt.
    const down = loopReviewLeadRows(quoteFor({ ...first.intent, actionType: "deleverage", targetLeverage: 1.5 }, levered), market)
    expect(down.map((row) => row.id)).toEqual(["review-collateral", "review-debt", "review-leverage", "review-equity"])
    expect(down[1]!.before).toBe("5,000.00 GHO")
    expect(down[1]!.after).toMatch(/^3,333\.33 GHO \(\$/)
    expect(down[2]).toMatchObject({ before: "2.00×", after: "1.50×" })
    const closed = loopReviewLeadRows(quoteFor({ ...first.intent, actionType: "close", targetLeverage: 1 }, levered), market)
    expect(closed[1]!.after).toMatch(/^0\.00 GHO \(\$0/)
    // A closed loop has no leverage and no equity left to state.
    expect(closed.map((row) => row.id)).toEqual(["review-collateral", "review-debt"])
    expect(rows[2]).toMatchObject({ before: "2.00×", after: "3.00×" })
    expect(rows[3]!.before).toContain("5,000")
    expect(rows[3]!.after).toContain("3,333.33")
    const healthFactor = within(review).getByText("Health factor")
    expect(debt.compareDocumentPosition(healthFactor) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy()
  })
})

// The Loop card has no settings gear; the header's Settings → Max slippage is the one place to set it.
describe("Loop slippage comes from the header Settings only", () => {
  afterEach(() => {
    window.localStorage.clear()
    resetAppSettingsForTests()
  })

  it("has no gear, and a Settings change re-quotes with the new max slippage", async () => {
    setAppSettings({ slippageBps: 100 })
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
    expect(screen.queryByTestId("action-settings-trigger")).toBeNull()

    fireEvent.change(screen.getByRole("textbox", { name: "Debt to repay amount" }), { target: { value: "300" } })
    await waitFor(() => expect(state.previewTransaction).toHaveBeenCalled(), { timeout: 2_000 })
    expect(state.previewTransaction.mock.calls.at(-1)![0]).toMatchObject({ slippageBps: 100 })

    act(() => setAppSettings({ slippageBps: 200 }))
    await waitFor(
      () => expect(state.previewTransaction.mock.calls.at(-1)![0]).toMatchObject({ slippageBps: 200 }),
      { timeout: 2_000 },
    )
  })
})

// The contract repays what the unwind swap yields, so the form states the quote's figures, not the typed ones.
describe("Reduce leverage states what the chain will repay", () => {
  it("greys the repay line while quoting, then shows the quoted repay and the leverage it ends at", async () => {
    const quotes = controlledQuotes()
    state.session = sessionWith([position])
    render(
      <LoopActionPageClient kind="deleverage" embedded sidebar initialMarketId={market.id} onRequestClose={() => undefined} />,
    )
    fireEvent.change(screen.getByRole("textbox", { name: "Debt to repay amount" }), { target: { value: "300" } })
    const card = screen.getByTestId("loop-debt-card")
    const first = await quotes.next()
    expect(within(card).getByTestId("action-usd-skeleton")).toBeInTheDocument()
    expect(within(card).queryByText("$300.00")).toBeNull()
    expect(screen.getByTestId("action-footer-primary")).not.toHaveTextContent("×")

    const quoted = quoteFor(first.intent, position)
    // The typed 300 aims at 1.03×; the quote ends at 1.02×.
    const after = { ...quoted.after, debtValueUsd: 150, leverage: 10_000 / (10_000 - 150) }
    await act(async () => first.resolve({ ...quoted, after, amounts: { ...quoted.amounts, repaidUsd: 296.5 } }))
    await waitFor(() => expect(card).toHaveTextContent("Repays 296.50 GHO"))
    expect(within(card).queryByTestId("action-usd-skeleton")).toBeNull()
    expect(screen.getByTestId("action-footer-primary")).toHaveTextContent("1.02×")
  })
})

// With no position there is nothing to send: no fee or gas line under the button, only the way to open one.
describe("Deleverage and Close with no position", () => {
  it.each(["deleverage", "close"] as const)("%s shows no cost line", async (kind) => {
    state.session = sessionWith([])
    render(<LoopActionPageClient kind={kind} embedded sidebar initialMarketId={market.id} onRequestClose={() => undefined} />)
    await act(async () => undefined)
    expect(screen.getByTestId("action-footer-primary")).toHaveTextContent("Open a position")
    expect(screen.queryByText(/Avana fee/)).toBeNull()
  })

  it("keeps the cost line while there is a position to close", async () => {
    state.session = sessionWith([position])
    render(<LoopActionPageClient kind="close" embedded sidebar initialMarketId={market.id} onRequestClose={() => undefined} />)
    await act(async () => undefined)
    expect(screen.getAllByText(/Avana fee/).length).toBeGreaterThan(0)
  })
})
