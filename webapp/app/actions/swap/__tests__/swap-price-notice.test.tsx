import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { SwapPageClient } from "@/app/actions/swap/swap-page-client"
import { SwapSessionContext } from "@/app/lib/avana-session/avana-sessions-context"
import { TokenPricesContext } from "@/app/lib/prices/token-prices-context"
import type { SwapQuoteRequest } from "@/app/lib/swap-system/quote-types"
import { MockSwapProvider } from "@sandbox/app/lib/swap-system/quote-provider"
import { sandboxBaselinePriceUsd } from "@sandbox/app/lib/prices/sandbox-baseline-prices"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (value: string) => value }) }))
vi.mock("@/app/lib/currency/use-currency", () => ({
  useCurrency: () => ({ exact: (value: number) => `$${value.toFixed(2)}` }),
}))

afterEach(() => cleanup())

function renderAt(ethPriceUsd: number, usdcPriceUsd = sandboxBaselinePriceUsd("USDC")) {
  const engine = new MockSwapProvider()
  const quote = vi.fn((request: Omit<SwapQuoteRequest, "walletId">) => engine.getQuote({ ...request, chainId: 1, walletId: "w" }))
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
    <TokenPricesContext.Provider value={{ eth: ethPriceUsd, usdc: usdcPriceUsd }}>
      <SwapSessionContext.Provider value={session}>
        <SwapPageClient initialFrom="eth" initialTo="usdc" />
      </SwapSessionContext.Provider>
    </TokenPricesContext.Provider>,
  )
  fireEvent.change(screen.getByLabelText("Sell"), { target: { value: "1" } })
}

it("says in one line when the quote is far over the market price", async () => {
  renderAt(sandboxBaselinePriceUsd("ETH") * 0.9)
  expect(await screen.findByTestId("swap-price-notice", undefined, { timeout: 3000 })).toHaveTextContent(/^Quote is [\d.,]+% above the market price$/)
})

it("says nothing when the quote sits at the market price", async () => {
  renderAt(sandboxBaselinePriceUsd("ETH"))
  await screen.findByTestId("swap-quote-summary-toggle", undefined, { timeout: 3000 })
  expect(screen.queryByTestId("swap-price-notice")).toBeNull()
})
