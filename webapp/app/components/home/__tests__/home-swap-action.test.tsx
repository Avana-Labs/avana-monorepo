import { lazy, Suspense, type ComponentType } from "react"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { HomeSwapAction } from "../home-swap-action"
import { TransactAccessContext } from "@/app/lib/transact-access"
import { TokenPricesContext } from "@/app/lib/prices/token-prices-context"
import { SwapSessionContext } from "@/app/lib/avana-session/avana-sessions-context"
import { sandboxSwapCalls } from "@/app/lib/sandbox-mode/swap-bridge"
import { MockSwapProvider } from "@sandbox/app/lib/swap-system/quote-provider"

const { loadPicker } = vi.hoisted(() => ({ loadPicker: vi.fn() }))
vi.mock("next/dynamic", () => ({
  default: (loader: () => Promise<ComponentType>) => {
    const Component = lazy(async () => {
      const component = await loader()
      // Other on-demand parts (the main button's gas read) load at first render; only the picker counts here.
      if (component.name === "SwapAssetPickerDialog") loadPicker()
      return { default: component }
    })
    return function DynamicPicker(props: Record<string, unknown>) {
      return (
        <Suspense fallback={null}>
          <Component {...props} />
        </Suspense>
      )
    }
  },
}))
// The form's own pieces (picker, quote summary, stages) are preloaded components: here each loads when first drawn,
// inside its own boundary, so the test still sees the picker's code load only once it is opened.
vi.mock("@/app/components/preloaded-component", () => ({
  preloadedComponent: (load: () => Promise<ComponentType>) => {
    const Component = lazy(async () => {
      const component = await load()
      if (component.name === "SwapAssetPickerDialog") loadPicker()
      return { default: component }
    })
    return Object.assign(
      function Preloaded(props: Record<string, unknown>) {
        return (
          <Suspense fallback={null}>
            <Component {...props} />
          </Suspense>
        )
      },
      { preload: async () => undefined },
    )
  },
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (value: string) => value }),
}))
vi.mock("@/app/lib/currency/use-currency", () => ({
  useCurrency: () => ({
    exact: (value: number) => `$${value.toFixed(2)}`,
    price: (value: number) => `$${value.toFixed(2)}`,
  }),
}))
afterEach(() => cleanup())

it("previews a guest swap at oracle prices without loading a wallet session", async () => {
  render(
    <TransactAccessContext.Provider value="guest">
      <TokenPricesContext.Provider value={{ eth: 3000, usdc: 1 }}>
        <HomeSwapAction />
      </TokenPricesContext.Provider>
    </TransactAccessContext.Provider>,
  )
  const cta = screen.getByTestId("action-footer-primary")
  expect(cta).toHaveTextContent("Get Started")
  // A guest has no wallet: no balance line, never "Balance: 0".
  expect(screen.queryByText(/balance:/i)).toBeNull()
  expect(cta).toHaveAttribute("href", "/portfolio")
  fireEvent.click(screen.getByRole("button", { name: /^Buy asset/ }))
  const picker = await screen.findByRole("dialog")
  fireEvent.click(within(picker).getByRole("option", { name: "USD Coin (USDC)" }))
  fireEvent.change(screen.getByRole("textbox", { name: "Sell" }), { target: { value: "0.5" } })
  expect(screen.getByRole("textbox", { name: "Buy" })).toHaveValue("1,500.00")
  expect(screen.getByText("Estimate at oracle prices")).toBeInTheDocument()
})

