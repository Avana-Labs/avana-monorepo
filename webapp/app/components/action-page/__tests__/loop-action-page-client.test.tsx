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
}))

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: state.push, replace: state.replace }),
  usePathname: () => "/actions/loop/deleverage",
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
  useTranslation: () => ({ t: (value: string) => value, language: "EN" }),
}))
vi.mock("@/app/components/action-page/action-flow-header", () => ({ ActionFlowHeader: () => null, ActionFlowSteps: () => null }))

import { LoopActionPageClient, loopReviewLeadRows } from "@/app/components/action-page/loop-action-page-client"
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
  it("opens Deleverage without a market on the position picker, then configures the picked position", () => {
    state.session = sessionWith([position])
    render(<LoopActionPageClient kind="deleverage" />)

    const picker = screen.getByTestId("action-select-stage")
    expect(screen.queryByText("Reduce amount")).not.toBeInTheDocument()
    fireEvent.click(within(picker).getByText("USDC / USDT · #1"))

    expect(screen.queryByTestId("action-select-stage")).not.toBeInTheDocument()
    expect(screen.getByRole("textbox", { name: "Debt to repay amount" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Enter amount" })).toBeDisabled()
    expect(state.replace).toHaveBeenCalledWith(expect.stringContaining(`market=${market.id}`))
  })

  it("opens Loop without a market on the market picker", () => {
    state.session = sessionWith([])
    render(<LoopActionPageClient kind="loop" />)
    const picker = within(screen.getByTestId("action-select-stage"))
    // M7 (3 Dec 2026): a row names the pair alone, its debt under it. "Supply USDC / USDT · Borrow GHO" cut the pair
    // on a phone, and the page's title already names the action.
    expect(picker.getByText("USDC / USDT")).toBeInTheDocument()
    expect(picker.getByText("GHO")).toBeInTheDocument()
    expect(picker.queryByText(/Supply|Borrow/)).toBeNull()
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

  it("has no line repeating the missing LP, and the button names the LP it needs", () => {
    state.session = sessionWith([])
    render(<LoopActionPageClient kind="loop" embedded sidebar initialMarketId={market.id} />)

    // Empty-states spec: the button is the only text, with no "No LP yet" line over it (C29). #29 (Sepolia 16 Dec): a
    // funded wallet was told "Get test funds"; the button now names the missing LP.
    expect(screen.queryByTestId("action-status-line")).toBeNull()
    expect(screen.getByTestId("action-footer-primary")).toHaveTextContent(`No ${market.pairLabel} LP`)
    // Nothing under the action card.
    expect(screen.queryByTestId("action-empty-link")).toBeNull()
  })

  // S7-110: until the wallet's LP has been read, the button names no next step it may not need.
  it("says nothing about missing LP before the wallet's LP is read", () => {
    state.session = { ...sessionWith([]), positionsLoaded: false }
    render(<LoopActionPageClient kind="loop" embedded sidebar initialMarketId={market.id} />)
    const button = screen.getByTestId("action-footer-primary")
    expect(button).toBeDisabled()
    expect(button).not.toHaveTextContent(/LP|Swap|Get/)
  })

  // Empty-states capture (2 Dec 2026): the wallet held the pool's LP unpledged (pool 3-1's Pledge saw it) and Loop said
  // the wallet had none. A Loop acts on pledged LP only, so the next step pledges it.
  it("asks to pledge LP the wallet holds in one of the pool's bands, instead of saying it has none", () => {
    const band = { slug: "uni-v4-stable-usdc-usdt-1", marketId: market.marketId, integrationId: market.integrationId }
    state.session = { ...sessionWith([]), markets: [{ ...market, bands: [band] }] }
    state.borrowSession = {
      state: { accounts: { "0x00000000000000000000000000000000000000aa": { walletLpBalancesUsd6: { [band.slug]: 5_000_000n } } } },
    }
    try {
      render(
        <LoopActionPageClient
          kind="loop"
          embedded
          sidebar
          initialMarketId={market.id}
          closeHref={`/loop/markets/${market.id}`}
        />,
      )
      // D5: the line names the unpledged LP's value, and the pledge comes back to the Loop market page to open the loop.
      expect(screen.queryByTestId("action-status-line")).toBeNull()
      const cta = screen.getByRole("link", { name: "Pledge LP" })
      const href = new URL(cta.getAttribute("href") ?? "", "https://avana.test")
      expect(href.pathname).toBe("/actions/borrow/supply")
      expect(href.searchParams.get("market")).toBe(band.slug)
      expect(href.searchParams.get("return")).toBe(`/loop/markets/${market.id}`)
    } finally {
      state.borrowSession = null
    }
  })

  // 17 Dec Sepolia run: the Loop page crashed with React #310 ("more hooks than the previous render"). A hook sat
  // after the loading view's early return, so it ran only once the markets had arrived.
  it("goes from its loading view to the form without changing its hooks", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      state.session = { ...sessionWith([]), markets: [], marketsLoaded: false, isHydrated: false, positionsLoaded: false }
      const view = render(<LoopActionPageClient kind="loop" embedded sidebar initialMarketId={market.id} />)
      state.session = sessionWith([position])
      expect(() => view.rerender(<LoopActionPageClient kind="loop" embedded sidebar initialMarketId={market.id} />)).not.toThrow()
      expect(screen.getByTestId("action-footer-primary")).toHaveTextContent("Adjust leverage")
      expect(errors.mock.calls.flat().join(" ")).not.toMatch(/hooks/i)
    } finally {
      errors.mockRestore()
    }
  })

  // A link to a market that does not list (…3-104--usdc, 17 Dec) names the problem above the markets that do.
  it("says Market not found for an unknown market in the link, with the Loop markets to pick from", () => {
    state.session = sessionWith([])
    render(<LoopActionPageClient kind="loop" initialMarketId="sepolia-market-3-104--usdc" closeHref="/loop" />)
    expect(screen.getByText("Market not found")).toBeInTheDocument()
    expect(screen.getByPlaceholderText("Search markets")).toBeInTheDocument()
    expect(screen.queryByTestId("action-footer-primary")).toBeNull()
  })

  // Loop must work by itself (Josue, 17 Dec): an LP still in the wallet is a position Loop can act on at once. The
  // loop pledges it in the same wallet confirmation, so the card never sends the user to a Pledge page.
  it("loops an LP still in the wallet from this page, with no Pledge detour", () => {
    const band = { slug: "uni-v4-stable-usdc-usdt-1", marketId: market.marketId, integrationId: market.integrationId }
    const inWallet: LoopPosition = { ...position, debtValueUsd: 0, healthFactor: null, leverage: 1, debtReserveIds: [], liquidity: 0n, unpledged: true }
    state.session = { ...sessionWith([inWallet]), markets: [{ ...market, bands: [band] }] }
    state.borrowSession = {
      state: { accounts: { "0x00000000000000000000000000000000000000aa": { walletLpBalancesUsd6: { [band.slug]: 10_000_000_000n } } } },
    }
    try {
      render(<LoopActionPageClient kind="loop" embedded sidebar initialMarketId={market.id} closeHref={`/loop/markets/${market.id}`} />)
      expect(screen.queryByRole("link", { name: "Pledge LP" })).toBeNull()
      expect(screen.getByTestId("action-leverage-thumb")).toBeInTheDocument()
      expect(screen.getByTestId("action-footer-primary")).toHaveTextContent("Adjust leverage")
      expect(screen.getByTestId("action-footer-primary").tagName).toBe("BUTTON")
    } finally {
      state.borrowSession = null
    }
  })

  // D5: on the full Loop page the pledge returns to this Loop, which keeps its own close target.
  it("brings the full page's pledge back to the Loop action for the market", () => {
    const band = { slug: "uni-v4-stable-usdc-usdt-1", marketId: market.marketId, integrationId: market.integrationId }
    state.session = { ...sessionWith([]), markets: [{ ...market, bands: [band] }] }
    state.borrowSession = {
      state: { accounts: { "0x00000000000000000000000000000000000000aa": { walletLpBalancesUsd6: { [band.slug]: 2_500_000_000n } } } },
    }
    try {
      render(<LoopActionPageClient kind="loop" initialMarketId={market.id} closeHref={`/loop/markets/${market.id}`} />)
      expect(screen.queryByTestId("action-status-line")).toBeNull()
      const href = new URL(screen.getByRole("link", { name: "Pledge LP" }).getAttribute("href") ?? "", "https://avana.test")
      const back = new URL(href.searchParams.get("return") ?? "", "https://avana.test")
      expect(back.pathname).toBe("/actions/loop/loop")
      expect(back.searchParams.get("market")).toBe(market.id)
      expect(back.searchParams.get("return")).toBe(`/loop/markets/${market.id}`)
    } finally {
      state.borrowSession = null
    }
  })

  // C21 (3 Dec 2026): a 1.50x loop opened on the full page showed the ruler at 1x and the LP's value twice.
  describe("on a loop the wallet already holds", () => {
    const at150: LoopPosition = { ...position, debtValueUsd: 10_000 / 3, leverage: 1.5, healthFactor: 2.7 }

    it("starts the ruler at the position's leverage after a pick on the market picker", () => {
      state.session = sessionWith([at150])
      render(<LoopActionPageClient kind="loop" />)
      const picker = within(screen.getByTestId("action-select-stage"))
      // The held market's line leads with its debt, so a pool's markets (one per debt) still tell apart (M7).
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

describe("Loop quotes answer the inputs on screen (stale-quote P0)", () => {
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

    // The LP lowers the amount and presses Review before the new amount's quote lands (the QA race: $2,000, then $200).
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
    // The receipt states what was executed: the fresh quote's leverage, in a row (S7-50).
    await screen.findByTestId("action-success-stage")
    expect(screen.getByTestId("action-success-stage")).toHaveTextContent(`Leverage${fresh.after.leverage.toFixed(2)}×`)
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

// M18 (3 Dec 2026): Loop's Review showed the Collateral alone. It names the Debt, in its token as the form's Debt field
// reads it, and the Leverage the quote runs at, above the health factor.
describe("Loop Review states the debt and the leverage", () => {
  it("lists them in its one summary, under the health factor (S7-45)", async () => {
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
    // Each row reads before → after (pro.aave.com's position preview): the debt, the leverage and the net equity.
    // One line: the symbol once, no dollars (Josue, 18 Dec).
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
    // A closed loop has no leverage and no equity left to state (S7-32).
    expect(closed.map((row) => row.id)).toEqual(["review-collateral", "review-debt"])
    expect(rows[2]).toMatchObject({ before: "2.00×", after: "3.00×" })
    expect(rows[3]!.before).toContain("5,000")
    expect(rows[3]!.after).toContain("3,333.33")
    const healthFactor = within(review).getByText("Health factor")
    expect(debt.compareDocumentPosition(healthFactor) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy()
  })
})

// C24: the Loop card has no settings gear; the header's Settings → Max slippage is the one place to set it.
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
