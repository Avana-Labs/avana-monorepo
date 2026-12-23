import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { SidebarSwapAction } from "@/app/components/action-page/sidebar-swap-action"
import { SwapSessionContext } from "@/app/lib/avana-session/avana-sessions-context"
import { sandboxSwapCalls } from "@/app/lib/sandbox-mode/swap-bridge"
import { TokenPricesContext } from "@/app/lib/prices/token-prices-context"
import { MockSwapProvider } from "@sandbox/app/lib/swap-system/quote-provider"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (value: string) => value }) }))
vi.mock("@/app/lib/currency/use-currency", () => ({
  useCurrency: () => ({ exact: (value: number) => `$${value.toFixed(2)}` }),
}))

const WALLET = "sandbox-wallet"

/** The Sandbox's swap session as the app's screens get it (`SandboxSessionProviders`). */
function sandboxSwapSession(balances: Record<string, number>) {
  const engine = new MockSwapProvider()
  const quote = vi.fn((request: Record<string, unknown>) => engine.getQuote({ ...(request as never), walletId: WALLET }))
  return {
    walletId: WALLET,
    isHydrated: true,
    swapsAvailable: true,
    walletBalances: Object.entries(balances).map(([assetId, amount]) => ({
      id: `${WALLET}:${assetId}`,
      walletId: WALLET,
      assetId,
      amount,
      sourceType: "wallet",
    })),
    transactionHistory: [],
    requiresApproval: () => false,
    approve: vi.fn(),
    hydrateBalances: vi.fn(),
    ...sandboxSwapCalls({ getQuote: quote, getIndicativeQuote: quote, executeSwap: vi.fn() }),
  } as never
}

/** The Sandbox oracle's prices, keyed as the price context keys them. */
const PRICES = { eth: 3_000, usdc: 1, gho: 1, wbtc: 90_000 }

function renderTab(symbols: string[], balances: Record<string, number>) {
  return render(
    <TokenPricesContext.Provider value={PRICES}>
      <SwapSessionContext.Provider value={sandboxSwapSession(balances)}>
        <SidebarSwapAction symbols={symbols} returnHref="/earn/assets/test" />
      </SwapSessionContext.Provider>
    </TokenPricesContext.Provider>,
  )
}

const sellAsset = () => screen.getByRole("button", { name: /^Sell asset/ })
const buyAsset = () => screen.getByRole("button", { name: /^Buy asset/ })

afterEach(cleanup)