it("fills Max with the ETH balance less the gas reserve, as /swap does", () => {
  const engine = new MockSwapProvider()
  const quote = vi.fn((request: Record<string, unknown>) => engine.getQuote({ ...(request as never), walletId: "w" }))
  const session = {
    walletId: "w",
    isHydrated: true,
    swapsAvailable: true,
    // In floats 0.009 − 0.002 is 0.006999999999999999; the reserve comes off in base units.
    walletBalances: [
      { id: "w:eth", walletId: "w", assetId: "eth", amount: 0.009, exactAmount: "0.009", sourceType: "wallet" },
    ],
    transactionHistory: [],
    requiresApproval: () => false,
    approve: vi.fn(),
    hydrateBalances: vi.fn(),
    ...sandboxSwapCalls({ getQuote: quote, getIndicativeQuote: quote, executeSwap: vi.fn() }),
  } as never
  render(
    <TokenPricesContext.Provider value={{ eth: 3000, usdc: 1 }}>
      <SwapSessionContext.Provider value={session}>
        <HomeSwapAction />
      </SwapSessionContext.Provider>
    </TokenPricesContext.Provider>,
  )
  fireEvent.click(screen.getByRole("button", { name: /^Balance:/ }))
  expect(screen.getByRole("textbox", { name: "Sell" })).toHaveValue("0.007")
})

// Typing 10 ETH first read "Insufficient ETH" with no fee, then once the quote landed
// "Insufficient ETH · 1 ETH = 4.44 AAPL · Avana fee $15.25 · ~$0.24". A refused amount charges nothing: the line keeps
// the resting $0.00 fee before and after the quote, never the refused amount's fee.
it("past the balance the line reads the resting $0.00 fee, after the quote lands too", async () => {
  const engine = new MockSwapProvider()
  const asked: Array<Promise<unknown>> = []
  const quote = vi.fn((request: Record<string, unknown>) => {
    const answer = engine.getQuote({ ...(request as never), walletId: "w" })
    asked.push(answer)
    return answer
  })
  const session = {
    walletId: "w",
    isHydrated: true,
    swapsAvailable: true,
    walletBalances: [{ id: "w:eth", walletId: "w", assetId: "eth", amount: 3.64, sourceType: "wallet" }],
    transactionHistory: [],
    requiresApproval: () => false,
    approve: vi.fn(),
    hydrateBalances: vi.fn(),
    ...sandboxSwapCalls({ getQuote: quote, getIndicativeQuote: quote, executeSwap: vi.fn() }),
  } as never
  render(
    <TokenPricesContext.Provider value={{ eth: 3000, usdc: 1 }}>
      <SwapSessionContext.Provider value={session}>
        <HomeSwapAction />
      </SwapSessionContext.Provider>
    </TokenPricesContext.Provider>,
  )
  fireEvent.click(screen.getByRole("button", { name: /^Buy asset/ }))
  fireEvent.click(within(await screen.findByRole("dialog")).getByRole("option", { name: "USD Coin (USDC)" }))
  // A valid amount first: its quote line carries its fee.
  fireEvent.change(screen.getByRole("textbox", { name: "Sell" }), { target: { value: "1" } })
  expect(await screen.findByTestId("swap-quote-summary-toggle", undefined, { timeout: 3000 })).not.toHaveTextContent("Avana fee $0.00")

  fireEvent.change(screen.getByRole("textbox", { name: "Sell" }), { target: { value: "10" } })
  const button = screen.getByTestId("action-footer-primary")
  await waitFor(() => expect(button).toHaveTextContent("Insufficient ETH"))
  const line = () => screen.getAllByTestId("action-details-closed").at(-1)!
  expect(line()).toHaveTextContent("Avana fee $0.00")
  // The quote for 10 ETH lands.
  await waitFor(() => expect(quote).toHaveBeenCalledWith(expect.objectContaining({ inputAmount: 10 })), { timeout: 3000 })
  await act(async () => {
    await Promise.all(asked)
  })
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Buy" })).not.toHaveValue("0"))
  expect(button).toHaveTextContent("Insufficient ETH")
  expect(screen.queryByTestId("swap-quote-summary")).toBeNull()
  expect(line()).toHaveTextContent(/^1 ETH = [\d.,]+ USDC/)
  expect(line()).toHaveTextContent("Avana fee $0.00")
})
