import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { SwapPageClient } from "@/app/swap/swap-page-client"
import { SwapSessionContext } from "@/app/lib/avana-session/avana-sessions-context"
import { TokenPricesContext } from "@/app/lib/prices/token-prices-context"
import type { SwapQuoteRequest } from "@/app/lib/swap-system/quote-types"
import { MockSwapProvider } from "@sandbox/app/lib/swap-system/quote-provider"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (value: string) => value }) }))
vi.mock("@/app/lib/currency/use-currency", () => ({
  useCurrency: () => ({ exact: (value: number) => `$${value.toFixed(2)}` }),
}))

afterEach(() => cleanup())

// QA, 23 Dec, with 3.64 ETH: 10 ETH read "Insufficient ETH · 1 ETH = 4.44 AAPL · Avana fee $15.25 · ~$0.24" once its
// quote landed. A refused amount charges nothing: the line keeps the resting $0.00 fee on every branch, while the last
// valid quote is held, and after the refused amount's own quote lands.
it("past the balance the /swap line reads the resting $0.00 fee, before and after the quote", async () => {
  const engine = new MockSwapProvider()
  const asked: Array<Promise<unknown>> = []
  const quote = vi.fn((request: Omit<SwapQuoteRequest, "walletId">) => {
    const answer = engine.getQuote({ ...request, chainId: 1, walletId: "w" })
    asked.push(answer)
    return answer
  })
  const session = {
    walletId: "w",
    isHydrated: true,
    balancesLoaded: true,
    swapsAvailable: true,
    walletBalances: [{ id: "w:eth", walletId: "w", assetId: "eth", amount: 3.64, sourceType: "wallet" }],
    transactionHistory: [],
    getQuote: quote,
    getIndicativeQuote: quote,
    requiresApproval: () => false,
    approve: vi.fn(),
    executeSwap: vi.fn(),
    hydrateBalances: vi.fn(),
  } as never
  render(
    <TokenPricesContext.Provider value={{ eth: 3000, usdc: 1 }}>
      <SwapSessionContext.Provider value={session}>
        <SwapPageClient initialFrom="eth" initialTo="usdc" />
      </SwapSessionContext.Provider>
    </TokenPricesContext.Provider>,
  )
  // A valid amount first: its quote line carries its fee.
  fireEvent.change(screen.getByLabelText("Sell"), { target: { value: "1" } })
  expect(await screen.findByTestId("swap-quote-summary-toggle", undefined, { timeout: 3000 })).not.toHaveTextContent("Avana fee $0.00")

  fireEvent.change(screen.getByLabelText("Sell"), { target: { value: "10" } })
  const button = screen.getByTestId("action-footer-primary")
  const line = () => screen.getAllByTestId("action-details-closed").at(-1)!
  // While the 10 ETH quote loads, the 1 ETH quote's line is not held with its fee.
  expect(button).toHaveTextContent("Insufficient ETH")
  expect(screen.queryByTestId("swap-quote-summary")).toBeNull()
  expect(line()).toHaveTextContent("Avana fee $0.00")

  await waitFor(() => expect(quote).toHaveBeenCalledWith(expect.objectContaining({ inputAmount: 10 })), { timeout: 3000 })
  await act(async () => {
    await Promise.all(asked)
  })
  expect(button).toHaveTextContent("Insufficient ETH")
  expect(screen.queryByTestId("swap-quote-summary")).toBeNull()
  expect(line()).toHaveTextContent(/^1 ETH = [\d.,]+ USDC/)
  expect(line()).toHaveTextContent("Avana fee $0.00")
})