// Josue, 2 Dec 2026, Sandbox on the local stack: the detail pages' Swap tab.
describe("a detail page's Swap tab", () => {
  it("buys the market's asset and sells another token, with an empty amount and no error", () => {
    renderTab(["ETH"], { eth: 7.526554, usdc: 2_500 })
    expect(buyAsset()).toHaveTextContent("ETH")
    expect(sellAsset()).toHaveTextContent("USDC")
    expect(screen.getByLabelText("Sell")).toHaveValue("")
    expect(screen.getByLabelText("Sell")).toHaveAttribute("placeholder", "0")
    expect(screen.queryByTestId("action-status-line")).toBeNull()
    expect(screen.queryByText(/Invalid amount/)).toBeNull()
  })

  it("sells the wallet's largest other balance when it holds no USDC", () => {
    renderTab(["ETH"], { eth: 7.526554, gho: 300, wbtc: 0.5 })
    expect(buyAsset()).toHaveTextContent("ETH")
    expect(sellAsset()).toHaveTextContent("WBTC")
  })

  // frxUSD: the Swap form trades EURC, DAI, crvUSD and cbBTC since R2#15 (23 Dec), so a market of none of its tokens.
  it("leaves Sell at 0 on a market whose token the Swap form does not trade", () => {
    renderTab(["frxUSD"], { eth: 7.528554 })
    expect(buyAsset()).toHaveTextContent("Select token")
    expect(sellAsset()).toHaveTextContent("ETH")
    // The balance is a line under the field, never the field's value.
    expect(screen.getByRole("button", { name: /^Balance:/ })).toHaveTextContent("7.53")
    expect(screen.getByLabelText("Sell")).toHaveValue("")
  })

  it("fills the balance less the gas reserve only when Balance is clicked, and never fills 0", () => {
    renderTab(["frxUSD"], { eth: 7.528554 })
    fireEvent.click(screen.getByRole("button", { name: /^Balance:/ }))
    expect(screen.getByLabelText("Sell")).toHaveValue("7.526554")
    cleanup()

    // ETH under its gas reserve has nothing to fill: the field stays empty and states no error.
    renderTab(["frxUSD"], { eth: 0.001 })
    fireEvent.click(screen.getByRole("button", { name: /^Balance:/ }))
    expect(screen.getByLabelText("Sell")).toHaveValue("")
    expect(screen.queryByTestId("action-status-line")).toBeNull()
  })

  // C14 (Josue, 3 Dec 2026): the Swap tab's review under the page's title.
  it("reviews both sides with no second heading, the plain summary and the Sandbox as provider", async () => {
    await import("@/app/components/action-page/action-review-stage")
    renderTab(["ETH"], { eth: 7.526554, usdc: 2_500 })
    fireEvent.change(screen.getByLabelText("Sell"), { target: { value: "1000" } })
    // The button turns into the swap itself ("Swap 1 ETH") once the quote is in.
    const review = screen.getByTestId("action-footer-primary")
    await waitFor(() => expect(review).toHaveAttribute("data-look", "ready"))
    fireEvent.click(review)

    const stage = await screen.findByTestId("action-review-stage")
    expect(within(stage).queryByText("Review swap")).toBeNull()
    expect(within(stage).queryByText("Confirm the details below before signing.")).toBeNull()
    // Sell, then Buy under it.
    expect(within(stage).getByText("Sell")).toBeInTheDocument()
    expect(within(stage).getByTestId("action-review-buy")).toHaveTextContent("Buy")
    expect(within(stage).getByTestId("action-review-buy")).toHaveTextContent("ETH")
    // The plain summary: its key rows first; the rate, the fees and the rest under "Show more" (B1y).
    const toggle = within(stage).queryByTestId("action-summary-more-toggle")
    if (toggle) fireEvent.click(toggle)
    const rows = within(stage)
      .getAllByTestId(/^metric-/)
      .map((row) => row.querySelector("span")?.textContent)
    expect(rows).toEqual(
      expect.arrayContaining(["Rate", "Minimum received", "Price impact", "Provider", "Avana fee", "Network cost", "Max slippage"]),
    )
    expect(within(stage).getByTestId("metric-provider")).toHaveTextContent("Sandbox")
  })

  // C23: once the quote is in, one collapsed row under the form; the review keeps its own summary.
  it("shows the collapsed quote row only after a quote, opening to the three rows", async () => {
    renderTab(["ETH"], { eth: 7.526554, usdc: 2_500 })
    expect(screen.queryByTestId("swap-quote-summary")).toBeNull()
    fireEvent.change(screen.getByLabelText("Sell"), { target: { value: "1000" } })
    const toggle = await screen.findByTestId("swap-quote-summary-toggle")
    // One line: conversion · Avana fee · gas.
    expect(toggle).toHaveTextContent(/^1 USDC = [\d.,]+ ETH\s*·\s*Avana fee \$[\d.,]+(\s*·\s*\$[\d.,]+)?$/)
    fireEvent.click(toggle)
    const rows = within(screen.getByTestId("swap-quote-summary-details"))
      .getAllByTestId(/^metric-/)
      .map((row) => row.querySelector("span")?.textContent)
    expect(rows).toEqual(["Price impact", "Max slippage", "Provider"])
    expect(within(screen.getByTestId("swap-quote-summary-details")).getByTestId("metric-provider")).toHaveTextContent(
      "Sandbox",
    )

    await import("@/app/components/action-page/action-review-stage")
    fireEvent.click(screen.getByTestId("action-footer-primary"))
    const stage = await screen.findByTestId("action-review-stage")
    expect(within(stage).queryByTestId("swap-quote-summary")).toBeNull()
    expect(screen.queryByTestId("swap-quote-summary")).toBeNull()
  })

  it("shows the same row on the /swap page", async () => {
    const { SwapPageClient } = await import("@/app/swap/swap-page-client")
    render(
      <TokenPricesContext.Provider value={PRICES}>
        <SwapSessionContext.Provider value={sandboxSwapSession({ eth: 7.526554, usdc: 2_500 })}>
          <SwapPageClient initialFrom="usdc" initialTo="eth" />
        </SwapSessionContext.Provider>
      </TokenPricesContext.Provider>,
    )
    expect(screen.queryByTestId("swap-quote-summary")).toBeNull()
    fireEvent.change(screen.getByLabelText("Sell"), { target: { value: "1000" } })
    expect(await screen.findByTestId("swap-quote-summary-toggle")).toHaveTextContent(/^1 USDC = /)
  })

  it("quotes as the user types, with no button to press", async () => {
    renderTab(["ETH"], { eth: 7.526554, usdc: 2_500 })
    fireEvent.change(screen.getByLabelText("Sell"), { target: { value: "1000" } })
    await waitFor(() => expect(screen.getByLabelText("Buy")).not.toHaveValue("0"))
    expect(Number((screen.getByLabelText("Buy") as HTMLInputElement).value)).toBeGreaterThan(0)
    // The button reads "refreshing" (ignores presses) until the firm quote lands, then turns ready by itself.
    await waitFor(() => expect(screen.getByTestId("action-footer-primary")).toHaveAttribute("data-look", "ready"))
    expect(screen.queryByText("Try again")).toBeNull()
  })
})
