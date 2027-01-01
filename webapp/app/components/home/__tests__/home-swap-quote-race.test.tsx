import { lazy, Suspense, type ComponentType } from "react"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeAll, expect, it, vi } from "vitest"
import { HomeSwapAction } from "../home-swap-action"
import { SwapSessionContext } from "@/app/lib/avana-session/avana-sessions-context"
import { TokenPricesContext } from "@/app/lib/prices/token-prices-context"
import type { SwapQuote } from "@/app/lib/swap-system/quote-types"

vi.mock("next/dynamic", () => ({
  default: (loader: () => Promise<ComponentType>) => {
    const Component = lazy(async () => ({ default: await loader() }))
    return function Dynamic(props: Record<string, unknown>) {
      return (
        <Suspense fallback={null}>
          <Component {...props} />
        </Suspense>
      )
    }
  },
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (value: string) => value }) }))
vi.mock("@/app/lib/currency/use-currency", () => ({
  useCurrency: () => ({
    exact: (value: number) => `$${value.toFixed(2)}`,
    price: (value: number) => `$${value.toFixed(2)}`,
  }),
}))
// The wallet and processing stages are paced for the eye; the test sends at once.
vi.mock("@/app/lib/action-system/action-submit-runtime", () => ({
  runActionSubmitFlow: async ({ execute }: { execute: () => Promise<unknown> }) => execute(),
}))
// The token picker loads on first open; loaded here, so its first load does not eat the wait for its dialog.
beforeAll(async () => {
  await Promise.all([import("@/app/components/home/token-picker-dialog"), import("@/app/lib/chain/public-client")])
})
afterEach(() => cleanup())

function quoteOf(id: string, estimatedOutputAmount: number): SwapQuote {
  const now = Date.now()
  return {
    id,
    status: "valid",
    provider: "CoW Protocol",
    chainId: 1,
    inputAssetId: "eth",
    outputAssetId: "usdc",
    inputAmount: 0.5,
    estimatedOutputAmount,
    minimumOutputAmount: estimatedOutputAmount * 0.995,
    exchangeRate: estimatedOutputAmount / 0.5,
    feeAmount: 0,
    feeBps: 0,
    priceImpactPct: 0,
    slippageBps: 50,
    networkFeeUsd: 0,
    expiresAt: now + 60_000,
    createdAt: now,
    route: ["eth", "usdc"],
  }
}

it("sends the server quote even when the local estimate lands after it", async () => {
  const server = quoteOf("server", 1_500)
  const estimate = quoteOf("estimate", 1_600)
  let landEstimate: (quote: SwapQuote) => void = () => undefined
  const executeSwap = vi.fn(async (quote: SwapQuote) => ({
    status: "confirmed",
    outputAmount: quote.estimatedOutputAmount,
    swapTransactionHash: `0x${"1".repeat(64)}`,
  }))
  const swap = {
    swapsAvailable: true,
    walletBalances: [{ id: "eth", walletId: "w", assetId: "eth", amount: 5, sourceType: "wallet" }],
    getIndicativeQuote: vi.fn(() => new Promise<SwapQuote>((resolve) => (landEstimate = resolve))),
    getQuote: vi.fn(async () => server),
    requiresApproval: () => false,
    approve: vi.fn(),
    executeSwap,
  }
  render(
    <TokenPricesContext.Provider value={{ eth: 3000, usdc: 1 }}>
      <SwapSessionContext.Provider value={swap as never}>
        <HomeSwapAction />
      </SwapSessionContext.Provider>
    </TokenPricesContext.Provider>,
  )

  fireEvent.click(screen.getByRole("button", { name: /^Buy asset/ }))
  fireEvent.click(within(await screen.findByRole("dialog")).getByRole("option", { name: "USD Coin (USDC)" }))
  fireEvent.change(screen.getByRole("textbox", { name: "Sell" }), { target: { value: "0.5" } })

  const review = screen.getByTestId("action-footer-primary")
  await waitFor(() => expect(review).toHaveAttribute("data-look", "ready"), { timeout: 2_000 })
  // The local estimate of the same request lands late: it must not replace the server quote.
  await act(async () => landEstimate(estimate))
  expect(screen.getByRole("textbox", { name: "Buy" })).toHaveValue("1,500.00")

  fireEvent.click(review)
  const reviewStage = await screen.findByTestId("action-review-stage")
  fireEvent.click(within(reviewStage).getByRole("button", { name: "Swap" }))
  await waitFor(() => expect(executeSwap).toHaveBeenCalledTimes(1))
  expect(executeSwap.mock.calls[0]![0].id).toBe("server")
})
